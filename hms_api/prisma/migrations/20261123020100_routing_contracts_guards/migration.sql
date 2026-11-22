-- Kovalen HMS — pengaman routing, rate kontrak dan folio denda (Fase 1, langkah 1.3b)

-- 1. Routing: target folio di hotel yang sama dan bukan folio milik kamar lain yang dihapus; daftar kode wajib untuk scope CODES
CREATE FUNCTION hms_folio_route_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT property_id FROM folios WHERE id = NEW.target_folio_id) <> NEW.property_id
     OR (SELECT property_id FROM reservation_rooms WHERE id = NEW.reservation_room_id) <> NEW.property_id THEN
    RAISE EXCEPTION 'Routing harus di hotel yang sama' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER folio_routes_guard BEFORE INSERT OR UPDATE ON "folio_routes" FOR EACH ROW EXECUTE FUNCTION hms_folio_route_guard();
ALTER TABLE "folio_routes"
  ADD CONSTRAINT folio_routes_codes_check CHECK ((scope = 'CODES') = (cardinality(COALESCE(transaction_code_ids, '{}')) > 0));

-- 2. Rate kontrak: masa berlaku valid
ALTER TABLE "company_rate_plans"
  ADD CONSTRAINT company_rate_plans_dates_check CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from);

-- 3. Billing ke perusahaan wajib ada perusahaan
ALTER TABLE "reservations"
  ADD CONSTRAINT reservations_billing_company_check CHECK (billing = 'GUEST_PAYS' OR company_id IS NOT NULL);

-- 4. Satu folio denda (non-tamu) per reservasi
CREATE UNIQUE INDEX folios_one_penalty_per_reservation ON "folios" (reservation_id) WHERE type = 'NON_GUEST' AND reservation_id IS NOT NULL;
