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
  // front office
  'guest',
  'rate_plan',
  'reservation',
  'stay',
  'folio',
  'cashier_shift',
  // perusahaan, grup, city ledger
  'company',
  'group',
  'city_ledger',
  // night audit, housekeeping
  'night_audit',
  'housekeeping',
] as const;
export type Feature = (typeof FEATURES)[number];

export type PermissionGrant = Partial<Record<Feature, readonly Action[]>>;

export const ALL: readonly Action[] = ACTIONS;
export const READ: readonly Action[] = ['read'];
export const CRU: readonly Action[] = ['create', 'read', 'update'];
export const CRUD: readonly Action[] = ['create', 'read', 'update', 'delete'];

/** Format string izin di API: "room:update" */
export const permissionKey = (feature: string, action: string) => `${feature}:${action}`;

export const isFeature = (value: string): value is Feature => (FEATURES as readonly string[]).includes(value);
export const isAction = (value: string): value is Action => (ACTIONS as readonly string[]).includes(value);

type I18n = { id: string; en: string };

/** Label untuk layar matriks izin di aplikasi. */
export const FEATURE_LABELS: Record<Feature, I18n> = {
  organization: { id: 'Organisasi', en: 'Organization' },
  property: { id: 'Properti', en: 'Property' },
  building: { id: 'Gedung', en: 'Building' },
  floor: { id: 'Lantai', en: 'Floor' },
  room_type: { id: 'Tipe Kamar', en: 'Room Type' },
  room: { id: 'Kamar', en: 'Room' },
  department: { id: 'Departemen', en: 'Department' },
  cost_center: { id: 'Cost Center', en: 'Cost Center' },
  user: { id: 'User', en: 'User' },
  role: { id: 'Role & Izin', en: 'Roles & Permissions' },
  device: { id: 'Perangkat', en: 'Device' },
  setting: { id: 'Pengaturan', en: 'Settings' },
  audit_log: { id: 'Audit Log', en: 'Audit Log' },
  business_date: { id: 'Business Date', en: 'Business Date' },
  license: { id: 'Lisensi', en: 'License' },
  fiscal_period: { id: 'Periode Fiskal', en: 'Fiscal Period' },
  account: { id: 'Akun (COA)', en: 'Accounts (COA)' },
  journal: { id: 'Jurnal', en: 'Journal' },
  transaction_code: { id: 'Kode Transaksi', en: 'Transaction Code' },
  posting_rule: { id: 'Aturan Posting', en: 'Posting Rule' },
  tax: { id: 'Pajak', en: 'Tax' },
  guest: { id: 'Profil Tamu', en: 'Guest Profile' },
  rate_plan: { id: 'Rate Plan', en: 'Rate Plan' },
  reservation: { id: 'Reservasi', en: 'Reservation' },
  stay: { id: 'Check-in / Check-out', en: 'Check-in / Check-out' },
  folio: { id: 'Folio & Pembayaran', en: 'Folio & Payments' },
  cashier_shift: { id: 'Shift Kasir', en: 'Cashier Shift' },
  company: { id: 'Perusahaan & Travel Agent', en: 'Companies & Travel Agents' },
  group: { id: 'Grup & Block Kamar', en: 'Groups & Room Blocks' },
  city_ledger: { id: 'City Ledger (Piutang)', en: 'City Ledger (Receivables)' },
  night_audit: { id: 'Night audit', en: 'Night audit' },
  housekeeping: { id: 'Housekeeping', en: 'Housekeeping' },
};

export const ACTION_LABELS: Record<Action, I18n> = {
  create: { id: 'Tambah', en: 'Create' },
  read: { id: 'Lihat', en: 'Read' },
  update: { id: 'Ubah', en: 'Update' },
  delete: { id: 'Hapus', en: 'Delete' },
  approve: { id: 'Setujui', en: 'Approve' },
};

/**
 * Aksi yang dibatasi nilai uang per role (ApprovalLimit.action).
 * maxAmount kosong = tanpa batas; tidak ada baris = tidak boleh menyetujui sendiri.
 */
export const APPROVAL_ACTIONS = {
  'folio.void': { id: 'Void transaksi folio', en: 'Void folio transaction' },
  'folio.rebate': { id: 'Rebate / adjustment folio', en: 'Folio rebate / adjustment' },
  'folio.discount': { id: 'Diskon manual', en: 'Manual discount' },
  'folio.refund': { id: 'Refund ke tamu', en: 'Guest refund' },
  'rate.override': { id: 'Ubah harga kamar di bawah rate', en: 'Room rate override' },
  'ar.write_off': { id: 'Write-off piutang', en: 'Receivable write-off' },
  'ar.adjust': { id: 'Credit note city ledger', en: 'City ledger credit note' },
  'ar.creditOverride': { id: 'Transfer CL melebihi credit limit', en: 'City ledger transfer over credit limit' },
  'purchase.approve': { id: 'Setujui purchase order', en: 'Approve purchase order' },
} as const satisfies Record<string, I18n>;
export type ApprovalAction = keyof typeof APPROVAL_ACTIONS;
export const isApprovalAction = (value: string): value is ApprovalAction => value in APPROVAL_ACTIONS;
