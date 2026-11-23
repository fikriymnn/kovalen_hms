import { z } from 'zod';
import { ymd } from '../reservations/reservations.schema.js';

export const NIGHT_AUDIT_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED'] as const;
export const REPORT_KINDS = ['MANAGER_FLASH', 'OCCUPANCY', 'REVENUE', 'TRIAL_BALANCE', 'HIGH_BALANCE', 'RATE_VARIANCE', 'NO_SHOW_CANCEL'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** Kode pemeriksaan pra-audit. BLOCK = harus diselesaikan dulu; WARN = informasi. */
export const CHECK_CODES = ['AUDIT_RUNNING', 'OPEN_SHIFTS', 'DUE_OUTS', 'PERIOD_NOT_OPEN', 'PENDING_ARRIVALS', 'NO_SHOWS', 'ZERO_RATE', 'HIGH_BALANCE', 'NEXT_PERIOD_NOT_OPEN', 'HK_DISCREPANCIES'] as const;

const money = z.string().meta({ example: '1250000.00' });
const pct = z.string().meta({ description: 'Persen, 2 desimal', example: '72.50' });

export const checkItemSchema = z.object({
  id: z.string().meta({ description: 'Id terkait (baris kamar, shift, reservasi, folio)' }),
  label: z.string(),
  reservationId: z.uuid().nullable(),
  folioId: z.uuid().nullable(),
});

export const auditCheckSchema = z
  .object({
    code: z.enum(CHECK_CODES),
    severity: z.enum(['BLOCK', 'WARN']),
    count: z.number().int(),
    items: z.array(checkItemSchema).meta({ description: 'Maksimal 50 baris' }),
  })
  .meta({ id: 'NightAuditCheck' });

const stepsSchema = z
  .object({
    noShow: z.object({ noShow: z.number().int(), cancelled: z.number().int(), partial: z.number().int(), penaltyFolios: z.number().int(), penalty: money }).optional(),
    roomCharges: z.object({ posted: z.number().int(), skipped: z.number().int(), total: money }).optional(),
    housekeeping: z.object({ rooms: z.number().int() }).optional(),
    reports: z.object({ created: z.number().int() }).optional(),
  })
  .meta({ id: 'NightAuditSteps', description: 'Hasil langkah yang sudah selesai' });

export const nightAuditSummarySchema = z
  .object({
    id: z.uuid(),
    businessDate: ymd,
    status: z.enum(NIGHT_AUDIT_STATUSES),
    attempts: z.number().int(),
    steps: stepsSchema,
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    startedAt: z.iso.datetime(),
    startedBy: z.object({ id: z.uuid(), fullName: z.string() }).nullable(),
    completedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'NightAuditSummary' });

export const nightAuditViewSchema = nightAuditSummarySchema
  .extend({ reports: z.array(z.enum(REPORT_KINDS)).meta({ description: 'Laporan yang tersedia' }) })
  .meta({ id: 'NightAudit' });

export const previewSchema = z
  .object({
    businessDate: ymd,
    nextBusinessDate: ymd,
    lastNightAuditAt: z.iso.datetime().nullable(),
    canRun: z.boolean().meta({ description: 'false bila ada pemeriksaan BLOCK' }),
    audit: nightAuditSummarySchema.nullable().meta({ description: 'Audit business date ini yang pernah dicoba (gagal / sedang berjalan)' }),
    checks: z.array(auditCheckSchema),
    counts: z.object({
      inHouse: z.number().int(),
      roomChargesPending: z.number().int(),
      noShowCandidates: z.number().int(),
      dueOuts: z.number().int(),
      openShifts: z.number().int(),
    }),
    settings: z.object({ autoNoShow: z.boolean(), requireCashierClosed: z.boolean(), occupiedToDirty: z.boolean(), highBalanceLimit: z.number().int() }),
  })
  .meta({ id: 'NightAuditPreview' });

export const runSchema = z
  .object({ businessDate: ymd.meta({ description: 'Wajib sama dengan business date aktif (mencegah audit ganda dari layar lama)' }) })
  .meta({ id: 'RunNightAuditRequest' });

export const dateParamSchema = z.object({ date: ymd });
export const reportParamSchema = z.object({ date: ymd, kind: z.enum(REPORT_KINDS) });
export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(31),
  before: ymd.optional().meta({ description: 'Ambil audit sebelum tanggal ini (halaman berikutnya)' }),
});

