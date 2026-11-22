/** Skema request/respons front desk: check-in/out, folio, shift kasir. */
import { z } from 'zod';
import { moneySchema } from '../../core/money.js';
import { versionSchema } from '../master-data/common.schema.js';
import { createGuestSchema, ID_TYPES, RESERVATION_STATUSES, reservationLineSchema, RESERVATION_SOURCES, ymd } from '../reservations/reservations.schema.js';

const text = (max: number) => z.string().trim().max(max);

// ---------- Check-in / out ----------
export const guestIdUpdateSchema = z
  .object({
    idType: z.enum(ID_TYPES),
    idNumber: z.string().trim().min(3).max(40),
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
  })
  .meta({ id: 'GuestIdUpdate', description: 'Lengkapi identitas tamu saat check-in' });

export const checkInSchema = z
  .object({
    version: versionSchema,
    lineIds: z.array(z.uuid()).min(1).max(30).optional().meta({ description: 'Kamar yang di-check-in; kosong = semua kamar yang sudah di-assign' }),
    guestId: guestIdUpdateSchema.optional(),
  })
  .meta({ id: 'CheckInRequest' });

export const walkInSchema = z
  .object({
    guestId: z.uuid().optional(),
    guest: createGuestSchema.optional(),
    rooms: z.array(reservationLineSchema).min(1).max(10),
    notes: text(2000).nullable().optional(),
    specialRequests: text(1000).nullable().optional(),
  })
  .refine((v) => Boolean(v.guestId) !== Boolean(v.guest), { message: 'Isi salah satu: guestId atau guest', path: ['guestId'] })
  .refine((v) => v.rooms.every((r) => r.roomId), { message: 'Walk-in: setiap kamar wajib dipilih', path: ['rooms'] })
  .meta({ id: 'WalkInRequest' });

export const checkOutSchema = z.object({ version: versionSchema }).meta({ id: 'CheckOutRequest' });

export const moveRoomSchema = z
  .object({ version: versionSchema, roomId: z.uuid(), reason: z.string().trim().min(3).max(300) })
  .meta({ id: 'MoveRoomRequest' });

export const changeDepartureSchema = z
  .object({ version: versionSchema, departureDate: ymd })
  .meta({ id: 'ChangeDepartureRequest', description: 'Perpanjang atau persingkat masa menginap tamu in-house' });

export const STAY_VIEWS = ['in_house', 'arrivals', 'departures'] as const;
export const stayQuerySchema = z.object({ view: z.enum(STAY_VIEWS).default('in_house') });

export const FOLIO_TYPES = ['GUEST', 'MASTER', 'NON_GUEST'] as const;
const folioBrief = z.object({ id: z.uuid(), number: z.string(), name: z.string(), status: z.enum(['OPEN', 'CLOSED']), balance: z.string() });

export const staySchema = z
  .object({
    id: z.uuid(),
    lineNo: z.number().int(),
    status: z.enum(RESERVATION_STATUSES),
    reservation: z.object({ id: z.uuid(), number: z.string(), status: z.enum(RESERVATION_STATUSES), source: z.enum(RESERVATION_SOURCES), version: z.number().int() }),
    guest: z.object({ id: z.uuid(), fullName: z.string(), isVip: z.boolean(), idNumber: z.string().nullable() }),
    guestName: z.string().nullable(),
    roomType: z.object({ id: z.uuid(), code: z.string() }),
    room: z.object({ id: z.uuid(), number: z.string(), hkStatus: z.string() }).nullable(),
    arrivalDate: ymd,
    departureDate: ymd,
    adults: z.number().int(),
    children: z.number().int(),
    checkedInAt: z.iso.datetime().nullable(),
    checkedOutAt: z.iso.datetime().nullable(),
    balance: z.string(),
    folios: z.array(folioBrief),
  })
  .meta({ id: 'Stay' });

// ---------- Folio ----------
export const createFolioSchema = z
  .object({ reservationRoomId: z.uuid(), name: z.string().trim().min(1).max(120) })
  .meta({ id: 'CreateFolioRequest' });

export const folioQuerySchema = z.object({
  reservationId: z.uuid().optional(),
  reservationRoomId: z.uuid().optional(),
  groupId: z.uuid().optional(),
  status: z.enum(['OPEN', 'CLOSED']).optional(),
});

