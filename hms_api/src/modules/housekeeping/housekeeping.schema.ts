import { z } from 'zod';
import { i18nTextSchema, versionSchema } from '../master-data/common.schema.js';
import { HK_STATUSES } from '../master-data/resources.js';

const ymd = z.iso.date().meta({ example: '2026-12-24' });
const note = z.string().trim().max(500);
const i18n = z.object({ id: z.string(), en: z.string().optional() });

export const MANUAL_STATUSES = ['VACANT_CLEAN', 'VACANT_DIRTY', 'OCCUPIED_CLEAN', 'OCCUPIED_DIRTY', 'INSPECTED'] as const;
export const BLOCK_KINDS = ['OOO', 'OOS'] as const;
export const TASK_TYPES = ['DEPARTURE', 'STAYOVER', 'ARRIVAL', 'VACANT'] as const;
export const TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'DONE', 'INSPECTED', 'REJECTED'] as const;
export const OBSERVED = ['VACANT', 'OCCUPIED', 'SLEEP_OUT'] as const;
export const DISCREPANCY_KINDS = ['SKIP', 'SLEEP_OUT', 'OCCUPIED_NO_STAY'] as const;
export const MAX_BLOCK_NIGHTS = 366;

const userRef = z.object({ id: z.uuid(), fullName: z.string() });
const roomRef = z.object({ id: z.uuid(), number: z.string() });

// ---------- Papan kamar ----------
export const roomBlockSchema = z
  .object({
    id: z.uuid(),
    room: roomRef.extend({ roomTypeCode: z.string() }),
    kind: z.enum(BLOCK_KINDS),
    fromDate: ymd,
    toDate: ymd.meta({ description: 'Eksklusif: kamar kembali dijual mulai tanggal ini' }),
    reason: z.string(),
    status: z.enum(['ACTIVE', 'RELEASED']),
    createdAt: z.iso.datetime(),
    createdBy: userRef.nullable(),
    releasedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'RoomBlock' });

const guestRef = z.object({ lineId: z.uuid(), reservationId: z.uuid(), guestName: z.string(), isVip: z.boolean(), arrivalDate: ymd, departureDate: ymd });

