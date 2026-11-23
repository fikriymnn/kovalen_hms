/** Skema request/respons untuk profil tamu, rate plan, ketersediaan dan reservasi. */
import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { codeSchema, i18nTextSchema, updateOf, versionSchema } from '../master-data/common.schema.js';

export const ymd = z.iso.date().meta({ example: '2026-12-24' });
const i18n = z.object({ id: z.string(), en: z.string().optional() });
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const RESERVATION_STATUSES = ['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW'] as const;
export const RESERVATION_SOURCES = ['WALK_IN', 'PHONE', 'EMAIL', 'WEBSITE', 'OTA', 'CORPORATE', 'TRAVEL_AGENT', 'OTHER'] as const;
export const ID_TYPES = ['KTP', 'PASSPORT', 'SIM', 'KITAS', 'OTHER'] as const;
export const POLICY_AMOUNTS = ['NONE', 'FIRST_NIGHT', 'PERCENT', 'FULL'] as const;
export const RESERVATION_BILLINGS = ['GUEST_PAYS', 'ROOM_TO_COMPANY', 'ALL_TO_COMPANY'] as const;
/** Status reservasi yang masih memakai kamar (dihitung di ketersediaan) */
export const ACTIVE_STATUSES = ['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN'] as const;
/** Status yang masih bisa diubah, dibatalkan atau diberi deposit */
export const OPEN_STATUSES = ['TENTATIVE', 'CONFIRMED', 'GUARANTEED'] as const;

export const MAX_NIGHTS = 90;
export const MAX_ROOMS_PER_RESERVATION = 30;

// ---------- Profil tamu ----------
const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{6,20}$/, 'Nomor telepon tidak valid'))
  .meta({ example: '+6281234567890' });

const guestShape = {
  fullName: z.string().trim().min(1).max(120).meta({ example: 'Budi Santoso' }),
  title: z.enum(['MR', 'MRS', 'MS', 'DR', 'PROF']).nullable().optional(),
  email: z.email().trim().toLowerCase().nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  idType: z.enum(ID_TYPES).nullable().optional(),
  idNumber: z.string().trim().min(3).max(40).nullable().optional(),
  nationality: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Kode negara 2 huruf (ISO 3166), misal ID')
    .nullable()
    .optional(),
  birthDate: ymd.nullable().optional(),
  address: optionalText(300),
  city: optionalText(100),
  notes: optionalText(1000),
  isVip: z.boolean().optional(),
};

export const createGuestSchema = z.object(guestShape).meta({ id: 'CreateGuestRequest' });
export type CreateGuestBody = z.infer<typeof createGuestSchema>;
export const updateGuestSchema = updateOf(guestShape, 'UpdateGuestRequest');

export const guestQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Cari nama, telepon, email atau nomor identitas' }),
  includeInactive: z.stringbool().default(false),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const guestDuplicateQuerySchema = z.object({
  phone: phoneSchema.optional(),
  email: z.email().trim().toLowerCase().optional(),
  idNumber: z.string().trim().min(3).max(40).optional(),
  excludeId: z.uuid().optional(),
});

