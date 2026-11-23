-- Kovalen HMS — pengaman night audit (Fase 1, langkah 1.4)

-- 1. Night audit tidak bisa dihapus; yang sudah COMPLETED tidak bisa diubah
CREATE FUNCTION hms_night_audit_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Night audit tidak boleh dihapus' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'COMPLETED' THEN
    RAISE EXCEPTION 'Night audit % sudah selesai dan tidak bisa diubah', OLD.business_date USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.property_id <> OLD.property_id OR NEW.business_date <> OLD.business_date THEN
    RAISE EXCEPTION 'Hotel dan tanggal night audit tidak bisa diubah' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER night_audits_guard BEFORE UPDATE OR DELETE ON "night_audits" FOR EACH ROW EXECUTE FUNCTION hms_night_audit_guard();
CREATE TRIGGER night_audits_no_truncate BEFORE TRUNCATE ON "night_audits" FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();
ALTER TABLE "night_audits"
  ADD CONSTRAINT night_audits_status_check CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL) AND attempts >= 1);

-- 2. Snapshot laporan append-only, tanggal sama dengan night audit-nya
CREATE TRIGGER night_audit_reports_append_only BEFORE UPDATE OR DELETE ON "night_audit_reports" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER night_audit_reports_no_truncate BEFORE TRUNCATE ON "night_audit_reports" FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();
CREATE FUNCTION hms_night_audit_report_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM night_audits a WHERE a.id = NEW.night_audit_id AND a.property_id = NEW.property_id AND a.business_date = NEW.business_date AND a.status = 'RUNNING') THEN
    RAISE EXCEPTION 'Laporan hanya bisa dibuat oleh night audit yang sedang berjalan' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER night_audit_reports_guard BEFORE INSERT ON "night_audit_reports" FOR EACH ROW EXECUTE FUNCTION hms_night_audit_report_guard();

-- 3. Kebijakan no-show rate plan; reservasi NO_SHOW wajib tercatat waktunya
ALTER TABLE "rate_plans"
  ADD CONSTRAINT rate_plans_no_show_check CHECK (no_show_penalty <> 'PERCENT' OR (no_show_percent > 0 AND no_show_percent <= 100));
-- rate non-refundable bawaan (NRF): no-show ditagih penuh, sama dengan denda batalnya
UPDATE rate_plans SET no_show_penalty = 'FULL' WHERE cancel_penalty = 'FULL' AND free_cancel_days IS NULL;
ALTER TABLE "reservations"
  ADD CONSTRAINT reservations_no_show_check CHECK (status <> 'NO_SHOW' OR no_show_at IS NOT NULL);

-- 4. Izin fitur baru night_audit untuk role sistem yang sudah ada
INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, 'night_audit', a.action
  FROM roles r
  CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve')) AS a(action)
 WHERE r.is_system AND r.code IN ('OWNER', 'GM')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, 'night_audit', g.action
  FROM roles r
  JOIN (VALUES
    ('FO_MANAGER', 'create'), ('FO_MANAGER', 'read'),
    ('NIGHT_AUDITOR', 'create'), ('NIGHT_AUDITOR', 'read'),
    ('ACCOUNTANT', 'read'), ('INCOME_AUDITOR', 'read')
  ) AS g(code, action) ON g.code = r.code
 WHERE r.is_system
ON CONFLICT DO NOTHING;