export const chargeSchema = z
  .object({
    transactionCodeId: z.uuid(),
    amount: moneySchema.meta({ description: 'Harga sesuai transaction code (sebelum pajak, atau nett bila kodenya harga nett)' }),
    description: text(200).optional(),
    reference: text(60).nullable().optional(),
  })
  .meta({ id: 'FolioChargeRequest' });

export const paymentSchema = z
  .object({
    transactionCodeId: z.uuid(),
    amount: moneySchema,
    reference: text(60).nullable().optional(),
    arAccountId: z.uuid().optional().meta({ description: 'Wajib untuk kode transfer city ledger (CL): akun AR tujuan' }),
    overrideCreditLimit: z
      .boolean()
      .default(false)
      .meta({ description: 'Lewati credit limit akun AR; butuh izin `city_ledger:approve` dan approval limit `ar.creditOverride`' }),
  })
  .meta({ id: 'FolioPaymentRequest' });

export const closeFolioSchema = z.object({ version: versionSchema }).meta({ id: 'CloseFolioRequest', description: 'Tutup master folio / folio non-tamu (saldo harus nol)' });

export const refundSchema = z
  .object({ transactionCodeId: z.uuid(), amount: moneySchema, reason: z.string().trim().min(3).max(300) })
  .meta({ id: 'FolioRefundRequest', description: 'Kembalikan kelebihan bayar / sisa deposit ke tamu' });

export const voidSchema = z.object({ reason: z.string().trim().min(3).max(300) }).meta({ id: 'VoidFolioLineRequest' });
export const transferSchema = z.object({ toFolioId: z.uuid() }).meta({ id: 'TransferFolioLineRequest' });

export const folioLineSchema = z.object({
  id: z.uuid(),
  businessDate: ymd,
  kind: z.enum(['CHARGE', 'PAYMENT', 'TRANSFER']),
  code: z.string(),
  description: z.string(),
  baseAmount: z.string(),
  taxAmount: z.string(),
  amount: z.string(),
  reference: z.string().nullable(),
  voidOfId: z.uuid().nullable(),
  voidedBy: z.uuid().nullable(),
  transferred: z.boolean(),
  nightDate: ymd.nullable(),
  arInvoice: z.object({ id: z.uuid(), number: z.string() }).nullable().meta({ description: 'Invoice city ledger dari transfer CL' }),
  createdAt: z.iso.datetime(),
  createdBy: z.string().nullable(),
});

export const folioViewSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    type: z.enum(FOLIO_TYPES),
    name: z.string(),
    status: z.enum(['OPEN', 'CLOSED']),
    invoiceNumber: z.string().nullable(),
    group: z.object({ id: z.uuid(), number: z.string(), name: z.string() }).nullable(),
    reservationId: z.uuid().nullable(),
    reservationRoomId: z.uuid().nullable(),
    room: z.string().nullable(),
    version: z.number().int(),
    closedAt: z.iso.datetime().nullable(),
    totals: z.object({ charges: z.string(), payments: z.string(), balance: z.string() }),
    lines: z.array(folioLineSchema),
  })
  .meta({ id: 'Folio' });

export const folioListSchema = z
  .array(folioBrief.extend({ type: z.enum(FOLIO_TYPES), reservationRoomId: z.uuid().nullable(), invoiceNumber: z.string().nullable() }))
  .meta({ id: 'FolioList' });

// ---------- Shift kasir ----------
export const openShiftSchema = z.object({ openingCash: moneySchema.default('0') }).meta({ id: 'OpenShiftRequest' });
export const closeShiftSchema = z.object({ countedCash: moneySchema, note: text(500).nullable().optional() }).meta({ id: 'CloseShiftRequest' });
export const shiftQuerySchema = z.object({ businessDate: ymd.optional(), mine: z.stringbool().default(false) });

export const shiftViewSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    user: z.object({ id: z.uuid(), fullName: z.string() }),
    businessDate: ymd,
    status: z.enum(['OPEN', 'CLOSED']),
    openingCash: z.string(),
    expectedCash: z.string(),
    countedCash: z.string().nullable(),
    difference: z.string().nullable(),
    note: z.string().nullable(),
    openedAt: z.iso.datetime(),
    closedAt: z.iso.datetime().nullable(),
    summary: z.array(z.object({ code: z.string(), isCash: z.boolean(), count: z.number().int(), amount: z.string() })),
  })
  .meta({ id: 'CashierShift' });

export const roomChargeResultSchema = z
  .object({ businessDate: ymd, posted: z.number().int(), total: z.string(), skipped: z.number().int() })
  .meta({ id: 'RoomChargeResult' });