export const guestViewSchema = z
  .object({
    id: z.uuid(),
    organizationId: z.uuid(),
    fullName: z.string(),
    title: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    idType: z.enum(ID_TYPES).nullable(),
    idNumber: z.string().nullable(),
    nationality: z.string().nullable(),
    birthDate: ymd.nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    notes: z.string().nullable(),
    isVip: z.boolean(),
    isActive: z.boolean(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Guest' });

export const guestDuplicateSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    idNumber: z.string().nullable(),
    matchedOn: z.array(z.enum(['phone', 'email', 'idNumber'])),
  })
  .meta({ id: 'GuestDuplicate' });

// ---------- Rate plan ----------
const percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Persen, misal "50" atau "12.5"')
  .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Antara 0 dan 100');

const ratePlanShape = {
  code: codeSchema.meta({ example: 'BAR' }),
  name: i18nTextSchema,
  description: i18nTextSchema.nullable().optional(),
  transactionCodeId: z.uuid().meta({ description: 'Transaction code grup ROOM untuk room charge (pajak & posting)' }),
  includesBreakfast: z.boolean().default(false),
  minStay: z.number().int().min(1).max(MAX_NIGHTS).default(1),
  freeCancelDays: z.number().int().min(0).max(365).nullable().default(null).meta({
    description: 'Gratis batal bila dibatalkan minimal N hari sebelum kedatangan. null = tidak pernah gratis (non-refundable)',
  }),
  cancelPenalty: z.enum(POLICY_AMOUNTS).default('FIRST_NIGHT'),
  cancelPercent: percent.nullable().default(null),
  noShowPenalty: z.enum(POLICY_AMOUNTS).default('FIRST_NIGHT').meta({ description: 'Denda no-show (ditagih night audit); tidak ikut aturan bebas batal' }),
  noShowPercent: percent.nullable().default(null),
  deposit: z.enum(POLICY_AMOUNTS).default('NONE').meta({ description: 'Deposit yang diminta untuk menjamin reservasi' }),
  depositPercent: percent.nullable().default(null),
  sortOrder: z.number().int().min(0).max(999).default(0),
  restricted: z.boolean().default(false).meta({ description: 'Rate kontrak: hanya untuk perusahaan yang punya kontrak (lihat /companies/{id}/rate-plans)' }),
};

const policyRefine = (v: { cancelPenalty?: string; cancelPercent?: string | null; noShowPenalty?: string; noShowPercent?: string | null; deposit?: string; depositPercent?: string | null }) =>
  (v.cancelPenalty !== 'PERCENT' || Boolean(v.cancelPercent)) && (v.noShowPenalty !== 'PERCENT' || Boolean(v.noShowPercent)) && (v.deposit !== 'PERCENT' || Boolean(v.depositPercent));

export const createRatePlanSchema = z
  .object(ratePlanShape)
  .refine(policyRefine, { message: 'Persen wajib diisi bila kebijakan PERCENT', path: ['cancelPercent'] })
  .meta({ id: 'CreateRatePlanRequest' });

export const updateRatePlanSchema = updateOf(
  {
    ...ratePlanShape,
    includesBreakfast: z.boolean(),
    minStay: z.number().int().min(1).max(MAX_NIGHTS),
    freeCancelDays: z.number().int().min(0).max(365).nullable(),
    cancelPenalty: z.enum(POLICY_AMOUNTS),
    cancelPercent: percent.nullable(),
    noShowPenalty: z.enum(POLICY_AMOUNTS),
    noShowPercent: percent.nullable(),
    deposit: z.enum(POLICY_AMOUNTS),
    depositPercent: percent.nullable(),
    sortOrder: z.number().int().min(0).max(999),
    restricted: z.boolean(),
  },
  'UpdateRatePlanRequest',
);

export const ratePriceSchema = z
  .object({
    roomTypeId: z.uuid(),
    weekdayAmount: moneySchema,
    weekendAmount: moneySchema.nullable().optional().meta({ description: 'Kosong = sama dengan hari kerja' }),
    extraAdultAmount: moneySchema.default('0'),
    extraChildAmount: moneySchema.default('0'),
  })
  .meta({ id: 'RatePlanPrice' });

export const putPricesSchema = z
  .object({ version: versionSchema, prices: z.array(ratePriceSchema).max(100) })
  .meta({ id: 'PutRatePlanPricesRequest' });

export const putDaysSchema = z
  .object({
    version: versionSchema,
    roomTypeIds: z.array(z.uuid()).min(1).max(100),
    from: ymd,
    to: ymd.meta({ description: 'Inklusif (malam terakhir yang diubah)' }),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .optional()
      .meta({ description: 'Batasi ke hari tertentu (0 = Minggu). Kosong = semua hari' }),
    amount: moneySchema.nullable().optional().meta({ description: 'Harga khusus; null = kembali ke harga dasar' }),
    closed: z.boolean().optional().meta({ description: 'true = tutup penjualan (stop sell)' }),
    minStay: z.number().int().min(1).max(MAX_NIGHTS).nullable().optional(),
  })
  .refine((v) => v.amount !== undefined || v.closed !== undefined || v.minStay !== undefined, { message: 'Minimal satu nilai diubah' })
  .meta({ id: 'PutRateDaysRequest' });

export const daysQuerySchema = z.object({ from: ymd, to: ymd, roomTypeId: z.uuid().optional() });

export const rateDaySchema = z
  .object({ roomTypeId: z.uuid(), date: ymd, amount: z.string().nullable(), closed: z.boolean(), minStay: z.number().int().nullable() })
  .meta({ id: 'RateDay' });

export const ratePlanViewSchema = z
  .object({
    id: z.uuid(),
    propertyId: z.uuid(),
    code: z.string(),
    name: i18n,
    description: i18n.nullable(),
    transactionCodeId: z.uuid(),
    includesBreakfast: z.boolean(),
    minStay: z.number().int(),
    freeCancelDays: z.number().int().nullable(),
    cancelPenalty: z.enum(POLICY_AMOUNTS),
    cancelPercent: z.string().nullable(),
    noShowPenalty: z.enum(POLICY_AMOUNTS),
    noShowPercent: z.string().nullable(),
    deposit: z.enum(POLICY_AMOUNTS),
    depositPercent: z.string().nullable(),
    sortOrder: z.number().int(),
    restricted: z.boolean(),
    isActive: z.boolean(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    prices: z.array(
      z.object({ roomTypeId: z.uuid(), weekdayAmount: z.string(), weekendAmount: z.string().nullable(), extraAdultAmount: z.string(), extraChildAmount: z.string() }),
    ),
  })
  .meta({ id: 'RatePlan' });

// ---------- Ketersediaan ----------
export const availabilityQuerySchema = z.object({
  from: ymd,
  to: ymd.meta({ description: 'Tanggal check-out (eksklusif). Maksimal 62 malam' }),
});

export const availabilitySchema = z
  .object({
    from: ymd,
    to: ymd,
    overbookingLimit: z.number().int(),
    roomTypes: z.array(
      z.object({
        roomTypeId: z.uuid(),
        code: z.string(),
        name: i18n,
        capacity: z.number().int(),
        nights: z.array(z.object({ date: ymd, booked: z.number().int(), held: z.number().int().meta({ description: 'Sisa block grup yang belum di-pick-up' }), ooo: z.number().int().meta({ description: 'Kamar out of order (keluar dari inventori)' }), available: z.number().int() })),
      }),
    ),
  })
  .meta({ id: 'Availability' });

// ---------- Reservasi ----------
const nightOverrideSchema = z.object({ date: ymd, amount: moneySchema });

export const reservationLineSchema = z
  .object({
    roomTypeId: z.uuid(),
    ratePlanId: z.uuid(),
    arrivalDate: ymd,
    departureDate: ymd,
    adults: z.number().int().min(1).max(20).default(1),
    children: z.number().int().min(0).max(20).default(0),
    roomId: z.uuid().nullable().optional().meta({ description: 'Kamar yang langsung di-assign (opsional)' }),
    guestName: optionalText(120),
    nights: z
      .array(nightOverrideSchema)
      .max(MAX_NIGHTS)
      .optional()
      .meta({ description: 'Harga manual per malam (override). Wajib lengkap semua malam; butuh izin `reservation:approve`' }),
  })
  .meta({ id: 'ReservationLineInput' });
export type ReservationLineInput = z.infer<typeof reservationLineSchema>;

const headerShape = {
  source: z.enum(RESERVATION_SOURCES).default('PHONE'),
  channelRef: z.string().trim().min(1).max(60).nullable().optional().meta({ description: 'Nomor booking dari OTA/website, unik per sumber' }),
  notes: optionalText(2000),
  specialRequests: optionalText(1000),
};

export const createReservationSchema = z
  .object({
    guestId: z.uuid().optional(),
    guest: createGuestSchema.optional().meta({ description: 'Buat profil tamu baru sekaligus (bila guestId kosong)' }),
    status: z.enum(['TENTATIVE', 'CONFIRMED']).default('CONFIRMED'),
    ...headerShape,
    companyId: z.uuid().nullable().optional().meta({ description: 'Perusahaan / travel agent pemesan' }),
    billing: z
      .enum(RESERVATION_BILLINGS)
      .default('GUEST_PAYS')
      .meta({ description: 'ROOM/ALL_TO_COMPANY: saat check-in dibuat folio perusahaan dan tagihan di-route otomatis (wajib companyId)' }),
    groupId: z
      .uuid()
      .nullable()
      .optional()
      .meta({ description: 'Masuk ke grup: kamar diambil dari block grup dan harga per malam memakai harga block (bila diisi)' }),
    rooms: z.array(reservationLineSchema).min(1).max(MAX_ROOMS_PER_RESERVATION),
  })
  .refine((v) => Boolean(v.guestId) !== Boolean(v.guest), { message: 'Isi salah satu: guestId atau guest', path: ['guestId'] })
  .meta({ id: 'CreateReservationRequest' });
export type CreateReservationBody = z.infer<typeof createReservationSchema>;

export const updateReservationSchema = z
  .object({
    version: versionSchema,
    guestId: z.uuid().optional(),
    source: z.enum(RESERVATION_SOURCES).optional(),
    channelRef: headerShape.channelRef,
    notes: headerShape.notes,
    specialRequests: headerShape.specialRequests,
    companyId: z.uuid().nullable().optional(),
    billing: z.enum(RESERVATION_BILLINGS).optional(),
    rooms: z
      .array(reservationLineSchema)
      .min(1)
      .max(MAX_ROOMS_PER_RESERVATION)
      .optional()
      .meta({ description: 'Ganti seluruh daftar kamar; harga dihitung ulang' }),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdateReservationRequest' });
export type UpdateReservationBody = z.infer<typeof updateReservationSchema>;

export const quoteSchema = z
  .object({
    rooms: z.array(reservationLineSchema).min(1).max(MAX_ROOMS_PER_RESERVATION),
    groupId: z.uuid().optional().meta({ description: 'Hitung dengan harga block grup' }),
    companyId: z.uuid().optional().meta({ description: 'Perusahaan (untuk rate kontrak)' }),
  })
  .meta({ id: 'ReservationQuoteRequest' });

export const versionBodySchema = z.object({ version: versionSchema }).meta({ id: 'VersionRequest' });

export const cancelSchema = z
  .object({
    version: versionSchema,
    reason: z.string().trim().min(3).max(500),
    waivePenalty: z.boolean().default(false).meta({ description: 'Hapus denda pembatalan; butuh izin `reservation:approve`' }),
  })
  .meta({ id: 'CancelReservationRequest' });

export const assignRoomSchema = z
  .object({ version: versionSchema, roomId: z.uuid().nullable().meta({ description: 'null = lepas kamar' }) })
  .meta({ id: 'AssignRoomRequest' });

export const depositSchema = z
  .object({
    version: versionSchema,
    transactionCodeId: z.uuid().meta({ description: 'Transaction code grup DEPOSIT (tunai, transfer, kartu, QRIS)' }),
    amount: moneySchema,
    note: optionalText(300),
  })
  .meta({ id: 'ReservationDepositRequest' });

export const reservationListQuerySchema = z.object({
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
    .pipe(z.array(z.enum(RESERVATION_STATUSES)).optional())
    .meta({ description: 'Pisahkan dengan koma, misal CONFIRMED,GUARANTEED' }),
  arrivalFrom: ymd.optional(),
  arrivalTo: ymd.optional(),
  stayDate: ymd.optional().meta({ description: 'Reservasi yang menginap pada malam ini' }),
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Nomor reservasi, nama tamu, telepon atau nomor OTA' }),
  groupId: z.uuid().optional(),
  companyId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const nightView = z.object({ date: ymd, amount: z.string() });
const companyRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable();
const groupRef = z.object({ id: z.uuid(), number: z.string(), name: z.string() }).nullable();
const taxLine = z.object({ code: z.string(), amount: z.string() });
const lineTotals = z.object({ roomCharge: z.string(), taxes: z.array(taxLine), total: z.string() });

export const quoteLineSchema = z.object({
  lineNo: z.number().int(),
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  arrivalDate: ymd,
  departureDate: ymd,
  nights: z.array(nightView),
  rateOverride: z.boolean(),
  ...lineTotals.shape,
  depositRequired: z.string(),
});

export const quoteResultSchema = z
  .object({ lines: z.array(quoteLineSchema), ...lineTotals.shape, depositRequired: z.string(), priceIncludesTax: z.boolean() })
  .meta({ id: 'ReservationQuote' });

export const reservationViewSchema = z
  .object({
    id: z.uuid(),
    propertyId: z.uuid(),
    number: z.string(),
    status: z.enum(RESERVATION_STATUSES),
    source: z.enum(RESERVATION_SOURCES),
    channelRef: z.string().nullable(),
    arrivalDate: ymd,
    departureDate: ymd,
    nights: z.number().int(),
    notes: z.string().nullable(),
    specialRequests: z.string().nullable(),
    confirmedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    cancelPenalty: z.string().nullable(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    guest: z.object({ id: z.uuid(), fullName: z.string(), phone: z.string().nullable(), email: z.string().nullable(), isVip: z.boolean() }),
    company: companyRef,
    group: groupRef,
    billing: z.enum(RESERVATION_BILLINGS),
    penaltyFolio: z.object({ id: z.uuid(), number: z.string(), status: z.enum(['OPEN', 'CLOSED']), balance: z.string() }).nullable().meta({ description: 'Folio tagihan denda batal / no-show' }),
    rooms: z.array(
      z.object({
        id: z.uuid(),
        lineNo: z.number().int(),
        status: z.enum(RESERVATION_STATUSES),
        roomType: z.object({ id: z.uuid(), code: z.string(), name: i18n }),
        ratePlan: z.object({ id: z.uuid(), code: z.string(), name: i18n }),
        room: z.object({ id: z.uuid(), number: z.string() }).nullable(),
        arrivalDate: ymd,
        departureDate: ymd,
        adults: z.number().int(),
        children: z.number().int(),
        guestName: z.string().nullable(),
        rateOverride: z.boolean(),
        nights: z.array(nightView),
        ...lineTotals.shape,
      }),
    ),
    deposits: z.array(
      z.object({ id: z.uuid(), number: z.string(), transactionCode: z.string(), amount: z.string(), note: z.string().nullable(), createdAt: z.iso.datetime() }),
    ),
    totals: z.object({ ...lineTotals.shape, deposit: z.string(), depositRequired: z.string(), depositDue: z.string() }),
  })
  .meta({ id: 'Reservation' });

export const reservationSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    status: z.enum(RESERVATION_STATUSES),
    source: z.enum(RESERVATION_SOURCES),
    channelRef: z.string().nullable(),
    arrivalDate: ymd,
    departureDate: ymd,
    nights: z.number().int(),
    guest: z.object({ id: z.uuid(), fullName: z.string(), phone: z.string().nullable(), isVip: z.boolean() }),
    company: companyRef,
    group: groupRef,
    roomCount: z.number().int(),
    roomTypes: z.array(z.string()),
    roomNumbers: z.array(z.string()),
    adults: z.number().int(),
    children: z.number().int(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'ReservationSummary' });

export const reservationListSchema = z
  .object({ items: z.array(reservationSummarySchema), total: z.number().int(), limit: z.number().int(), offset: z.number().int() })
  .meta({ id: 'ReservationList' });

export const historySchema = z
  .array(
    z.object({
      id: z.uuid(),
      action: z.string(),
      userId: z.uuid().nullable(),
      userName: z.string().nullable(),
      before: z.unknown().nullable(),
      after: z.unknown().nullable(),
      reason: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  )
  .meta({ id: 'ReservationHistory' });
