/**
 * Katalog setting per hotel. Setiap setting punya tipe (skema Zod) dan nilai default.
 * Hotel hanya menyimpan nilai yang diubah; selebihnya memakai default.
 * Menambah setting baru = menambah satu entri di sini.
 */
import { z, type ZodType } from 'zod';
import { DOC_TYPES, DOC_TYPE_KEYS, numberingKey } from '../numbering/doc-types.js';
import { numberFormatSchema } from '../numbering/format.js';

export interface SettingDef<T = unknown> {
  key: string;
  group: SettingGroup;
  label: { id: string; en: string };
  description?: { id: string; en: string };
  schema: ZodType<T>;
  default: T;
}

export const SETTING_GROUPS = ['appearance', 'frontOffice', 'reservation', 'nightAudit', 'housekeeping', 'finance', 'numbering'] as const;

/** Template tema yang disediakan Kovalen. Warna status kamar/peringatan tidak ikut tema. */
export const THEME_IDS = ['maroon', 'navy', 'hutan', 'laut', 'emas', 'terakota', 'terang'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type SettingGroup = (typeof SETTING_GROUPS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format HH:mm');

function def<T>(d: SettingDef<T>): SettingDef<T> {
  return d;
}

/** Setting dengan tipe pasti, untuk dipakai modul lain lewat getSetting(). */
export const SETTINGS = {
  theme: def({
    key: 'appearance.theme',
    group: 'appearance',
    label: { id: 'Tema warna aplikasi', en: 'Application color theme' },
    description: { id: 'Berlaku untuk semua pengguna di hotel ini', en: 'Applies to every user of this property' },
    schema: z.enum(THEME_IDS),
    default: 'maroon' as ThemeId,
  }),
  lateCheckOutGraceMinutes: def({
    key: 'frontOffice.lateCheckOutGraceMinutes',
    group: 'frontOffice',
    label: { id: 'Toleransi late check-out (menit)', en: 'Late check-out grace (minutes)' },
    description: { id: 'Lewat dari ini, late check-out bisa dikenakan biaya', en: 'Beyond this a late check-out fee may apply' },
    schema: z.number().int().min(0).max(240),
    default: 30,
  }),
  requireGuestIdOnCheckIn: def({
    key: 'frontOffice.requireGuestIdOnCheckIn',
    group: 'frontOffice',
    label: { id: 'Wajib identitas tamu saat check-in', en: 'Require guest ID at check-in' },
    schema: z.boolean(),
    default: true,
  }),
  cancellationChargeCode: def({
    key: 'frontOffice.cancellationChargeCode',
    group: 'frontOffice',
    label: { id: 'Kode transaksi denda batal / no-show', en: 'Cancellation / no-show charge code' },
    description: { id: 'Dipakai saat menagih denda lewat folio non-tamu', en: 'Used when billing the penalty on a non-guest folio' },
    schema: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/),
    default: 'RMNS',
  }),
  holdUnguaranteedUntil: def({
    key: 'reservation.holdUnguaranteedUntil',
    group: 'reservation',
    label: { id: 'Tahan reservasi tanpa jaminan sampai jam', en: 'Hold non-guaranteed reservations until' },
    schema: time,
    default: '18:00',
  }),
  autoNoShow: def({
    key: 'reservation.autoNoShowOnNightAudit',
    group: 'reservation',
    label: { id: 'Tandai no-show otomatis saat night audit', en: 'Mark no-shows automatically at night audit' },
    schema: z.boolean(),
    default: true,
  }),
  weekendNights: def({
    key: 'reservation.weekendNights',
    group: 'reservation',
    label: { id: 'Malam akhir pekan (harga weekend)', en: 'Weekend nights (weekend rate)' },
    description: { id: '0 = Minggu … 6 = Sabtu. Default Jumat & Sabtu malam', en: '0 = Sunday … 6 = Saturday. Default Friday & Saturday nights' },
    schema: z.array(z.number().int().min(0).max(6)).max(7),
    default: [5, 6] as number[],
  }),
  overbookingLimit: def({
    key: 'reservation.overbookingLimit',
    group: 'reservation',
    label: { id: 'Batas overbooking per tipe kamar per malam', en: 'Overbooking limit per room type per night' },
    description: { id: '0 = tidak boleh melebihi jumlah kamar', en: '0 = never exceed room count' },
    schema: z.number().int().min(0).max(50),
    default: 0,
  }),
  nightAuditTime: def({
    key: 'nightAudit.scheduledTime',
    group: 'nightAudit',
    label: { id: 'Jadwal night audit', en: 'Night audit schedule' },
    description: { id: 'Pengingat jam night audit; prosesnya tetap dijalankan petugas', en: 'Reminder time; the audit is still run by staff' },
    schema: time,
    default: '02:00',
  }),
  requireCashierClosed: def({
    key: 'nightAudit.requireCashierShiftsClosed',
    group: 'nightAudit',
    label: { id: 'Semua shift kasir harus ditutup sebelum night audit', en: 'All cashier shifts must be closed before night audit' },
    schema: z.boolean(),
    default: true,
  }),
  highBalanceLimit: def({
    key: 'nightAudit.highBalanceLimit',
    group: 'nightAudit',
    label: { id: 'Batas saldo tinggi folio in-house', en: 'In-house folio high balance limit' },
    description: { id: 'Folio dengan saldo di atas nilai ini masuk laporan High Balance (0 = tidak dicek)', en: 'Folios above this balance appear on the High Balance report (0 = off)' },
    schema: z.number().int().min(0).max(1_000_000_000),
    default: 5_000_000,
  }),
  occupiedToDirty: def({
    key: 'housekeeping.occupiedToDirtyOnNightAudit',
    group: 'housekeeping',
    label: { id: 'Kamar terisi menjadi kotor setelah night audit', en: 'Occupied rooms become dirty after night audit' },
    schema: z.boolean(),
    default: true,
  }),
  requireInspection: def({
    key: 'housekeeping.requireInspection',
    group: 'housekeeping',
    label: { id: 'Check-in hanya ke kamar yang sudah diinspeksi', en: 'Check in only to inspected rooms' },
    description: { id: 'Aktif: kamar VC belum boleh dijual sampai supervisor menginspeksi (INS)', en: 'On: VC rooms cannot be sold until a supervisor inspects them (INS)' },
    schema: z.boolean(),
    default: false,
  }),
  roundingUnit: def({
    key: 'finance.roundingUnit',
    group: 'finance',
    label: { id: 'Satuan pembulatan tagihan', en: 'Bill rounding unit' },
    description: { id: 'Total tagihan dibulatkan ke kelipatan ini (1 = tanpa pembulatan)', en: 'Bill totals are rounded to this multiple (1 = none)' },
    schema: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(500), z.literal(1000)]),
    default: 1,
  }),
  roundingMode: def({
    key: 'finance.roundingMode',
    group: 'finance',
    label: { id: 'Arah pembulatan', en: 'Rounding mode' },
    schema: z.enum(['NEAREST', 'UP', 'DOWN']),
    default: 'NEAREST',
  }),
  cashierShiftRequired: def({
    key: 'finance.cashierShiftRequired',
    group: 'finance',
    label: { id: 'Pembayaran wajib dalam shift kasir yang dibuka', en: 'Payments require an open cashier shift' },
    schema: z.boolean(),
    default: true,
  }),
  roomRateIncludesTax: def({
    key: 'finance.roomRateIncludesTaxAndService',
    group: 'finance',
    label: { id: 'Harga kamar sudah termasuk pajak & service (nett)', en: 'Room rates include tax & service (nett)' },
    schema: z.boolean(),
    default: false,
  }),
};

const numberingDefs = DOC_TYPE_KEYS.map((docType) =>
  def({
    key: numberingKey(docType),
    group: 'numbering',
    label: { id: `Format nomor ${DOC_TYPES[docType].label.id}`, en: `${DOC_TYPES[docType].label.en} number format` },
    schema: numberFormatSchema,
    default: { ...DOC_TYPES[docType].default },
  }),
);

export const SETTING_CATALOG: ReadonlyMap<string, SettingDef> = new Map(
  [...Object.values(SETTINGS), ...numberingDefs].map((d) => [d.key, d as SettingDef]),
);
