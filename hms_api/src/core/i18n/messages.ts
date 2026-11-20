/**
 * Katalog pesan error per bahasa. Kunci = kode error di AppError.
 * Bahasa dipilih dari header Accept-Language (id/en), default id.
 * Placeholder {nama} diisi dari AppError.params.
 */
export const SUPPORTED_LANGUAGES = ['id', 'en'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

type Catalog = Record<string, string>;

const id: Catalog = {
  INTERNAL_ERROR: 'Terjadi kesalahan pada server',
  ROUTE_NOT_FOUND: 'Endpoint tidak ditemukan',
  NOT_FOUND: 'Data tidak ditemukan',
  VALIDATION_FAILED: 'Data yang dikirim tidak valid',
  UNAUTHENTICATED: 'Silakan login terlebih dahulu',
  TOKEN_INVALID: 'Sesi tidak valid atau sudah berakhir, silakan login ulang',
  PASSWORD_CHANGE_REQUIRED: 'Anda wajib mengganti password sebelum melanjutkan',
  INVALID_CREDENTIALS: 'Username atau password salah',
  ACCOUNT_LOCKED: 'Akun dikunci sementara karena terlalu banyak percobaan login. Coba lagi dalam {minutes} menit',
  ACCOUNT_INACTIVE: 'Akun tidak aktif. Hubungi administrator',
  TOO_MANY_REQUESTS: 'Terlalu banyak permintaan, coba lagi sebentar lagi',
  REFRESH_TOKEN_INVALID: 'Sesi tidak valid atau sudah berakhir, silakan login ulang',
  REFRESH_TOKEN_REUSED: 'Sesi dibatalkan karena terdeteksi pemakaian ulang token. Silakan login ulang',
  CURRENT_PASSWORD_WRONG: 'Password saat ini salah',
  PASSWORD_POLICY: 'Password baru tidak memenuhi ketentuan',
  DEVICE_INACTIVE: 'Perangkat ini dinonaktifkan. Hubungi administrator',
  PROPERTY_REQUIRED: 'Header X-Property-Id wajib diisi dengan ID hotel yang valid',
  PROPERTY_ACCESS_DENIED: 'Anda tidak punya akses ke hotel ini',
  FORBIDDEN: 'Anda tidak punya izin untuk melakukan aksi ini',
  VERSION_CONFLICT: 'Data sudah diubah oleh pengguna lain. Muat ulang lalu coba lagi',
  ROLE_NOT_FOUND: 'Role tidak ditemukan',
  ROLE_CODE_TAKEN: 'Kode role sudah dipakai',
  ROLE_LEVEL_FORBIDDEN: 'Anda hanya bisa mengelola role dengan level di bawah level Anda ({level})',
  ROLE_PROTECTED: 'Role Owner tidak bisa diubah atau dihapus',
  ROLE_SYSTEM_UNDELETABLE: 'Role bawaan sistem tidak bisa dihapus; nonaktifkan saja',
  ROLE_IN_USE: 'Role masih dipakai {count} user. Pindahkan user ke role lain atau nonaktifkan role',
  PERMISSION_ESCALATION: 'Anda tidak bisa memberikan izin yang tidak Anda miliki',
  USER_NOT_FOUND: 'User tidak ditemukan',
  USERNAME_TAKEN: 'Username sudah dipakai',
  USER_LEVEL_FORBIDDEN: 'Anda hanya bisa mengelola user dengan jabatan di bawah Anda',
  USER_SELF_FORBIDDEN: 'Anda tidak bisa melakukan aksi ini pada akun sendiri',
  ORG_ROLE_FORBIDDEN: 'Hanya user dengan role tingkat organisasi yang bisa memberi role tingkat organisasi',
  ROLE_INACTIVE: 'Role tidak aktif',
  INVALID_REFERENCE: 'Data rujukan tidak ditemukan di hotel ini',
  DUPLICATE_VALUE: 'Data dengan nilai yang sama sudah ada',
  BULK_LIMIT: 'Maksimal {max} data sekali proses',
  IN_USE: 'Tidak bisa dinonaktifkan karena masih dipakai data aktif lain',
  SETTING_NOT_FOUND: 'Setting tidak dikenal',
  BUSINESS_DATE_CHANGED: 'Business date sudah berubah. Muat ulang lalu coba lagi',
  NEXT_NUMBER_TOO_LOW: 'Nomor berikutnya tidak boleh lebih kecil dari counter sekarang ({current})',
};

const en: Catalog = {
  INTERNAL_ERROR: 'An internal server error occurred',
  ROUTE_NOT_FOUND: 'Endpoint not found',
  NOT_FOUND: 'Data not found',
  VALIDATION_FAILED: 'The submitted data is invalid',
  UNAUTHENTICATED: 'Please log in first',
  TOKEN_INVALID: 'Your session is invalid or has expired, please log in again',
  PASSWORD_CHANGE_REQUIRED: 'You must change your password before continuing',
  INVALID_CREDENTIALS: 'Incorrect username or password',
  ACCOUNT_LOCKED: 'Account temporarily locked due to too many login attempts. Try again in {minutes} minutes',
  ACCOUNT_INACTIVE: 'Account is inactive. Contact your administrator',
  TOO_MANY_REQUESTS: 'Too many requests, please try again shortly',
  REFRESH_TOKEN_INVALID: 'Your session is invalid or has expired, please log in again',
  REFRESH_TOKEN_REUSED: 'Session revoked because token reuse was detected. Please log in again',
  CURRENT_PASSWORD_WRONG: 'Current password is incorrect',
  PASSWORD_POLICY: 'The new password does not meet the requirements',
  DEVICE_INACTIVE: 'This device has been deactivated. Contact your administrator',
  PROPERTY_REQUIRED: 'The X-Property-Id header must contain a valid hotel ID',
  PROPERTY_ACCESS_DENIED: 'You do not have access to this hotel',
  FORBIDDEN: 'You do not have permission to perform this action',
  VERSION_CONFLICT: 'This data was changed by another user. Reload and try again',
  ROLE_NOT_FOUND: 'Role not found',
  ROLE_CODE_TAKEN: 'Role code is already in use',
  ROLE_LEVEL_FORBIDDEN: 'You can only manage roles below your own level ({level})',
  ROLE_PROTECTED: 'The Owner role cannot be changed or deleted',
  ROLE_SYSTEM_UNDELETABLE: 'Built-in system roles cannot be deleted; deactivate them instead',
  ROLE_IN_USE: 'Role is still assigned to {count} users. Move them to another role or deactivate the role',
  PERMISSION_ESCALATION: 'You cannot grant permissions you do not have',
  USER_NOT_FOUND: 'User not found',
  USERNAME_TAKEN: 'Username is already taken',
  USER_LEVEL_FORBIDDEN: 'You can only manage users below your own level',
  USER_SELF_FORBIDDEN: 'You cannot perform this action on your own account',
  ORG_ROLE_FORBIDDEN: 'Only users with an organization-level role can grant organization-level roles',
  ROLE_INACTIVE: 'Role is inactive',
  INVALID_REFERENCE: 'Referenced data was not found in this property',
  DUPLICATE_VALUE: 'A record with the same value already exists',
  BULK_LIMIT: 'At most {max} records per request',
  IN_USE: 'Cannot deactivate: still used by other active records',
  SETTING_NOT_FOUND: 'Unknown setting',
  BUSINESS_DATE_CHANGED: 'The business date has changed. Reload and try again',
  NEXT_NUMBER_TOO_LOW: 'The next number cannot be lower than the current counter ({current})',
};

const catalogs: Record<Language, Catalog> = { id, en };

export function resolveLanguage(acceptLanguage: string | undefined): Language {
  const first = acceptLanguage?.split(',')[0]?.trim().slice(0, 2).toLowerCase();
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(first ?? '') ? (first as Language) : 'id';
}

export function translate(code: string, language: Language, params?: Record<string, string | number>): string | undefined {
  const template = catalogs[language][code] ?? catalogs.id[code];
  if (!template) return undefined;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? `{${key}}`));
}
