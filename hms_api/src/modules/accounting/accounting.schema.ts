import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { versionSchema } from '../master-data/common.schema.js';

const date = z.iso.date().meta({ example: '2026-11-20' });
const i18n = z.object({ id: z.string(), en: z.string().optional() });

// ---------- Periode fiskal ----------
export const PERIOD_STATUSES = ['OPEN', 'CLOSED', 'LOCKED'] as const;

export const fiscalPeriodSchema = z
  .object({
    id: z.uuid(),
    year: z.number().int(),
    month: z.number().int(),
    status: z.enum(PERIOD_STATUSES),
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.uuid().nullable(),
    lockedAt: z.iso.datetime().nullable(),
    lockedBy: z.uuid().nullable(),
    version: z.number().int(),
  })
  .meta({ id: 'FiscalPeriod' });

export const periodListQuerySchema = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });
export const openYearBodySchema = z.object({ year: z.number().int().min(2000).max(2100) }).meta({ id: 'OpenFiscalYearRequest' });
export const periodActionBodySchema = z.object({ version: versionSchema }).meta({ id: 'FiscalPeriodActionRequest' });
export const reopenBodySchema = z
  .object({ version: versionSchema, reason: z.string().trim().min(5).max(500) })
  .meta({ id: 'ReopenFiscalPeriodRequest' });

// ---------- Jurnal ----------
export const journalLineInputSchema = z
  .object({
    accountId: z.uuid(),
    debit: moneySchema.default('0'),
    credit: moneySchema.default('0'),
    departmentId: z.uuid().nullable().optional(),
    costCenterId: z.uuid().nullable().optional(),
    memo: z.string().trim().max(200).nullable().optional(),
  })
  .meta({ id: 'JournalLineInput' });

export const createJournalBodySchema = z
  .object({
    date: date.optional().meta({ description: 'Tanggal jurnal. Default business date; tidak boleh melewati business date' }),
    description: z.string().trim().min(1).max(500),
    lines: z.array(journalLineInputSchema).min(2).max(200),
  })
  .meta({ id: 'CreateJournalRequest' });

export const reverseJournalBodySchema = z
  .object({
    date: date.optional().meta({ description: 'Tanggal reversal. Default business date' }),
    reason: z.string().trim().min(5).max(300),
  })
  .meta({ id: 'ReverseJournalRequest' });

export const journalListQuerySchema = z.object({
  from: date.optional(),
  to: date.optional(),
  sourceModule: z.string().trim().max(20).optional(),
  status: z.enum(['POSTED', 'REVERSED']).optional(),
  accountId: z.uuid().optional(),
  q: z.string().trim().max(100).optional().meta({ description: 'Cari di nomor atau keterangan' }),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const ref = z.object({ id: z.uuid(), number: z.string() }).nullable();

export const journalSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    businessDate: date,
    sourceModule: z.string(),
    sourceId: z.string().nullable(),
    description: z.string(),
    status: z.enum(['POSTED', 'REVERSED']),
    total: moneySchema,
    reversalOf: ref,
    reversedBy: ref,
    createdAt: z.iso.datetime(),
    createdBy: z.uuid(),
  })
  .meta({ id: 'JournalSummary' });

export const journalDetailSchema = journalSummarySchema
  .extend({
    lines: z.array(
      z.object({
        lineNo: z.number().int(),
        account: z.object({ id: z.uuid(), code: z.string(), name: i18n }),
        department: z.object({ id: z.uuid(), code: z.string() }).nullable(),
        costCenter: z.object({ id: z.uuid(), code: z.string() }).nullable(),
        debit: moneySchema,
        credit: moneySchema,
        memo: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'JournalDetail' });

export const journalPageSchema = z
  .object({ items: z.array(journalSummarySchema), page: z.number().int(), pageSize: z.number().int(), total: z.number().int() })
  .meta({ id: 'JournalPage' });

// ---------- Trial balance ----------
export const trialBalanceQuerySchema = z.object({
  from: date.optional().meta({ description: 'Default: awal bulan business date' }),
  to: date.optional().meta({ description: 'Default: business date' }),
  includeZero: z.stringbool().default(false).meta({ description: 'Ikut tampilkan akun tanpa saldo dan mutasi' }),
});

const signed = z.string().meta({ description: 'Bertanda: positif = debit, negatif = kredit', example: '-1500000.00' });

export const trialBalanceSchema = z
  .object({
    from: date,
    to: date,
    rows: z.array(
      z.object({
        accountId: z.uuid().nullable().meta({ description: 'null untuk baris laba ditahan tahun lalu yang dihitung sistem' }),
        code: z.string(),
        name: i18n,
        type: z.string(),
        normalBalance: z.enum(['DEBIT', 'CREDIT']),
        opening: signed,
        debit: moneySchema,
        credit: moneySchema,
        closing: signed,
      }),
    ),
    totals: z.object({ opening: signed, debit: moneySchema, credit: moneySchema, closing: signed }),
    balanced: z.boolean().meta({ description: 'true bila total saldo awal dan akhir = 0 dan mutasi debit = kredit' }),
  })
  .meta({ id: 'TrialBalance' });
