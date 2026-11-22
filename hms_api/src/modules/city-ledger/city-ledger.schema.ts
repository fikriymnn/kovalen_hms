/** Skema request/respons city ledger (AR): akun, invoice, pembayaran, credit note, statement, aging. */
import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { codeSchema, versionSchema } from '../master-data/common.schema.js';
import { COMPANY_TYPES } from '../companies/companies.schema.js';

const ymd = z.iso.date().meta({ example: '2026-12-24' });
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// ---------- Akun ----------
const accountShape = {
  creditLimit: moneySchema.nullable().optional().meta({ description: 'Batas piutang; null = tanpa batas' }),
  termDays: z.number().int().min(0).max(365).meta({ description: 'Jatuh tempo invoice = tanggal invoice + N hari' }),
  creditHold: z.boolean().meta({ description: 'true = tahan: tidak bisa menerima transfer CL baru' }),
  billingEmail: z.email().trim().toLowerCase().nullable().optional(),
  billingAddress: optionalText(300),
  notes: optionalText(1000),
};

export const createArAccountSchema = z
  .object({
    companyId: z.uuid(),
    code: codeSchema.optional().meta({ description: 'Kosong = kode perusahaan' }),
    ...accountShape,
    termDays: accountShape.termDays.default(30),
    creditHold: accountShape.creditHold.default(false),
  })
  .meta({ id: 'CreateArAccountRequest' });

export const updateArAccountSchema = z
  .object({
    version: versionSchema,
    isActive: z.boolean().optional(),
    code: codeSchema.optional(),
    creditLimit: accountShape.creditLimit,
    termDays: accountShape.termDays.optional(),
    creditHold: accountShape.creditHold.optional(),
    billingEmail: accountShape.billingEmail,
    billingAddress: accountShape.billingAddress,
    notes: accountShape.notes,
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdateArAccountRequest' });

export const arAccountQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Cari kode akun atau nama perusahaan' }),
  includeInactive: z.stringbool().default(false),
  withBalance: z.stringbool().default(false).meta({ description: 'Hanya akun yang masih bersaldo' }),
});

const balanceShape = {
  outstanding: z.string().meta({ description: 'Sisa invoice yang belum lunas' }),
  overdue: z.string().meta({ description: 'Bagian outstanding yang sudah lewat jatuh tempo' }),
  unapplied: z.string().meta({ description: 'Pembayaran yang belum dialokasikan ke invoice' }),
  balance: z.string().meta({ description: 'outstanding − unapplied' }),
  available: z.string().nullable().meta({ description: 'Sisa credit limit; null = tanpa batas' }),
  openInvoices: z.number().int(),
};