export const boardSchema = z
  .object({
    businessDate: ymd,
    requireInspection: z.boolean(),
    rooms: z.array(
      z.object({
        id: z.uuid(),
        number: z.string(),
        version: z.number().int(),
        floor: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
        roomType: z.object({ id: z.uuid(), code: z.string() }),
        hkStatus: z.enum(HK_STATUSES),
        dnd: z.boolean(),
        makeUpRoom: z.boolean(),
        turndown: z.boolean(),
        fo: z.enum(['VACANT', 'OCCUPIED']).meta({ description: 'Status front office: ada tamu in-house atau tidak' }),
        stay: guestRef.nullable().meta({ description: 'Tamu in-house' }),
        dueOut: z.boolean().meta({ description: 'Tamu in-house seharusnya check-out hari ini' }),
        arrival: guestRef.nullable().meta({ description: 'Kedatangan hari ini yang sudah di-assign ke kamar ini' }),
        block: roomBlockSchema.omit({ room: true }).nullable().meta({ description: 'Blok OOO/OOS aktif yang mencakup business date' }),
        assignment: z.object({ id: z.uuid(), status: z.enum(TASK_STATUSES), task: z.enum(TASK_TYPES), attendant: userRef }).nullable(),
        openDiscrepancy: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'HousekeepingBoard' });

export const statusChangeSchema = z
  .object({ version: versionSchema, status: z.enum(MANUAL_STATUSES), note: note.nullable().optional() })
  .meta({ id: 'RoomStatusChangeRequest' });

export const flagsSchema = z
  .object({ dnd: z.boolean().optional(), makeUpRoom: z.boolean().optional(), turndown: z.boolean().optional() })
  .refine((v) => v.dnd !== undefined || v.makeUpRoom !== undefined || v.turndown !== undefined, { message: 'Minimal satu flag' })
  .meta({ id: 'RoomFlagsRequest' });

export const roomStateSchema = z
  .object({ id: z.uuid(), number: z.string(), hkStatus: z.enum(HK_STATUSES), version: z.number().int(), dnd: z.boolean(), makeUpRoom: z.boolean(), turndown: z.boolean() })
  .meta({ id: 'RoomState' });

export const historyQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
export const statusLogSchema = z
  .object({
    id: z.uuid(),
    fromStatus: z.enum(HK_STATUSES),
    toStatus: z.enum(HK_STATUSES),
    source: z.enum(['HK', 'FO', 'NIGHT_AUDIT', 'SYSTEM']),
    note: z.string().nullable(),
    user: userRef.nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'RoomStatusLog' });

// ---------- Blok OOO / OOS ----------
export const createBlockSchema = z
  .object({
    roomId: z.uuid(),
    kind: z.enum(BLOCK_KINDS),
    fromDate: ymd,
    toDate: ymd.meta({ description: 'Eksklusif' }),
    reason: z.string().trim().min(3).max(300),
  })
  .meta({ id: 'CreateRoomBlockRequest' });

export const blockQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'RELEASED']).optional(),
  roomId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

// ---------- Penugasan ----------
export const assignmentQuerySchema = z.object({ date: ymd.optional().meta({ description: 'Default: business date' }), attendantId: z.uuid().optional() });

export const assignmentSchema = z
  .object({
    id: z.uuid(),
    businessDate: ymd,
    room: z.object({ id: z.uuid(), number: z.string(), floorCode: z.string().nullable(), roomTypeCode: z.string(), hkStatus: z.enum(HK_STATUSES), dnd: z.boolean() }),
    attendant: userRef,
    task: z.enum(TASK_TYPES),
    credits: z.string(),
    priority: z.number().int().meta({ description: '0 = paling dulu' }),
    status: z.enum(TASK_STATUSES),
    guestName: z.string().nullable(),
    isVip: z.boolean(),
    checklist: z.array(z.object({ id: z.string(), label: i18n, done: z.boolean() })).nullable(),
    note: z.string().nullable(),
    rejectNote: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    inspectedAt: z.iso.datetime().nullable(),
    version: z.number().int(),
  })
  .meta({ id: 'HkAssignment' });

export const assignmentListSchema = z
  .object({
    businessDate: ymd,
    attendants: z.array(userRef.extend({ rooms: z.number().int(), credits: z.string(), done: z.number().int() })),
    items: z.array(assignmentSchema),
  })
  .meta({ id: 'HkAssignmentList' });

export const generateSchema = z
  .object({
    attendantIds: z.array(z.uuid()).min(1).max(50),
    roomIds: z.array(z.uuid()).max(500).optional().meta({ description: 'Kosong = semua kamar kotor yang belum punya tugas hari ini' }),
  })
  .meta({ id: 'GenerateHkAssignmentsRequest' });

export const updateAssignmentSchema = z
  .object({ version: versionSchema, attendantId: z.uuid().optional(), priority: z.number().int().min(0).max(9).optional(), note: note.nullable().optional() })
  .meta({ id: 'UpdateHkAssignmentRequest' });

export const startSchema = z.object({ version: versionSchema }).meta({ id: 'StartHkAssignmentRequest' });
export const finishSchema = z
  .object({ version: versionSchema, done: z.array(z.string()).max(60).default([]).meta({ description: 'Id item checklist yang dikerjakan' }), note: note.nullable().optional() })
  .meta({ id: 'FinishHkAssignmentRequest' });
export const inspectSchema = z
  .object({ version: versionSchema, pass: z.boolean(), note: note.nullable().optional() })
  .refine((v) => v.pass || Boolean(v.note?.trim()), { message: 'Catatan wajib bila ditolak', path: ['note'] })
  .meta({ id: 'InspectHkAssignmentRequest' });

export const attendantSchema = userRef.meta({ id: 'HkAttendant' });

// ---------- Checklist & kredit ----------
const checklistItemSchema = z.object({ id: z.uuid(), label: i18n, sortOrder: z.number().int() });
export const checklistsSchema = z
  .object({
    general: z.array(checklistItemSchema),
    roomTypes: z.array(
      z.object({ roomType: z.object({ id: z.uuid(), code: z.string(), name: i18n, cleaningCredits: z.number().int() }), items: z.array(checklistItemSchema).meta({ description: 'Kosong = memakai checklist umum' }) }),
    ),
  })
  .meta({ id: 'HkChecklists' });

export const putChecklistSchema = z
  .object({ roomTypeId: z.uuid().nullable().meta({ description: 'null = checklist umum' }), items: z.array(z.object({ label: i18nTextSchema })).max(40) })
  .meta({ id: 'PutHkChecklistRequest' });

export const putCreditsSchema = z
  .object({ items: z.array(z.object({ roomTypeId: z.uuid(), cleaningCredits: z.number().int().min(0).max(20) })).min(1).max(100) })
  .meta({ id: 'PutHkCreditsRequest' });

// ---------- Discrepancy ----------
export const discrepancyQuerySchema = z.object({ status: z.enum(['OPEN', 'RESOLVED']).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) });
export const createDiscrepancySchema = z
  .object({ roomId: z.uuid(), observed: z.enum(OBSERVED).meta({ description: 'SLEEP_OUT = kamar in-house tetapi kasur tidak dipakai' }), note: note.nullable().optional() })
  .meta({ id: 'CreateHkDiscrepancyRequest' });
export const resolveDiscrepancySchema = z.object({ resolution: z.string().trim().min(3).max(500) }).meta({ id: 'ResolveHkDiscrepancyRequest' });
export const discrepancySchema = z
  .object({
    id: z.uuid(),
    businessDate: ymd,
    room: roomRef,
    observed: z.enum(OBSERVED),
    foOccupied: z.boolean(),
    kind: z.enum(DISCREPANCY_KINDS),
    note: z.string().nullable(),
    status: z.enum(['OPEN', 'RESOLVED']),
    resolution: z.string().nullable(),
    reservationId: z.uuid().nullable().meta({ description: 'Reservasi in-house kamar itu saat dilaporkan' }),
    createdAt: z.iso.datetime(),
    createdBy: userRef.nullable(),
    resolvedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'HkDiscrepancy' });
