import { z } from 'zod';
import { DOC_TYPE_KEYS } from '../../core/numbering/doc-types.js';
import { numberFormatSchema, RESET_POLICIES } from '../../core/numbering/format.js';
import { SETTING_GROUPS } from '../../core/settings/catalog.js';

const i18n = z.object({ id: z.string(), en: z.string() });

export const settingKeyParamSchema = z.object({ key: z.string().min(1).max(100).meta({ example: 'finance.roundingUnit' }) });
export const settingListQuerySchema = z.object({ group: z.enum(SETTING_GROUPS).optional() });

export const settingViewSchema = z
  .object({
    key: z.string(),
    group: z.enum(SETTING_GROUPS),
    label: i18n,
    description: i18n.optional(),
    value: z.unknown(),
    default: z.unknown(),
    isDefault: z.boolean().meta({ description: 'true = hotel belum mengubah, memakai nilai default' }),
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Setting' });

export const putSettingBodySchema = z
  .object({ value: z.unknown().meta({ description: 'Nilai baru sesuai tipe setting. `null` = kembali ke default', example: 100 }) })
  .refine((v) => v.value !== undefined, { message: 'Field value wajib diisi', path: ['value'] })
  .meta({ id: 'PutSettingRequest' });

export const settingHistorySchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    oldValue: z.unknown(),
    newValue: z.unknown(),
    changedBy: z.uuid().nullable(),
    changedAt: z.iso.datetime(),
  })
  .meta({ id: 'SettingHistory' });

export const docTypeParamSchema = z.object({ docType: z.enum(DOC_TYPE_KEYS) });

export const numberingViewSchema = z
  .object({
    docType: z.enum(DOC_TYPE_KEYS),
    label: i18n,
    format: z.object({ pattern: z.string(), reset: z.enum(RESET_POLICIES) }),
    isDefault: z.boolean(),
    period: z.string().meta({ description: 'Periode counter berjalan menurut business date: ALL, YYYY, YYYYMM atau YYYYMMDD' }),
    nextNumber: z.number().int().meta({ description: 'Nomor urut yang akan dipakai berikutnya' }),
    nextPreview: z.string().meta({ example: 'INV/HDK01/2611/00001' }),
  })
  .meta({ id: 'Numbering' });

export const previewBodySchema = z
  .object({ pattern: z.string().trim().min(1).max(60), reset: z.enum(RESET_POLICIES), seq: z.number().int().min(1).default(1) })
  .meta({ id: 'NumberingPreviewRequest' });

export const previewResultSchema = z
  .object({
    valid: z.boolean(),
    error: z.string().optional(),
    example: z.string().optional().meta({ example: 'INV/HDK01/2611/00001' }),
    period: z.string().optional(),
  })
  .meta({ id: 'NumberingPreview' });

export const putNumberingBodySchema = numberFormatSchema;

export const putNextNumberBodySchema = z
  .object({
    nextNumber: z.number().int().min(1).max(2_000_000_000).meta({
      description: 'Lanjutkan dari nomor ini di periode berjalan, misal saat pindah dari sistem lama. Tidak boleh lebih kecil dari counter sekarang',
      example: 1250,
    }),
  })
  .meta({ id: 'PutNextNumberRequest' });

export const businessDateViewSchema = z
  .object({
    propertyId: z.uuid(),
    businessDate: z.iso.date().meta({ example: '2026-11-20' }),
    lastNightAuditAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'BusinessDate' });
