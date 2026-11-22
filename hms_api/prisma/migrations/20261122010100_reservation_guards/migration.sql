-- Kovalen HMS — pengaman reservasi di level database (Fase 1, langkah 1.1)

-- 1. Satu kamar tidak boleh dipakai dua reservasi aktif pada malam yang tumpang tindih.
--    Dijaga database (exclusion constraint), jadi tetap aman walau dua staf menyimpan bersamaan.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "reservation_rooms"
  ADD CONSTRAINT reservation_rooms_no_double_booking
  EXCLUDE USING gist (
    room_id WITH =,
    daterange(arrival_date, departure_date, '[)') WITH &&
  ) WHERE (room_id IS NOT NULL AND status IN ('TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN'));

-- 2. Validasi nilai
ALTER TABLE "reservation_rooms"
  ADD CONSTRAINT reservation_rooms_dates_check CHECK (departure_date > arrival_date),
  ADD CONSTRAINT reservation_rooms_guests_check CHECK (adults >= 1 AND children >= 0);
ALTER TABLE "reservations"
  ADD CONSTRAINT reservations_dates_check CHECK (departure_date > arrival_date);
ALTER TABLE "reservation_nights"
  ADD CONSTRAINT reservation_nights_amount_check CHECK (amount >= 0);
ALTER TABLE "reservation_deposits"
  ADD CONSTRAINT reservation_deposits_amount_check CHECK (amount > 0);
ALTER TABLE "rate_plan_prices"
  ADD CONSTRAINT rate_plan_prices_amount_check CHECK (weekday_amount >= 0 AND (weekend_amount IS NULL OR weekend_amount >= 0) AND extra_adult_amount >= 0 AND extra_child_amount >= 0);
ALTER TABLE "rate_days"
  ADD CONSTRAINT rate_days_amount_check CHECK ((amount IS NULL OR amount >= 0) AND (min_stay IS NULL OR min_stay >= 1));
ALTER TABLE "rate_plans"
  ADD CONSTRAINT rate_plans_policy_check CHECK (
    min_stay >= 1
    AND (free_cancel_days IS NULL OR free_cancel_days >= 0)
    AND (cancel_penalty <> 'PERCENT' OR (cancel_percent > 0 AND cancel_percent <= 100))
    AND (deposit <> 'PERCENT' OR (deposit_percent > 0 AND deposit_percent <= 100))
  );

-- 3. Deposit tidak boleh diubah atau dihapus (koreksi lewat refund di modul kasir)
CREATE TRIGGER reservation_deposits_append_only
  BEFORE UPDATE OR DELETE ON "reservation_deposits"
  FOR EACH ROW EXECUTE FUNCTION hms_reject_modification();

-- 4. Izin fitur baru (guest, rate_plan, reservation) untuk role sistem yang sudah ada.
--    Server baru mendapat izin ini dari seed; server lama mendapatkannya di sini.
INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, f.feature, a.action
  FROM roles r
  CROSS JOIN (VALUES ('guest'), ('rate_plan'), ('reservation')) AS f(feature)
  CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve')) AS a(action)
 WHERE r.is_system AND r.code IN ('OWNER', 'GM')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, feature, action)
SELECT r.id, g.feature, g.action
  FROM roles r
  JOIN (VALUES
    ('FO_MANAGER', 'guest', 'create'), ('FO_MANAGER', 'guest', 'read'), ('FO_MANAGER', 'guest', 'update'), ('FO_MANAGER', 'guest', 'delete'),
    ('FO_MANAGER', 'rate_plan', 'create'), ('FO_MANAGER', 'rate_plan', 'read'), ('FO_MANAGER', 'rate_plan', 'update'),
    ('FO_MANAGER', 'reservation', 'create'), ('FO_MANAGER', 'reservation', 'read'), ('FO_MANAGER', 'reservation', 'update'),
    ('FO_MANAGER', 'reservation', 'delete'), ('FO_MANAGER', 'reservation', 'approve'),
    ('RECEPTIONIST', 'guest', 'create'), ('RECEPTIONIST', 'guest', 'read'), ('RECEPTIONIST', 'guest', 'update'),
    ('RECEPTIONIST', 'rate_plan', 'read'),
    ('RECEPTIONIST', 'reservation', 'create'), ('RECEPTIONIST', 'reservation', 'read'), ('RECEPTIONIST', 'reservation', 'update'),
    ('NIGHT_AUDITOR', 'guest', 'read'), ('NIGHT_AUDITOR', 'rate_plan', 'read'), ('NIGHT_AUDITOR', 'reservation', 'read'),
    ('ACCOUNTANT', 'guest', 'read'), ('ACCOUNTANT', 'rate_plan', 'read'), ('ACCOUNTANT', 'reservation', 'read'),
    ('INCOME_AUDITOR', 'guest', 'read'), ('INCOME_AUDITOR', 'rate_plan', 'read'), ('INCOME_AUDITOR', 'reservation', 'read'),
    ('EXEC_HOUSEKEEPER', 'reservation', 'read')
  ) AS g(code, feature, action) ON g.code = r.code
 WHERE r.is_system
ON CONFLICT DO NOTHING;
