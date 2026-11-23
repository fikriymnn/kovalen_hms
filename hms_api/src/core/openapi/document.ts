import { createDocument, type ZodOpenApiPathsObject } from 'zod-openapi';
import { authPaths } from '../../modules/auth/auth.openapi.js';
import { masterDataPaths } from '../../modules/master-data/master-data.routes.js';
import { settingsPaths } from '../../modules/settings/settings.openapi.js';
import { accountingPaths } from '../../modules/accounting/accounting.openapi.js';
import { taxTypePaths } from '../../modules/tax/tax-types.js';
import { transactionCodePaths } from '../../modules/tax/transaction-codes.js';
import { licensePaths } from '../../modules/license/license.routes.js';
import { syncPaths } from '../../modules/sync/sync.routes.js';
import { guestPaths } from '../../modules/reservations/guests.js';
import { ratePlanPaths } from '../../modules/reservations/rate-plans.js';
import { reservationPaths } from '../../modules/reservations/reservations.routes.js';
import { folioPaths } from '../../modules/front-desk/folios.js';
import { shiftPaths } from '../../modules/front-desk/shifts.js';
import { stayPaths } from '../../modules/front-desk/stays.js';
import { companyPaths } from '../../modules/companies/companies.js';
import { cityLedgerPaths } from '../../modules/city-ledger/city-ledger.routes.js';
import { groupPaths } from '../../modules/groups/groups.js';
import { nightAuditPaths } from '../../modules/night-audit/night-audit.routes.js';
import { housekeepingPaths } from '../../modules/housekeeping/housekeeping.routes.js';
import { healthPaths } from '../../modules/health/health.openapi.js';
import { rolesPaths } from '../../modules/roles/roles.openapi.js';
import { usersPaths } from '../../modules/users/users.openapi.js';
import { APP_VERSION } from '../../version.js';

/** Daftar path per modul. Modul baru menambahkan path-nya di sini. */
const modulePaths: ZodOpenApiPathsObject[] = [healthPaths, authPaths, rolesPaths, usersPaths, masterDataPaths, settingsPaths, accountingPaths, taxTypePaths, transactionCodePaths, guestPaths, ratePlanPaths, reservationPaths, stayPaths, folioPaths, shiftPaths, companyPaths, groupPaths, cityLedgerPaths, nightAuditPaths, housekeepingPaths, licensePaths, syncPaths];

export function buildOpenApiDocument() {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Kovalen HMS API',
      version: APP_VERSION,
      description:
        'API server lokal Kovalen HMS. Semua endpoint di bawah `/api/v1`. ' +
        'Uang dikirim sebagai string desimal. Bahasa pesan mengikuti header `Accept-Language` (id/en).\n\n' +
        '**Cara uji:** panggil `POST /api/v1/auth/login`, salin `accessToken`, lalu isi di bagian Authentication (Bearer). ' +
        'Endpoint per hotel juga butuh header `X-Property-Id` berisi `user.properties[].id` dari respons login.',
    },
    servers: [{ url: '/', description: 'Server ini' }],
    tags: [
      { name: 'Health', description: 'Status server dan dependency' },
      { name: 'Auth', description: 'Login, token, ganti password' },
      { name: 'Roles', description: 'Role, izin per fitur, batas approval' },
      { name: 'Users', description: 'User, akses per hotel/organisasi, reset password' },
      { name: 'Master Data', description: 'Profil hotel, gedung, lantai, tipe kamar, kamar, departemen, cost center' },
      { name: 'Settings', description: 'Setting per hotel dan business date' },
      { name: 'Numbering', description: 'Format penomoran dokumen per hotel' },
      { name: 'Accounting', description: 'Chart of accounts, periode fiskal, jurnal, trial balance' },
      { name: 'License', description: 'Status dan pemasangan lisensi' },
      { name: 'Tax & Posting', description: 'Tipe dan tarif pajak, transaction code, posting rule, simulasi posting' },
      { name: 'Companies', description: 'Profil perusahaan dan travel agent (berlaku untuk organisasi)' },
      { name: 'Groups', description: 'Grup: block kamar, pick-up, rooming list, master folio' },
      { name: 'City Ledger', description: 'Piutang usaha: akun, invoice, pembayaran, credit note, statement, aging' },
      { name: 'Housekeeping', description: 'Status kamar, OOO/OOS bertanggal, penugasan room attendant, inspeksi, checklist, discrepancy' },
      { name: 'Night Audit', description: 'Tutup hari: no-show, room charge otomatis, ganti business date, laporan harian' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token dari /auth/login' },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: Object.assign({}, ...modulePaths),
  });
}
