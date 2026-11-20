/**
 * Daftar fitur dan aksi untuk role dinamis (SYS-01).
 * Kunci fitur dipakai di RolePermission.feature dan di middleware requirePermission(feature, action).
 */
export const ACTIONS = ['create', 'read', 'update', 'delete', 'approve'] as const;
export type Action = (typeof ACTIONS)[number];

export const FEATURES = [
  // organisasi dan master data
  'organization',
  'property',
  'building',
  'floor',
  'room_type',
  'room',
  'department',
  'cost_center',
  // user dan sistem
  'user',
  'role',
  'device',
  'setting',
  'audit_log',
  'business_date',
  'license',
  // akuntansi dan pajak
  'fiscal_period',
  'account',
  'journal',
  'transaction_code',
  'posting_rule',
  'tax',
] as const;
export type Feature = (typeof FEATURES)[number];

export type PermissionGrant = Partial<Record<Feature, readonly Action[]>>;

export const ALL: readonly Action[] = ACTIONS;
export const READ: readonly Action[] = ['read'];
export const CRU: readonly Action[] = ['create', 'read', 'update'];
export const CRUD: readonly Action[] = ['create', 'read', 'update', 'delete'];
