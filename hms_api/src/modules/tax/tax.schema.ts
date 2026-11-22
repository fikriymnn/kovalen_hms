import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { auditFieldsSchema, codeSchema, i18nTextSchema, versionSchema, isActiveSchema } from '../master-data/common.schema.js';

export const TAX_BASES = ['NET', 'NET_PLUS_PREVIOUS'] as const;
export const ROUNDINGS = ['HALF_UP', 'UP', 'DOWN'] as const;
export const TRX_GROUPS = ['ROOM', 'FNB', 'OTHER_REVENUE', 'ALLOWANCE', 'PAYMENT', 'DEPOSIT', 'PAID_OUT', 'TRANSFER', 'AR_PAYMENT', 'AR_ADJUSTMENT'] as const;
/** Grup tanpa pajak: perpindahan uang, bukan penjualan */
export const UNTAXED_GROUPS = new Set(['PAYMENT', 'DEPOSIT', 'PAID_OUT', 'TRANSFER', 'AR_PAYMENT', 'AR_ADJUSTMENT']);

const date = z.iso.date().meta({ example: '2027-01-01' });
const i18n = z.object({ id: z.string(), en: z.string().optional() });

// ---------- Tipe & tarif pajak ----------
export const taxTypeShape = {
  code: codeSchema.meta({ example: 'PBJT' }),
  name: i18nTextSchema,
  sequence: z.number().int().min(1).max(99).meta({ description: 'Urutan hitung; service (1) sebelum PBJT (2)' }),
};

export const taxRateViewSchema = z
  .object({
    id: z.uuid(),
    rate: z.string().meta({ description: 'Pecahan, 0.100000 = 10%' }),
    base: z.enum(TAX_BASES),
    rounding: z.enum(ROUNDINGS),
    scale: z.number().int(),
    effectiveFrom: date,
    effectiveTo: date.nullable(),
  })
  .meta({ id: 'TaxRate' });

export const taxTypeViewSchema = z
  .object({
    ...auditFieldsSchema,
    ...taxTypeShape,
    rates: z.array(taxRateViewSchema).meta({ description: 'Riwayat tarif, terbaru dulu' }),
  })
  .meta({ id: 'TaxType' });

export const createTaxRateBodySchema = z
  .object({
    ratePercent: z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,4})?$/, 'Persen, maksimal 4 desimal, misal "10" atau "11.5"')
      .refine((v) => Number(v) <= 100, 'Maksimal 100%')
      .meta({ example: '12' }),
    base: z.enum(TAX_BASES).meta({ description: 'NET = dari harga dasar; NET_PLUS_PREVIOUS = dari harga + pajak sebelumnya' }),
    rounding: z.enum(ROUNDINGS).default('HALF_UP'),
    scale: z.number().int().min(0).max(4).default(0).meta({ description: 'Desimal hasil; 0 = rupiah utuh' }),
    effectiveFrom: date.meta({ description: 'Mulai berlaku. Tidak boleh sebelum business date (tidak berlaku surut)' }),
  })
  .meta({ id: 'CreateTaxRateRequest' });

export const rateParamSchema = z.object({ id: z.uuid(), rateId: z.uuid() });

// ---------- Transaction code ----------
export const trxShape = {
  code: codeSchema.meta({ example: 'RM' }),
  name: i18nTextSchema,
  group: z.enum(TRX_GROUPS),
  departmentId: z.uuid().nullable(),
  priceIncludesTax: z.boolean().meta({ description: 'true = harga input sudah termasuk service & pajak (nett)' }),
  arTransfer: z.boolean().meta({ description: 'Hanya grup PAYMENT: memindahkan saldo folio ke city ledger (wajib pilih akun AR)' }),
  sortOrder: z.number().int().min(0).max(999),
};

export const createTrxBodySchema = z
  .object({
    ...trxShape,
    departmentId: trxShape.departmentId.optional(),
    priceIncludesTax: trxShape.priceIncludesTax.default(false),
    arTransfer: trxShape.arTransfer.default(false),
    sortOrder: trxShape.sortOrder.default(0),
  })
  .meta({ id: 'CreateTransactionCodeRequest' });

export const updateTrxBodySchema = z
  .object({
    version: versionSchema,
    isActive: isActiveSchema.optional(),
    code: trxShape.code.optional(),
    name: trxShape.name.optional(),
    group: trxShape.group.optional(),
    departmentId: trxShape.departmentId.optional(),
    priceIncludesTax: trxShape.priceIncludesTax.optional(),
    arTransfer: trxShape.arTransfer.optional(),
    sortOrder: trxShape.sortOrder.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdateTransactionCodeRequest' });

const accountRef = z.object({ id: z.uuid(), code: z.string(), name: i18n });

export const trxViewSchema = z
  .object({
    ...auditFieldsSchema,
    ...trxShape,
    isCash: z.boolean().meta({ description: 'Pembayaran tunai (dihitung di laci kasir)' }),
    taxes: z.array(z.object({ id: z.uuid(), code: z.string(), name: i18n, sequence: z.number().int() })),
    postingRules: z.array(
      z.object({
        component: z.string(),
        debitAccount: accountRef,
        creditAccount: accountRef,
        departmentId: z.uuid().nullable(),
      }),
    ),
    missingRules: z.array(z.string()).meta({ description: 'Komponen yang belum punya posting rule; kode belum bisa dipakai bila tidak kosong' }),
  })
  .meta({ id: 'TransactionCode' });

export const putTaxesBodySchema = z
  .object({ version: versionSchema, taxTypeIds: z.array(z.uuid()).max(10) })
  .meta({ id: 'PutTransactionCodeTaxesRequest' });

export const putRulesBodySchema = z
  .object({
    version: versionSchema,
    rules: z
      .array(
        z.object({
          component: z.string().trim().toUpperCase().min(1).max(20).meta({ description: 'BASE atau kode pajak (SERVICE, PBJT, PPN, ...)' }),
          debitAccountId: z.uuid(),
          creditAccountId: z.uuid(),
          departmentId: z.uuid().nullable().optional().meta({ description: 'Kosong = departemen transaction code' }),
        }),
      )
      .min(1)
      .max(10),
  })
  .meta({ id: 'PutPostingRulesRequest' });

export const previewBodySchema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^-?\d{1,16}(\.\d{1,2})?$/, 'Angka desimal, boleh negatif untuk koreksi')
      .meta({ example: '1000000' }),
    date: date.optional().meta({ description: 'Default business date; menentukan tarif pajak' }),
  })
  .meta({ id: 'PostingPreviewRequest' });

export const previewResultSchema = z
  .object({
    transactionCode: z.object({ id: z.uuid(), code: z.string(), name: i18n, group: z.string(), priceIncludesTax: z.boolean() }),
    breakdown: z.object({
      base: z.string(),
      taxes: z.array(z.object({ code: z.string(), taxable: z.string(), rate: z.string(), amount: z.string() })),
      total: z.string(),
    }),
    lines: z.array(
      z.object({
        accountId: z.uuid(),
        accountCode: z.string(),
        accountName: i18n,
        departmentId: z.uuid().nullable(),
        debit: moneySchema,
        credit: moneySchema,
        memo: z.string(),
      }),
    ),
  })
  .meta({ id: 'PostingPreview' });
