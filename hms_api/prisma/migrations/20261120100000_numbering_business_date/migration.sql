-- AlterTable
ALTER TABLE "document_sequences" DROP COLUMN "prefix",
ALTER COLUMN "period" SET DATA TYPE VARCHAR(8);

-- Pengaman: periode hanya ALL / YYYY / YYYYMM / YYYYMMDD
ALTER TABLE "document_sequences"
  ADD CONSTRAINT document_sequences_period_check CHECK (period ~ '^(ALL|[0-9]{4}|[0-9]{6}|[0-9]{8})$');

-- Pengaman: business date hanya boleh tetap atau maju tepat satu hari (lewat night audit)
CREATE OR REPLACE FUNCTION hms_business_date_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.current_date <> OLD.current_date AND NEW.current_date <> OLD.current_date + 1 THEN
    RAISE EXCEPTION 'business date hanya boleh maju satu hari (% -> %)', OLD.current_date, NEW.current_date
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER business_dates_forward_only
  BEFORE UPDATE ON "business_dates"
  FOR EACH ROW EXECUTE FUNCTION hms_business_date_guard();

CREATE TRIGGER business_dates_no_delete
  BEFORE DELETE OR TRUNCATE ON "business_dates"
  FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();
