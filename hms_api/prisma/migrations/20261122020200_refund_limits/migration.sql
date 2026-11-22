-- Kovalen HMS — batas refund folio untuk role sistem yang sudah ada
-- Owner & GM tanpa batas, FO Manager Rp 5.000.000; role lain tidak bisa refund sampai diberi batas
INSERT INTO approval_limits (id, role_id, action, max_amount, updated_at)
SELECT gen_random_uuid(), r.id, 'folio.refund', l.max_amount, now()
  FROM roles r
  JOIN (VALUES ('OWNER', NULL::numeric), ('GM', NULL::numeric), ('FO_MANAGER', 5000000::numeric)) AS l(code, max_amount) ON l.code = r.code
 WHERE r.is_system
ON CONFLICT (role_id, action) DO NOTHING;
