-- Kovalen HMS — pengaman perusahaan, grup dan city ledger di level database (Fase 1, langkah 1.3)

-- 1. Tidak ada hapus: profil perusahaan, akun AR, grup dan dokumen AR (koreksi lewat void / credit note)
CREATE TRIGGER companies_no_delete BEFORE DELETE ON "companies" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_accounts_no_delete BEFORE DELETE ON "ar_accounts" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER reservation_groups_no_delete BEFORE DELETE ON "reservation_groups" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_invoices_no_delete BEFORE DELETE ON "ar_invoices" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_payments_no_delete BEFORE DELETE ON "ar_payments" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

-- 2. Alokasi dan credit note append-only
CREATE TRIGGER ar_allocations_append_only BEFORE UPDATE OR DELETE ON "ar_allocations" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_allocations_no_truncate BEFORE TRUNCATE ON "ar_allocations" FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_credit_notes_append_only BEFORE UPDATE OR DELETE ON "ar_credit_notes" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER ar_credit_notes_no_truncate BEFORE TRUNCATE ON "ar_credit_notes" FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

-- 3. Nilai
ALTER TABLE "ar_accounts"
  ADD CONSTRAINT ar_accounts_values_check CHECK ((credit_limit IS NULL OR credit_limit >= 0) AND term_days BETWEEN 0 AND 365);
ALTER TABLE "ar_invoices"
  ADD CONSTRAINT ar_invoices_amount_check CHECK (amount > 0 AND settled_amount >= 0 AND settled_amount <= amount),
  ADD CONSTRAINT ar_invoices_status_check CHECK (
    (status = 'VOID' AND voided_at IS NOT NULL AND settled_amount = 0)
    OR (status = 'PAID' AND voided_at IS NULL AND settled_amount = amount)
    OR (status = 'OPEN' AND voided_at IS NULL AND settled_amount < amount)
  ),
  ADD CONSTRAINT ar_invoices_due_check CHECK (due_date >= invoice_date);
ALTER TABLE "ar_payments"
  ADD CONSTRAINT ar_payments_amount_check CHECK (amount > 0 AND allocated_amount >= 0 AND allocated_amount <= amount),
  ADD CONSTRAINT ar_payments_void_check CHECK ((voided_at IS NULL) = (void_journal_entry_id IS NULL) AND (voided_at IS NULL OR allocated_amount = 0));
ALTER TABLE "ar_allocations" ADD CONSTRAINT ar_allocations_amount_check CHECK (amount > 0);
ALTER TABLE "ar_credit_notes" ADD CONSTRAINT ar_credit_notes_amount_check CHECK (amount > 0);
ALTER TABLE "reservation_groups"
  ADD CONSTRAINT reservation_groups_dates_check CHECK (departure_date > arrival_date AND cut_off_date <= arrival_date);
ALTER TABLE "group_blocks"
  ADD CONSTRAINT group_blocks_values_check CHECK (rooms >= 0 AND (rate IS NULL OR rate >= 0));

-- 4. Invoice/pembayaran hanya ke akun AR di hotel yang sama
CREATE FUNCTION hms_ar_same_property() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT property_id FROM ar_accounts WHERE id = NEW.ar_account_id) <> NEW.property_id THEN
    RAISE EXCEPTION 'Akun AR bukan milik hotel ini' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ar_invoices_same_property BEFORE INSERT ON "ar_invoices" FOR EACH ROW EXECUTE FUNCTION hms_ar_same_property();
CREATE TRIGGER ar_payments_same_property BEFORE INSERT ON "ar_payments" FOR EACH ROW EXECUTE FUNCTION hms_ar_same_property();
CREATE TRIGGER ar_credit_notes_same_property BEFORE INSERT ON "ar_credit_notes" FOR EACH ROW EXECUTE FUNCTION hms_ar_same_property();

