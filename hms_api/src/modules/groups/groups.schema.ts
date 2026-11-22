/** Skema request/respons grup: header, block kamar, rooming list, batal. */
import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { versionSchema } from '../master-data/common.schema.js';
import { RESERVATION_STATUSES } from '../reservations/reservations.schema.js';

const ymd = z.iso.date().meta({ example: '2026-12-24' });
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{6,20}$/, 'Nomor telepon tidak valid'));

export const GROUP_STATUSES = ['TENTATIVE', 'DEFINITE', 'CANCELLED'] as const;
export const GROUP_BILLINGS = ['GUEST_PAYS', 'ROOM_TO_MASTER', 'ALL_TO_MASTER'] as const;
export const MAX_GROUP_NIGHTS = 60;
export const MAX_ROOMING_ROWS = 200;

export const blockInputSchema = z
  .object({
    roomTypeId: z.uuid(),
    date: ymd.meta({ description: 'Malam menginap' }),
    rooms: z.number().int().min(0).max(1000),
    rate: moneySchema.nullable().optional().meta({ description: 'Harga grup per malam (sebelum pajak sesuai rate plan); kosong = harga rate plan' }),
  })
  .meta({ id: 'GroupBlockInput' });

const headerShape = {
  name: z.string().trim().min(1).max(120).meta({ example: 'Rombongan Seminar Telnus' }),
  companyId: z.uuid().nullable().optional(),
  arAccountId: z.uuid().nullable().optional().meta({ description: 'Akun city ledger tagihan grup (harus milik perusahaan grup)' }),
  contactName: optionalText(120),
  contactPhone: phoneSchema.nullable().optional(),
  contactEmail: z.email().trim().toLowerCase().nullable().optional(),
  arrivalDate: ymd,
  departureDate: ymd,
  cutOffDate: ymd.meta({ description: 'Sisa block yang belum di-pick-up dilepas setelah tanggal ini; maksimal tanggal kedatangan' }),
  ratePlanId: z.uuid().meta({ description: 'Rate plan reservasi grup (pajak, kebijakan batal & deposit)' }),
  notes: optionalText(2000),
};
const billingSchema = z.enum(GROUP_BILLINGS).meta({ description: 'ROOM/ALL_TO_MASTER: saat check-in tagihan peserta di-route otomatis ke master folio' });

export const createGroupSchema = z
  .object({
    ...headerShape,
    status: z.enum(['TENTATIVE', 'DEFINITE']).default('TENTATIVE'),
    billing: billingSchema.default('GUEST_PAYS'),
    blocks: z.array(blockInputSchema).max(2000).default([]),
  })
  .meta({ id: 'CreateGroupRequest' });

export const updateGroupSchema = z
  .object({
    version: versionSchema,
    status: z.enum(['TENTATIVE', 'DEFINITE']).optional(),
    billing: billingSchema.optional(),
    name: headerShape.name.optional(),
    companyId: headerShape.companyId,
    arAccountId: headerShape.arAccountId,
    contactName: headerShape.contactName,
    contactPhone: headerShape.contactPhone,
    contactEmail: headerShape.contactEmail,
    arrivalDate: ymd.optional(),
    departureDate: ymd.optional(),
    cutOffDate: ymd.optional(),
    ratePlanId: z.uuid().optional(),
    notes: headerShape.notes,
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdateGroupRequest' });

export const putBlocksSchema = z
  .object({ version: versionSchema, blocks: z.array(blockInputSchema).max(2000).meta({ description: 'Ganti seluruh block grup' }) })
  .meta({ id: 'PutGroupBlocksRequest' });

export const roomingRowSchema = z
  .object({
    guestName: z.string().trim().min(1).max(120),
    phone: phoneSchema.nullable().optional(),
    email: z.email().trim().toLowerCase().nullable().optional(),
    roomTypeCode: z.string().trim().toUpperCase().min(1).max(20).meta({ description: 'Kode tipe kamar, misal STD' }),
    arrivalDate: ymd.optional().meta({ description: 'Kosong = tanggal kedatangan grup' }),
    departureDate: ymd.optional().meta({ description: 'Kosong = tanggal keberangkatan grup' }),
    adults: z.number().int().min(1).max(20).default(1),
    children: z.number().int().min(0).max(20).default(0),
    notes: optionalText(500),
  })
  .meta({ id: 'RoomingListRow' });

export const roomingListSchema = z
  .object({ rows: z.array(roomingRowSchema).min(1).max(MAX_ROOMING_ROWS) })
  .meta({ id: 'RoomingListRequest', description: 'Satu baris = satu reservasi satu kamar. Profil tamu dicocokkan lewat telepon/email, bila tidak ada dibuat baru.' });

export const roomingListResultSchema = z
  .object({ created: z.number().int(), reservations: z.array(z.object({ id: z.uuid(), number: z.string(), guestName: z.string() })) })
  .meta({ id: 'RoomingListResult' });

export const cancelGroupSchema = z
  .object({
    version: versionSchema,
    reason: z.string().trim().min(3).max(500),
    waivePenalty: z.boolean().default(false).meta({ description: 'Hapus denda batal reservasi grup; butuh izin `group:approve`' }),
  })
  .meta({ id: 'CancelGroupRequest' });

export const groupQuerySchema = z.object({
  status: z.enum(GROUP_STATUSES).optional(),
  from: ymd.optional().meta({ description: 'Grup yang menginap pada/ setelah tanggal ini' }),
  to: ymd.optional(),
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Nomor atau nama grup' }),
  companyId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const companyRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable();

export const groupSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    name: z.string(),
    status: z.enum(GROUP_STATUSES),
    billing: z.enum(GROUP_BILLINGS),
    company: companyRef,
    arrivalDate: ymd,
    departureDate: ymd,
    cutOffDate: ymd,
    ratePlan: z.object({ id: z.uuid(), code: z.string() }),
    blockedRoomNights: z.number().int(),
    pickedUpRoomNights: z.number().int(),
    version: z.number().int(),
  })
  .meta({ id: 'GroupSummary' });

export const groupListSchema = z
  .object({ items: z.array(groupSummarySchema), total: z.number().int(), limit: z.number().int(), offset: z.number().int() })
  .meta({ id: 'GroupList' });

export const groupViewSchema = groupSummarySchema
  .extend({
    arAccount: z.object({ id: z.uuid(), code: z.string() }).nullable(),
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    contactEmail: z.string().nullable(),
    notes: z.string().nullable(),
    released: z.boolean().meta({ description: 'true = business date sudah melewati cut-off; sisa block tidak lagi ditahan' }),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    blocks: z.array(
      z.object({ roomTypeId: z.uuid(), roomTypeCode: z.string(), date: ymd, rooms: z.number().int(), rate: z.string().nullable(), pickup: z.number().int() }),
    ),
    masterFolio: z.object({ id: z.uuid(), number: z.string(), status: z.enum(['OPEN', 'CLOSED']), balance: z.string() }).nullable(),
    reservations: z.partialRecord(z.enum(RESERVATION_STATUSES), z.number().int()).meta({ description: 'Jumlah reservasi grup per status' }),
  })
  .meta({ id: 'Group' });
