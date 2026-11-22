-- Kovalen HMS — pengaman front desk di level database (Fase 1, langkah 1.2)

-- 1. Satu user hanya boleh punya satu shift kasir terbuka per hotel
CREATE UNIQUE INDEX cashier_shifts_one_open_per_user ON "cashier_shifts" (property_id, user_id) WHERE status = 'OPEN';

-- 2. Baris folio append-only: koreksi lewat void (baris pembalik)
CREATE TRIGGER folio_lines_append_only
  BEFORE UPDATE OR DELETE ON "folio_lines"
  FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER folio_lines_no_truncate
  BEFORE TRUNCATE ON "folio_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

-- 3. Folio tidak bisa dihapus; folio tertutup tidak bisa diberi baris baru
CREATE TRIGGER folios_no_delete
  BEFORE DELETE ON "folios"
  FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

CREATE FUNCTION hms_folio_line_open_folio() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM folios WHERE id = NEW.folio_id) <> 'OPEN' THEN
    RAISE EXCEPTION 'Folio % sudah ditutup', NEW.folio_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER folio_lines_open_folio
  BEFORE INSERT ON "folio_lines"
  FOR EACH ROW EXECUTE FUNCTION hms_folio_line_open_folio();

-- 4. Folio hanya boleh ditutup bila saldonya nol
CREATE FUNCTION hms_folio_close_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bal numeric;
BEGIN
  IF NEW.status = 'CLOSED' AND OLD.status = 'OPEN' THEN
    SELECT COALESCE(sum(amount), 0) INTO bal FROM folio_lines WHERE folio_id = NEW.id;
    IF bal <> 0 THEN
      RAISE EXCEPTION 'Folio % masih bersaldo %', NEW.number, bal USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD.status = 'CLOSED' AND NEW.status = 'OPEN' THEN
    RAISE EXCEPTION 'Folio % sudah ditutup', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER folios_close_balanced
  BEFORE UPDATE ON "folios"
  FOR EACH ROW EXECUTE FUNCTION hms_folio_close_balanced();

-- 5. Nilai
ALTER TABLE "cashier_shifts"
  ADD CONSTRAINT cashier_shifts_cash_check CHECK (opening_cash >= 0 AND (counted_cash IS NULL OR counted_cash >= 0));
ALTER TABLE "folio_lines"
  ADD CONSTRAINT folio_lines_room_night_check CHECK ((reservation_room_id IS NULL) = (night_date IS NULL));

-- 6. Data awal untuk hotel yang sudah ada
--    a) kode transaksi tunai
UPDATE transaction_codes SET is_cash = true WHERE code IN ('CASH', 'DEP');

--    b) DEPAPP: deposit reservasi dipakai di folio saat check-in (Dr Deposit Tamu / Cr Guest Ledger)
INSERT INTO transaction_codes (id, property_id, code, name, "group", sort_order, updated_at)
SELECT gen_random_uuid(), p.id, 'DEPAPP', '{"id": "Deposit dipakai", "en": "Deposit applied"}'::jsonb, 'TRANSFER', 90, now()
  FROM properties p
 WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.property_id = p.id AND a.code = '2110')
   AND EXISTS (SELECT 1 FROM accounts a WHERE a.property_id = p.id AND a.code = '1200')
ON CONFLICT (property_id, code) DO NOTHING;

INSERT INTO posting_rules (id, transaction_code_id, component, debit_account_id, credit_account_id, updated_at)
SELECT gen_random_uuid(), tc.id, 'BASE', dep.id, gl.id, now()
  FROM transaction_codes tc
  JOIN accounts dep ON dep.property_id = tc.property_id AND dep.code = '2110'
  JOIN accounts gl ON gl.property_id = tc.property_id AND gl.code = '1200'
 WHERE tc.code = 'DEPAPP'
ON CONFLICT (transaction_code_id, component) DO NOTHING;

--    c) izin fitur baru untuk role sistem
INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, f.feature, a.action
  FROM roles r
  CROSS JOIN (VALUES ('stay'), ('folio'), ('cashier_shift')) AS f(feature)
  CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve')) AS a(action)
 WHERE r.is_system AND r.code IN ('OWNER', 'GM')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, g.feature, g.action
  FROM roles r
  JOIN (VALUES
    ('FO_MANAGER', 'stay', 'create'), ('FO_MANAGER', 'stay', 'read'), ('FO_MANAGER', 'stay', 'update'),
    ('FO_MANAGER', 'folio', 'create'), ('FO_MANAGER', 'folio', 'read'), ('FO_MANAGER', 'folio', 'update'), ('FO_MANAGER', 'folio', 'approve'),
    ('FO_MANAGER', 'cashier_shift', 'create'), ('FO_MANAGER', 'cashier_shift', 'read'), ('FO_MANAGER', 'cashier_shift', 'update'), ('FO_MANAGER', 'cashier_shift', 'approve'),
    ('RECEPTIONIST', 'stay', 'create'), ('RECEPTIONIST', 'stay', 'read'), ('RECEPTIONIST', 'stay', 'update'),
    ('RECEPTIONIST', 'folio', 'create'), ('RECEPTIONIST', 'folio', 'read'), ('RECEPTIONIST', 'folio', 'update'),
    ('RECEPTIONIST', 'cashier_shift', 'create'), ('RECEPTIONIST', 'cashier_shift', 'read'), ('RECEPTIONIST', 'cashier_shift', 'update'),
    ('NIGHT_AUDITOR', 'stay', 'read'), ('NIGHT_AUDITOR', 'folio', 'create'), ('NIGHT_AUDITOR', 'folio', 'read'), ('NIGHT_AUDITOR', 'folio', 'update'),
    ('NIGHT_AUDITOR', 'cashier_shift', 'read'), ('NIGHT_AUDITOR', 'cashier_shift', 'approve'),
    ('ACCOUNTANT', 'stay', 'read'), ('ACCOUNTANT', 'folio', 'read'), ('ACCOUNTANT', 'cashier_shift', 'read'), ('ACCOUNTANT', 'cashier_shift', 'approve'),
    ('INCOME_AUDITOR', 'stay', 'read'), ('INCOME_AUDITOR', 'folio', 'read'), ('INCOME_AUDITOR', 'cashier_shift', 'read'), ('INCOME_AUDITOR', 'cashier_shift', 'approve'),
    ('EXEC_HOUSEKEEPER', 'stay', 'read')
  ) AS g(code, feature, action) ON g.code = r.code
 WHERE r.is_system
ON CONFLICT DO NOTHING;

--    d) batas void folio: Owner & GM tanpa batas, FO Manager Rp 5.000.000
INSERT INTO approval_limits (id, role_id, action, max_amount, updated_at)
SELECT gen_random_uuid(), r.id, 'folio.void', l.max_amount, now()
  FROM roles r
  JOIN (VALUES ('OWNER', NULL::numeric), ('GM', NULL::numeric), ('FO_MANAGER', 5000000::numeric)) AS l(code, max_amount) ON l.code = r.code
 WHERE r.is_system
ON CONFLICT (role_id, action) DO NOTHING;
