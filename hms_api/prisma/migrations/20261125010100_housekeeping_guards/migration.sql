-- Kovalen HMS — pengaman housekeeping (Fase 1, langkah 1.5)

-- 1. Blok OOO/OOS: rentang valid, tidak tumpang tindih per kamar, tidak bisa dihapus;
--    setelah dibuat hanya boleh dilepas (ACTIVE → RELEASED)
ALTER TABLE "room_blocks"
  ADD CONSTRAINT room_blocks_dates_check CHECK (to_date > from_date AND length(trim(reason)) > 0),
  ADD CONSTRAINT room_blocks_released_check CHECK ((status = 'RELEASED') = (released_at IS NOT NULL)),
  ADD CONSTRAINT room_blocks_no_overlap EXCLUDE USING gist (
    room_id WITH =,
    daterange(from_date, to_date, '[)') WITH &&
  ) WHERE (status = 'ACTIVE');

CREATE FUNCTION hms_room_block_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT property_id FROM rooms WHERE id = NEW.room_id) <> NEW.property_id THEN
      RAISE EXCEPTION 'Blok kamar harus di hotel yang sama' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'RELEASED'
     OR NEW.room_id <> OLD.room_id OR NEW.kind <> OLD.kind OR NEW.from_date <> OLD.from_date
     OR NEW.to_date <> OLD.to_date OR NEW.reason <> OLD.reason OR NEW.property_id <> OLD.property_id THEN
    RAISE EXCEPTION 'Blok kamar hanya bisa dilepas, tidak bisa diubah' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER room_blocks_guard BEFORE INSERT OR UPDATE ON "room_blocks" FOR EACH ROW EXECUTE FUNCTION hms_room_block_guard();
CREATE TRIGGER room_blocks_no_delete BEFORE DELETE ON "room_blocks" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

-- 2. Riwayat status kamar: dicatat otomatis setiap hk_status berubah.
--    Sumber dan catatan dikirim aplikasi lewat set_config('hms.hk_source' / 'hms.hk_note', ..., true) di transaksi yang sama.
CREATE FUNCTION hms_room_status_log() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  src text := NULLIF(current_setting('hms.hk_source', true), '');
BEGIN
  IF NEW.hk_status IS DISTINCT FROM OLD.hk_status THEN
    INSERT INTO room_status_logs (id, property_id, room_id, from_status, to_status, source, note, user_id)
    VALUES (gen_random_uuid(), NEW.property_id, NEW.id, OLD.hk_status, NEW.hk_status,
            COALESCE(src, 'SYSTEM')::hk_status_source, NULLIF(current_setting('hms.hk_note', true), ''), NEW.updated_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_status_log AFTER UPDATE OF hk_status ON "rooms" FOR EACH ROW EXECUTE FUNCTION hms_room_status_log();
CREATE TRIGGER room_status_logs_append_only BEFORE UPDATE OR DELETE ON "room_status_logs" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
CREATE TRIGGER room_status_logs_no_truncate BEFORE TRUNCATE ON "room_status_logs" FOR EACH STATEMENT EXECUTE FUNCTION hms_reject_modification();

-- 3. Penugasan dan discrepancy: nilai valid, tidak bisa dihapus
ALTER TABLE "hk_assignments"
  ADD CONSTRAINT hk_assignments_values_check CHECK (credits >= 0 AND priority BETWEEN 0 AND 9);
CREATE TRIGGER hk_assignments_no_delete BEFORE DELETE ON "hk_assignments" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
ALTER TABLE "hk_discrepancies"
  ADD CONSTRAINT hk_discrepancies_resolved_check CHECK ((status = 'RESOLVED') = (resolved_at IS NOT NULL));
CREATE TRIGGER hk_discrepancies_no_delete BEFORE DELETE ON "hk_discrepancies" FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();
ALTER TABLE "room_types"
  ADD CONSTRAINT room_types_cleaning_credits_check CHECK (cleaning_credits BETWEEN 0 AND 20);

-- 4. Izin fitur baru housekeeping untuk role sistem yang sudah ada
INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, 'housekeeping', a.action
  FROM roles r
  CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve')) AS a(action)
 WHERE r.is_system AND r.code IN ('OWNER', 'GM', 'EXEC_HOUSEKEEPER')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, 'housekeeping', g.action
  FROM roles r
  JOIN (VALUES
    ('FO_MANAGER', 'create'), ('FO_MANAGER', 'read'), ('FO_MANAGER', 'update'),
    ('RECEPTIONIST', 'read'), ('RECEPTIONIST', 'update'),
    ('NIGHT_AUDITOR', 'read'),
    ('ROOM_ATTENDANT', 'read'), ('ROOM_ATTENDANT', 'update'),
    ('ENGINEER', 'create'), ('ENGINEER', 'read')
  ) AS g(code, action) ON g.code = r.code
 WHERE r.is_system
ON CONFLICT DO NOTHING;

-- 5. Template checklist umum untuk setiap hotel
INSERT INTO hk_checklist_items (id, property_id, room_type_id, label, sort_order)
SELECT gen_random_uuid(), p.id, NULL, jsonb_build_object('id', c.id_label, 'en', c.en_label), c.sort_order
  FROM properties p
  CROSS JOIN (VALUES
    (1, 'Ganti sprei dan sarung bantal', 'Change bed linen and pillowcases'),
    (2, 'Bersihkan kamar mandi dan toilet', 'Clean bathroom and toilet'),
    (3, 'Ganti handuk', 'Replace towels'),
    (4, 'Isi ulang amenities', 'Restock amenities'),
    (5, 'Vakum / pel lantai', 'Vacuum / mop floor'),
    (6, 'Buang sampah', 'Empty bins'),
    (7, 'Cek minibar', 'Check minibar'),
    (8, 'Cek lampu, AC dan TV', 'Check lights, AC and TV')
  ) AS c(sort_order, id_label, en_label)
 WHERE NOT EXISTS (SELECT 1 FROM hk_checklist_items x WHERE x.property_id = p.id AND x.room_type_id IS NULL);
