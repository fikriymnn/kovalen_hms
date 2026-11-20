import { z } from 'zod';

/** Teks dua bahasa. `id` wajib, `en` opsional (fallback ke id). */
export const i18nTextSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    en: z.string().trim().min(1).max(100).optional(),
  })
  .meta({ example: { id: 'Kamar Deluxe', en: 'Deluxe Room' } });

export const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'Huruf besar, angka, _ atau -; maksimal 20 karakter')
  .meta({ example: 'A' });

export const nameSchema = z.string().trim().min(1).max(100);
export const versionSchema = z.number().int().positive().meta({ description: 'Nilai `version` terakhir yang Anda baca' });
export const isActiveSchema = z.boolean().meta({ description: 'false = nonaktifkan (tidak ada hapus permanen)' });

export const auditFieldsSchema = {
  id: z.uuid(),
  propertyId: z.uuid(),
  isActive: z.boolean(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const emptyQuerySchema = z.object({});

/** Skema update = semua field create opsional + version + isActive, minimal satu field diubah. */
export function updateOf<T extends z.ZodRawShape>(shape: T, id: string) {
  return z
    .object({ version: versionSchema, isActive: isActiveSchema.optional(), ...partialShape(shape) })
    .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
    .meta({ id });
}

function partialShape<T extends z.ZodRawShape>(shape: T): { [K in keyof T]: z.ZodOptional<T[K]> } {
  return Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v as z.ZodType).optional()])) as never;
}
