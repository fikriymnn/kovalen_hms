-- AlterEnum
ALTER TYPE "period_status" ADD VALUE 'LOCKED';

-- AlterTable
ALTER TABLE "fiscal_periods" ADD COLUMN     "locked_at" TIMESTAMPTZ(3),
ADD COLUMN     "locked_by" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- ─────────────────────────────────────────────────────────────
-- Jurnal hanya boleh masuk ke periode fiskal yang OPEN
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_journal_period_open() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status::text INTO v_status
    FROM "fiscal_periods"
   WHERE property_id = NEW.property_id
     AND year = EXTRACT(YEAR FROM NEW.business_date)
     AND month = EXTRACT(MONTH FROM NEW.business_date);
  IF v_status IS NULL OR v_status <> 'OPEN' THEN
    RAISE EXCEPTION 'Periode % untuk jurnal % tidak terbuka (%)', to_char(NEW.business_date, 'YYYY-MM'), NEW."number", coalesce(v_status, 'belum dibuat')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER journal_entries_period_open
  BEFORE INSERT ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION hms_journal_period_open();

-- ─────────────────────────────────────────────────────────────
-- Baris jurnal: akun harus milik hotel yang sama dan bisa diposting
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_journal_line_account() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM "accounts" a
      JOIN "journal_entries" e ON e.id = NEW.entry_id
     WHERE a.id = NEW.account_id
       AND a.property_id = e.property_id
       AND a.is_postable
  ) THEN
    RAISE EXCEPTION 'Akun % tidak bisa diposting di jurnal ini', NEW.account_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER journal_lines_account_check
  BEFORE INSERT ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION hms_journal_line_account();

-- ─────────────────────────────────────────────────────────────
-- Periode fiskal: tidak bisa dihapus; periode LOCKED tidak bisa diubah
-- ─────────────────────────────────────────────────────────────
CREATE FUNCTION hms_fiscal_period_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Periode fiskal tidak boleh dihapus'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status::text = 'LOCKED' THEN
    RAISE EXCEPTION 'Periode %-% sudah dikunci permanen', OLD.year, OLD.month
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER fiscal_periods_guard
  BEFORE UPDATE OR DELETE ON "fiscal_periods"
  FOR EACH ROW EXECUTE FUNCTION hms_fiscal_period_guard();

CREATE TRIGGER fiscal_periods_no_truncate
  BEFORE TRUNCATE ON "fiscal_periods"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();