-- 5. Alokasi: invoice dan pembayaran satu akun, invoice belum void, pembayaran belum void
CREATE FUNCTION hms_ar_allocation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  pay record;
BEGIN
  SELECT ar_account_id, status INTO inv FROM ar_invoices WHERE id = NEW.invoice_id;
  SELECT ar_account_id, voided_at INTO pay FROM ar_payments WHERE id = NEW.payment_id;
  IF inv.ar_account_id <> pay.ar_account_id THEN
    RAISE EXCEPTION 'Alokasi beda akun AR' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.status = 'VOID' OR pay.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Alokasi ke dokumen yang sudah void' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ar_allocations_guard BEFORE INSERT ON "ar_allocations" FOR EACH ROW EXECUTE FUNCTION hms_ar_allocation_guard();

-- 6. Block grup harus di dalam tanggal grup
CREATE FUNCTION hms_group_block_dates() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM reservation_groups g
     WHERE g.id = NEW.group_id AND NEW.date >= g.arrival_date AND NEW.date < g.departure_date
  ) THEN
    RAISE EXCEPTION 'Tanggal block % di luar tanggal grup', NEW.date USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER group_blocks_dates BEFORE INSERT OR UPDATE ON "group_blocks" FOR EACH ROW EXECUTE FUNCTION hms_group_block_dates();

CREATE FUNCTION hms_group_dates_cover_blocks() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.arrival_date <> OLD.arrival_date OR NEW.departure_date <> OLD.departure_date) AND EXISTS (
    SELECT 1 FROM group_blocks b
     WHERE b.group_id = NEW.id AND (b.date < NEW.arrival_date OR b.date >= NEW.departure_date)
  ) THEN
    RAISE EXCEPTION 'Masih ada block di luar tanggal grup baru' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reservation_groups_dates_cover_blocks BEFORE UPDATE ON "reservation_groups" FOR EACH ROW EXECUTE FUNCTION hms_group_dates_cover_blocks();

-- 7. Folio: folio tamu punya kamar, master folio punya grup; satu master folio per grup
ALTER TABLE "folios"
  ADD CONSTRAINT folios_type_check CHECK (
    (type = 'GUEST' AND reservation_room_id IS NOT NULL)
    OR (type = 'MASTER' AND group_id IS NOT NULL AND reservation_room_id IS NULL)
    OR (type = 'NON_GUEST' AND reservation_room_id IS NULL)
  );
CREATE UNIQUE INDEX folios_one_master_per_group ON "folios" (group_id) WHERE type = 'MASTER';

-- 8. Data awal untuk hotel yang sudah ada
--    a) CL memindahkan saldo folio ke city ledger
UPDATE transaction_codes SET ar_transfer = true WHERE code = 'CL' AND "group" = 'PAYMENT';

--    b) kode penerimaan city ledger (Cr City Ledger) dan credit note
INSERT INTO transaction_codes (id, property_id, code, name, "group", is_cash, sort_order, updated_at)
SELECT gen_random_uuid(), p.id, c.code, c.name::jsonb, c.grp::transaction_code_group, c.is_cash, c.sort_order, now()
  FROM properties p
  CROSS JOIN (VALUES
    ('ARCASH', '{"id": "Pelunasan AR Tunai", "en": "AR Cash Receipt"}', 'AR_PAYMENT', true, 100),
    ('ARTRF', '{"id": "Pelunasan AR Transfer Bank", "en": "AR Bank Transfer Receipt"}', 'AR_PAYMENT', false, 101),
    ('ARCARD', '{"id": "Pelunasan AR Kartu", "en": "AR Card Receipt"}', 'AR_PAYMENT', false, 102),
    ('ARQRIS', '{"id": "Pelunasan AR QRIS", "en": "AR QRIS Receipt"}', 'AR_PAYMENT', false, 103),
    ('ARADJ', '{"id": "Credit Note AR", "en": "AR Credit Note"}', 'AR_ADJUSTMENT', false, 110)
  ) AS c(code, name, grp, is_cash, sort_order)
 WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.property_id = p.id AND a.code = '1210')
