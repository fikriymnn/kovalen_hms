-- Kovalen HMS — pengaman integritas di level database (Fase 0, langkah 0.2)
-- Aturan ini berlaku apa pun aplikasinya: bug di kode, query manual, atau tool database.

-- ─────────────────────────────────────────────────────────────
-- 1. Tabel append-only: audit_logs dan journal_lines
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_reject_modification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Tabel % bersifat append-only: % tidak diizinkan', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

CREATE TRIGGER journal_lines_append_only
  BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

CREATE TRIGGER journal_lines_no_truncate
  BEFORE TRUNCATE ON "journal_lines"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

-- ─────────────────────────────────────────────────────────────
-- 2. journal_entries: tidak bisa dihapus; satu-satunya perubahan sah adalah status POSTED → REVERSED
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_journal_entry_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Jurnal % tidak boleh dihapus; buat jurnal reversal', OLD."number"
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
     OR NOT (OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED') THEN
    RAISE EXCEPTION 'Jurnal % tidak boleh diubah; hanya status POSTED → REVERSED yang diizinkan', OLD."number"
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER journal_entries_guard
  BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION hms_journal_entry_guard();

CREATE TRIGGER journal_entries_no_truncate
  BEFORE TRUNCATE ON "journal_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

-- ─────────────────────────────────────────────────────────────
-- 3. Baris jurnal: tepat satu sisi terisi, tidak negatif
-- ─────────────────────────────────────────────────────────────
ALTER TABLE "journal_lines"
  ADD CONSTRAINT journal_lines_amount_check
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));

-- ─────────────────────────────────────────────────────────────
-- 4. Jurnal seimbang: dicek saat COMMIT (deferred), setelah semua baris masuk
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_assert_journal_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid;
  v_lines    integer;
  v_debit    numeric(18, 2);
  v_credit   numeric(18, 2);
BEGIN
  -- IF, bukan CASE: PL/pgSQL memvalidasi field NEW di kedua cabang CASE
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry_id := NEW."id";
  ELSE
    v_entry_id := NEW."entry_id";
  END IF;

  SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0)
    INTO v_lines, v_debit, v_credit
    FROM "journal_lines"
   WHERE "entry_id" = v_entry_id;

  IF v_lines < 2 THEN
    RAISE EXCEPTION 'Jurnal % harus punya minimal 2 baris (ada %)', v_entry_id, v_lines
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_debit <> v_credit THEN
    RAISE EXCEPTION 'Jurnal % tidak seimbang: debit % ≠ kredit %', v_entry_id, v_debit, v_credit
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER journal_entries_balanced
  AFTER INSERT ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms_assert_journal_balanced();

CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION hms_assert_journal_balanced();

-- ─────────────────────────────────────────────────────────────
-- 5. Validasi nilai master
-- ─────────────────────────────────────────────────────────────
ALTER TABLE "tax_rates"
  ADD CONSTRAINT tax_rates_rate_check CHECK (rate >= 0 AND rate <= 1),
  ADD CONSTRAINT tax_rates_scale_check CHECK (scale BETWEEN 0 AND 4),
  ADD CONSTRAINT tax_rates_period_check CHECK (effective_to IS NULL OR effective_to >= effective_from);

ALTER TABLE "fiscal_periods"
  ADD CONSTRAINT fiscal_periods_month_check CHECK (month BETWEEN 1 AND 12);

ALTER TABLE "document_sequences"
  ADD CONSTRAINT document_sequences_next_number_check CHECK (next_number >= 1);

ALTER TABLE "license_state"
  ADD CONSTRAINT license_state_singleton CHECK (id = 1);
