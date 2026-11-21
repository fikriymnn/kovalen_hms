-- AlterTable
ALTER TABLE "tax_types" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- Tarif pajak bersifat riwayat: nilainya tidak boleh diubah.
-- Satu-satunya perubahan sah adalah mengisi/mengosongkan effective_to saat tarif baru dijadwalkan.
CREATE FUNCTION hms_tax_rate_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'effective_to') IS DISTINCT FROM (to_jsonb(OLD) - 'effective_to') THEN
    RAISE EXCEPTION 'Tarif pajak tidak boleh diubah; jadwalkan tarif baru'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tax_rates_guard
  BEFORE UPDATE ON "tax_rates"
  FOR EACH ROW EXECUTE FUNCTION hms_tax_rate_guard();