ON CONFLICT (property_id, code) DO NOTHING;

INSERT INTO posting_rules (id, transaction_code_id, component, debit_account_id, credit_account_id, updated_at)
SELECT gen_random_uuid(), tc.id, 'BASE', dr.id, cl.id, now()
  FROM transaction_codes tc
  JOIN (VALUES ('ARCASH', '1100'), ('ARTRF', '1120'), ('ARCARD', '1130'), ('ARQRIS', '1140'), ('ARADJ', '4190')) AS m(code, debit) ON m.code = tc.code
  JOIN accounts dr ON dr.property_id = tc.property_id AND dr.code = m.debit
  JOIN accounts cl ON cl.property_id = tc.property_id AND cl.code = '1210'
 WHERE tc."group" IN ('AR_PAYMENT', 'AR_ADJUSTMENT')
ON CONFLICT (transaction_code_id, component) DO NOTHING;

--    c) izin fitur baru untuk role sistem
INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, f.feature, a.action
  FROM roles r
  CROSS JOIN (VALUES ('company'), ('group'), ('city_ledger')) AS f(feature)
  CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve')) AS a(action)
 WHERE r.is_system AND r.code IN ('OWNER', 'GM')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, g.feature, g.action
  FROM roles r
  JOIN (VALUES
    ('FO_MANAGER', 'company', 'create'), ('FO_MANAGER', 'company', 'read'), ('FO_MANAGER', 'company', 'update'),
    ('FO_MANAGER', 'group', 'create'), ('FO_MANAGER', 'group', 'read'), ('FO_MANAGER', 'group', 'update'), ('FO_MANAGER', 'group', 'approve'),
    ('FO_MANAGER', 'city_ledger', 'read'),
    ('RECEPTIONIST', 'company', 'read'), ('RECEPTIONIST', 'group', 'read'), ('RECEPTIONIST', 'city_ledger', 'read'),
    ('NIGHT_AUDITOR', 'company', 'read'), ('NIGHT_AUDITOR', 'group', 'read'), ('NIGHT_AUDITOR', 'city_ledger', 'read'),
    ('ACCOUNTANT', 'company', 'create'), ('ACCOUNTANT', 'company', 'read'), ('ACCOUNTANT', 'company', 'update'),
    ('ACCOUNTANT', 'group', 'read'),
    ('ACCOUNTANT', 'city_ledger', 'create'), ('ACCOUNTANT', 'city_ledger', 'read'), ('ACCOUNTANT', 'city_ledger', 'update'), ('ACCOUNTANT', 'city_ledger', 'approve'),
    ('INCOME_AUDITOR', 'company', 'read'), ('INCOME_AUDITOR', 'group', 'read'),
    ('INCOME_AUDITOR', 'city_ledger', 'create'), ('INCOME_AUDITOR', 'city_ledger', 'read')
  ) AS g(code, feature, action) ON g.code = r.code
 WHERE r.is_system
ON CONFLICT DO NOTHING;

--    d) batas approval: credit note AR dan melewati credit limit saat transfer CL
INSERT INTO approval_limits (id, role_id, action, max_amount, updated_at)
SELECT gen_random_uuid(), r.id, l.action, l.max_amount, now()
  FROM roles r
  JOIN (VALUES
    ('OWNER', 'ar.adjust', NULL::numeric), ('GM', 'ar.adjust', NULL::numeric), ('ACCOUNTANT', 'ar.adjust', 5000000::numeric),
    ('OWNER', 'ar.creditOverride', NULL::numeric), ('GM', 'ar.creditOverride', NULL::numeric),
    ('FO_MANAGER', 'ar.creditOverride', 5000000::numeric), ('ACCOUNTANT', 'ar.creditOverride', 5000000::numeric)
  ) AS l(code, action, max_amount) ON l.code = r.code
 WHERE r.is_system
ON CONFLICT (role_id, action) DO NOTHING;