export const arAccountViewSchema = z
  .object({
    id: z.uuid(),
    propertyId: z.uuid(),
    code: z.string(),
    company: z.object({ id: z.uuid(), code: z.string(), name: z.string(), type: z.enum(COMPANY_TYPES) }),
    creditLimit: z.string().nullable(),
    termDays: z.number().int(),
    creditHold: z.boolean(),
    billingEmail: z.string().nullable(),
    billingAddress: z.string().nullable(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    ...balanceShape,
  })
  .meta({ id: 'ArAccount' });

// ---------- Invoice ----------
export const AR_INVOICE_STATUSES = ['OPEN', 'PAID', 'VOID'] as const;

export const arInvoiceQuerySchema = z.object({
  arAccountId: z.uuid().optional(),
  status: z.enum(AR_INVOICE_STATUSES).optional(),
  overdue: z.stringbool().optional().meta({ description: 'true = hanya yang lewat jatuh tempo' }),
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Nomor invoice, nomor folio atau keterangan' }),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const accountRef = z.object({ id: z.uuid(), code: z.string(), companyName: z.string() });

export const arInvoiceSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    account: accountRef,
    folio: z.object({ id: z.uuid(), number: z.string(), name: z.string() }).nullable(),
    description: z.string(),
    invoiceDate: ymd,
    dueDate: ymd,
    amount: z.string(),
    settledAmount: z.string(),
    openAmount: z.string(),
    status: z.enum(AR_INVOICE_STATUSES),
    daysOverdue: z.number().int().meta({ description: '0 bila belum jatuh tempo' }),
  })
  .meta({ id: 'ArInvoiceSummary' });

export const arInvoiceListSchema = z
  .object({ items: z.array(arInvoiceSummarySchema), total: z.number().int(), limit: z.number().int(), offset: z.number().int() })
  .meta({ id: 'ArInvoiceList' });

export const arInvoiceViewSchema = arInvoiceSummarySchema
  .extend({
    voidedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    folioLines: z
      .array(z.object({ businessDate: ymd, code: z.string(), description: z.string(), amount: z.string() }))
      .meta({ description: 'Tagihan di folio asal (untuk lampiran invoice)' }),
    settlements: z.array(
      z.object({
        kind: z.enum(['PAYMENT', 'CREDIT_NOTE']),
        id: z.uuid(),
        number: z.string(),
        date: ymd,
        amount: z.string(),
        voided: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'ArInvoice' });

// ---------- Pembayaran ----------
export const allocationInputSchema = z.object({ invoiceId: z.uuid(), amount: moneySchema });

export const arPaymentSchema = z
  .object({
    arAccountId: z.uuid(),
    transactionCodeId: z.uuid().meta({ description: 'Transaction code grup AR_PAYMENT (tunai, transfer, kartu, QRIS)' }),
    amount: moneySchema,
    reference: optionalText(60),
    note: optionalText(300),
    allocations: z.array(allocationInputSchema).max(200).default([]).meta({ description: 'Alokasi ke invoice; sisa menjadi kredit akun (unapplied)' }),
  })
  .meta({ id: 'ArPaymentRequest' });

export const allocateSchema = z.object({ allocations: z.array(allocationInputSchema).min(1).max(200) }).meta({ id: 'ArAllocateRequest' });
export const voidPaymentSchema = z.object({ reason: z.string().trim().min(3).max(300) }).meta({ id: 'VoidArPaymentRequest' });

export const arPaymentQuerySchema = z.object({
  arAccountId: z.uuid().optional(),
  unapplied: z.stringbool().optional().meta({ description: 'true = hanya yang masih punya sisa belum dialokasikan' }),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const arPaymentViewSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    account: accountRef,
    paymentDate: ymd,
    transactionCode: z.string(),
    amount: z.string(),
    allocatedAmount: z.string(),
    unappliedAmount: z.string(),
    reference: z.string().nullable(),
    note: z.string().nullable(),
    journalEntryId: z.uuid(),
    voided: z.boolean(),
    voidDate: ymd.nullable(),
    voidReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    allocations: z.array(z.object({ invoiceId: z.uuid(), invoiceNumber: z.string(), amount: z.string(), createdAt: z.iso.datetime() })),
  })
  .meta({ id: 'ArPayment' });

export const arPaymentListSchema = z
  .object({ items: z.array(arPaymentViewSchema.omit({ allocations: true })), total: z.number().int(), limit: z.number().int(), offset: z.number().int() })
  .meta({ id: 'ArPaymentList' });

// ---------- Credit note ----------
export const creditNoteSchema = z
  .object({
    invoiceId: z.uuid(),
    transactionCodeId: z.uuid().meta({ description: 'Transaction code grup AR_ADJUSTMENT' }),
    amount: moneySchema,
    reason: z.string().trim().min(3).max(300),
  })
  .meta({ id: 'ArCreditNoteRequest', description: 'Potongan nilai invoice. Dibatasi approval limit `ar.adjust`.' });

export const creditNoteViewSchema = z
  .object({ id: z.uuid(), number: z.string(), invoiceId: z.uuid(), noteDate: ymd, amount: z.string(), reason: z.string(), journalEntryId: z.uuid() })
  .meta({ id: 'ArCreditNote' });

// ---------- Statement & aging ----------
export const statementQuerySchema = z.object({ from: ymd, to: ymd });

export const statementSchema = z
  .object({
    account: arAccountViewSchema.pick({ id: true, code: true, company: true, creditLimit: true, termDays: true, billingEmail: true, billingAddress: true }),
    from: ymd,
    to: ymd,
    opening: z.string(),
    rows: z.array(
      z.object({
        date: ymd,
        kind: z.enum(['INVOICE', 'PAYMENT', 'PAYMENT_VOID', 'CREDIT_NOTE']),
        number: z.string(),
        description: z.string(),
        dueDate: ymd.nullable(),
        debit: z.string(),
        credit: z.string(),
        balance: z.string(),
      }),
    ),
    closing: z.string(),
  })
  .meta({ id: 'ArStatement' });

const buckets = {
  current: z.string().meta({ description: 'Belum jatuh tempo' }),
  d1to30: z.string(),
  d31to60: z.string(),
  d61to90: z.string(),
  over90: z.string(),
  outstanding: z.string(),
  unapplied: z.string(),
  balance: z.string(),
};

export const agingSchema = z
  .object({
    asOf: ymd.meta({ description: 'Business date' }),
    rows: z.array(z.object({ account: accountRef, creditLimit: z.string().nullable(), ...buckets })),
    totals: z.object(buckets),
  })
  .meta({ id: 'ArAging' });