// ---------- Isi laporan ----------
export const dayFiguresSchema = z
  .object({
    days: z.number().int(),
    totalRooms: z.number().int(),
    oooRooms: z.number().int(),
    availableRooms: z.number().int(),
    roomsSold: z.number().int(),
    compRooms: z.number().int(),
    occupancy: pct,
    roomRevenue: money.meta({ description: 'Semua tagihan grup ROOM (termasuk denda no-show / batal), sebelum pajak' }),
    roomChargeRevenue: money.meta({ description: 'Room charge per malam saja; dasar ADR dan RevPAR' }),
    otherRevenue: money,
    totalRevenue: money,
    serviceAndTax: money,
    adr: money,
    revpar: money,
    adults: z.number().int(),
    children: z.number().int(),
    arrivals: z.number().int(),
    departures: z.number().int(),
    noShows: z.number().int(),
    cancellations: z.number().int(),
    payments: money,
  })
  .meta({ id: 'FlashFigures' });

export const managerFlashSchema = z
  .object({
    today: dayFiguresSchema,
    mtd: dayFiguresSchema,
    ytd: dayFiguresSchema,
    payments: z.array(z.object({ code: z.string(), group: z.string(), count: z.number().int(), amount: money })),
    deposits: money.meta({ description: 'Deposit reservasi diterima hari ini' }),
    tomorrow: z.object({ date: ymd, arrivals: z.number().int(), departures: z.number().int(), roomsBooked: z.number().int(), occupancy: pct }),
  })
  .meta({ id: 'ManagerFlashReport' });

export const occupancyReportSchema = z
  .object({
    rows: z.array(
      z.object({
        roomTypeId: z.uuid(),
        code: z.string(),
        totalRooms: z.number().int(),
        oooRooms: z.number().int(),
        roomsSold: z.number().int(),
        occupancy: pct,
        revenue: money,
        adr: money,
        adults: z.number().int(),
        children: z.number().int(),
      }),
    ),
  })
  .meta({ id: 'OccupancyReport' });

export const revenueReportSchema = z
  .object({
    charges: z.array(z.object({ code: z.string(), group: z.string(), count: z.number().int(), base: money, tax: money, total: money })),
    payments: z.array(z.object({ code: z.string(), group: z.string(), count: z.number().int(), amount: money })),
    totals: z.object({ base: money, tax: money, total: money, payments: money }),
  })
  .meta({ id: 'RevenueReport' });

export const highBalanceReportSchema = z
  .object({
    limit: z.number().int(),
    rows: z.array(
      z.object({
        folioId: z.uuid(),
        number: z.string(),
        type: z.string(),
        name: z.string(),
        room: z.string().nullable(),
        reservationId: z.uuid().nullable(),
        balance: money,
        creditLimit: money.nullable().meta({ description: 'Limit akun city ledger perusahaan (bila ada)' }),
      }),
    ),
  })
  .meta({ id: 'HighBalanceReport' });

export const rateVarianceReportSchema = z
  .object({
    rows: z.array(
      z.object({
        reservationId: z.uuid(),
        number: z.string(),
        room: z.string().nullable(),
        guest: z.string(),
        ratePlan: z.string(),
        roomType: z.string(),
        rack: money,
        actual: money,
        variance: money,
        variancePct: pct,
        reason: z.enum(['OVERRIDE', 'GROUP', 'CHANGED']).meta({ description: 'OVERRIDE = harga manual; GROUP = harga block grup; CHANGED = harga rate plan berubah setelah reservasi dibuat' }),
      }),
    ),
    checked: z.number().int(),
  })
  .meta({ id: 'RateVarianceReport' });

export const noShowCancelReportSchema = z
  .object({
    rows: z.array(
      z.object({
        reservationId: z.uuid(),
        number: z.string(),
        guest: z.string(),
        status: z.enum(['NO_SHOW', 'CANCELLED', 'PARTIAL_NO_SHOW']),
        source: z.enum(['NIGHT_AUDIT', 'MANUAL']),
        rooms: z.number().int(),
        penalty: money,
        deposits: money,
        penaltyFolio: z.string().nullable(),
        reason: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'NoShowCancelReport' });

export const reportSchema = z
  .object({
    kind: z.enum(REPORT_KINDS),
    businessDate: ymd,
    createdAt: z.iso.datetime(),
    data: z.union([managerFlashSchema, occupancyReportSchema, revenueReportSchema, highBalanceReportSchema, rateVarianceReportSchema, noShowCancelReportSchema, z.record(z.string(), z.unknown())]).meta({
      description: 'Isi sesuai `kind`; TRIAL_BALANCE memakai bentuk TrialBalance',
    }),
  })
  .meta({ id: 'NightAuditReport' });
