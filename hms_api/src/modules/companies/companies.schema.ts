/** Skema request/respons profil perusahaan dan travel agent. */
import { z } from 'zod';
import { codeSchema, updateOf } from '../master-data/common.schema.js';

export const COMPANY_TYPES = ['CORPORATE', 'TRAVEL_AGENT', 'GOVERNMENT', 'OTHER'] as const;

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{6,20}$/, 'Nomor telepon tidak valid'));

const companyShape = {
  code: codeSchema.meta({ example: 'TLKM' }),
  name: z.string().trim().min(1).max(150).meta({ example: 'PT Telekomunikasi Nusantara' }),
  type: z.enum(COMPANY_TYPES).default('CORPORATE'),
  legalName: optionalText(200),
  npwp: z
    .string()
    .trim()
    .regex(/^[0-9.-]{15,22}$/, 'NPWP 15/16 digit, boleh dengan titik dan strip')
    .nullable()
    .optional(),
  address: optionalText(300),
  city: optionalText(100),
  email: z.email().trim().toLowerCase().nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  contactName: optionalText(120),
  notes: optionalText(1000),
};

export const createCompanySchema = z.object(companyShape).meta({ id: 'CreateCompanyRequest' });
export const updateCompanySchema = updateOf({ ...companyShape, type: z.enum(COMPANY_TYPES) }, 'UpdateCompanyRequest');

export const companyQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Cari kode, nama atau kota' }),
  type: z.enum(COMPANY_TYPES).optional(),
  includeInactive: z.stringbool().default(false),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const ymd = z.iso.date().meta({ example: '2027-01-01' });

export const putContractsSchema = z
  .object({
    version: z.number().int().positive().meta({ description: '`version` perusahaan' }),
    ratePlans: z
      .array(z.object({ ratePlanId: z.uuid(), validFrom: ymd.nullable().optional(), validTo: ymd.nullable().optional() }))
      .max(50)
      .meta({ description: 'Ganti semua rate kontrak perusahaan di hotel aktif' }),
  })
  .meta({ id: 'PutCompanyRatePlansRequest' });

export const contractViewSchema = z
  .object({
    ratePlanId: z.uuid(),
    code: z.string(),
    name: z.object({ id: z.string(), en: z.string().optional() }),
    restricted: z.boolean(),
    validFrom: ymd.nullable(),
    validTo: ymd.nullable(),
  })
  .meta({ id: 'CompanyRatePlan' });

export const companyViewSchema = z
  .object({
    id: z.uuid(),
    organizationId: z.uuid(),
    code: z.string(),
    name: z.string(),
    type: z.enum(COMPANY_TYPES),
    legalName: z.string().nullable(),
    npwp: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    contactName: z.string().nullable(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
    version: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    arAccount: z
      .object({ id: z.uuid(), code: z.string(), creditLimit: z.string().nullable(), termDays: z.number().int(), creditHold: z.boolean(), isActive: z.boolean() })
      .nullable()
      .meta({ description: 'Akun city ledger perusahaan di hotel aktif' }),
  })
  .meta({ id: 'Company' });
