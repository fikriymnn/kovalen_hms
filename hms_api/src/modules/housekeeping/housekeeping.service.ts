/**
 * Housekeeping: papan kamar, perubahan status + riwayat, flag harian, blok OOO/OOS bertanggal,
 * penugasan room attendant (otomatis per lantai & kredit), checklist + inspeksi, discrepancy FO vs HK.
 *
 * Aturan utama:
 *  - OOO keluar dari inventori jual; OOS tetap dijual tetapi tidak bisa di-assign / check-in
 *  - OOO/OOS hanya lewat blok; blok yang mencakup business date mengubah status kamar
 *  - Kamar in-house hanya OC/OD; kamar kosong hanya VC/VD/INS; INS butuh housekeeping:approve
 *  - Riwayat status dicatat trigger database (sumber dikirim lewat setHkSource)
 */
import { recordAudit } from '../../core/audit/audit.service.js';
import type { ActorInfo } from '../../core/crud/crud.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, fmt } from '../../core/money.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { bookedByNight, groupHolds, heldByNight, isDoubleBooking, lockRoomTypes, nightsBetween, roomCapacity, stayNights } from '../reservations/pricing.js';
import { OPEN_STATUSES } from '../reservations/reservations.schema.js';
import {
  MAX_BLOCK_NIGHTS,
  type blockQuerySchema,
  type createBlockSchema,
  type createDiscrepancySchema,
  type finishSchema,
  type generateSchema,
  type inspectSchema,
  type putChecklistSchema,
  type putCreditsSchema,
  type statusChangeSchema,
  type updateAssignmentSchema,
} from './housekeeping.schema.js';
import { oooByNight, setHkSource } from './room-state.js';
import type { z } from 'zod';

type Tx = Prisma.TransactionClient;
type DbLike = Db | Tx;
type HkStatus = 'VACANT_CLEAN' | 'VACANT_DIRTY' | 'OCCUPIED_CLEAN' | 'OCCUPIED_DIRTY' | 'INSPECTED' | 'OUT_OF_ORDER' | 'OUT_OF_SERVICE';
type Label = { id: string; en?: string };

const VACANT_OK = new Set(['VACANT_CLEAN', 'VACANT_DIRTY', 'INSPECTED']);
const OCCUPIED_OK = new Set(['OCCUPIED_CLEAN', 'OCCUPIED_DIRTY']);
const BLOCKED = new Set(['OUT_OF_ORDER', 'OUT_OF_SERVICE']);
const DIRTY = ['VACANT_DIRTY', 'OCCUPIED_DIRTY'] as const;
const PRIORITY = { ARRIVAL: 1, DEPARTURE: 2, STAYOVER: 3, VACANT: 4 } as const;

const audit = (tx: Tx, actor: ActorInfo, action: string, entity: string, entityId: string, after: object, before?: object) =>
  recordAudit(tx, {
    category: 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity,
    entityId,
    after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
    ...(before ? { before: JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

const can = (actor: ActorInfo, action: string) => actor.property.permissions.has(`housekeeping:${action}`);

/** Ubah status satu kamar (version dicek); riwayat diisi trigger. */
async function writeStatus(tx: Tx, roomId: string, version: number | null, status: HkStatus, userId: string, source: 'HK' | 'NIGHT_AUDIT' | 'SYSTEM', note?: string | null) {
  await setHkSource(tx, source, note);
  const r = await tx.room.updateMany({ where: { id: roomId, ...(version === null ? {} : { version }) }, data: { hkStatus: status, version: { increment: 1 }, updatedBy: userId } });
  if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
}

/** Rollover harian dari night audit (di transaksi penutupan, business date sudah maju ke `date`). */
export async function rollHousekeeping(tx: Tx, propertyId: string, date: string, userId: string) {
  const d = toDbDate(date);
  await tx.room.updateMany({ where: { propertyId, OR: [{ dnd: true }, { makeUpRoom: true }, { turndown: true }] }, data: { dnd: false, makeUpRoom: false, turndown: false } });
  await setHkSource(tx, 'NIGHT_AUDIT', 'Night audit');
  // blok yang sudah berakhir: dilepas, kamar kembali kosong kotor bila tidak ada blok lain hari ini
  const ended = await tx.roomBlock.findMany({ where: { propertyId, status: 'ACTIVE', toDate: { lte: d } }, select: { id: true, roomId: true } });
  if (ended.length) await tx.roomBlock.updateMany({ where: { id: { in: ended.map((b) => b.id) } }, data: { status: 'RELEASED', releasedAt: new Date() } });
  let released = 0;
  for (const b of ended) {
    const still = await tx.roomBlock.findFirst({ where: { roomId: b.roomId, status: 'ACTIVE', fromDate: { lte: d }, toDate: { gt: d } }, select: { id: true } });
    if (still) continue;
    const r = await tx.room.updateMany({ where: { id: b.roomId, hkStatus: { in: ['OUT_OF_ORDER', 'OUT_OF_SERVICE'] } }, data: { hkStatus: 'VACANT_DIRTY', version: { increment: 1 }, updatedBy: userId } });
    released += r.count;
  }
  // blok yang mulai berlaku hari ini
  const starting = await tx.roomBlock.findMany({ where: { propertyId, status: 'ACTIVE', fromDate: { lte: d }, toDate: { gt: d } }, select: { roomId: true, kind: true } });
  let started = 0;
  for (const b of starting) {
    const status = b.kind === 'OOO' ? 'OUT_OF_ORDER' : 'OUT_OF_SERVICE';
    const r = await tx.room.updateMany({ where: { id: b.roomId, hkStatus: { not: status } }, data: { hkStatus: status, version: { increment: 1 }, updatedBy: userId } });
    started += r.count;
  }
  return { released, started };
}

export class HousekeepingService {
  constructor(private readonly db: Db) {}

  private bd(propertyId: string) {
    return getBusinessDate(this.db, propertyId).then((b) => b.businessDate);
  }

  private async room(propertyId: string, id: string) {
    const r = await this.db.room.findFirst({ where: { id, propertyId, isActive: true } });
    if (!r) throw new AppError(404, 'NOT_FOUND');
    return r;
  }

  /** Baris kamar in-house di kamar ini (bila ada). */
  private inHouse(db: DbLike, roomId: string) {
    return db.reservationRoom.findFirst({
      where: { roomId, status: 'CHECKED_IN' },
      select: { id: true, reservationId: true, departureDate: true, guestName: true, reservation: { select: { guest: { select: { fullName: true, isVip: true } } } } },
    });
  }

  private userNames(ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    return list.length ? this.db.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } }).then((u) => new Map(u.map((x) => [x.id, x]))) : Promise.resolve(new Map<string, { id: string; fullName: string }>());
  }

  // ---------- Papan kamar ----------
  async board(propertyId: string) {
    const bd = await this.bd(propertyId);
    const d = toDbDate(bd);
    const rooms = await this.db.room.findMany({
      where: { propertyId, isActive: true },
      include: { floor: { select: { id: true, code: true, name: true, sortOrder: true } }, roomType: { select: { id: true, code: true } } },
    });
    const lines = await this.db.reservationRoom.findMany({
      where: { propertyId, roomId: { not: null }, OR: [{ status: 'CHECKED_IN' }, { status: { in: [...OPEN_STATUSES] }, arrivalDate: { lte: d }, departureDate: { gt: d } }] },
      select: { id: true, roomId: true, status: true, reservationId: true, arrivalDate: true, departureDate: true, guestName: true, reservation: { select: { guest: { select: { fullName: true, isVip: true } } } } },
    });
    const blocks = await this.db.roomBlock.findMany({ where: { propertyId, status: 'ACTIVE', fromDate: { lte: d }, toDate: { gt: d } } });
    const tasks = await this.db.hkAssignment.findMany({ where: { propertyId, businessDate: d }, include: { attendant: { select: { id: true, fullName: true } } } });
    const open = await this.db.hkDiscrepancy.findMany({ where: { propertyId, status: 'OPEN' }, select: { roomId: true } });
    const users = await this.userNames(blocks.map((b) => b.createdBy));
    const openSet = new Set(open.map((o) => o.roomId));
    const ref = (l: (typeof lines)[number]) => ({
      lineId: l.id,
      reservationId: l.reservationId,
      guestName: l.guestName ?? l.reservation.guest.fullName,
      isVip: l.reservation.guest.isVip,
      arrivalDate: fromDbDate(l.arrivalDate),
      departureDate: fromDbDate(l.departureDate),
    });
    const sorted = rooms.sort(
      (a, b) => (a.floor?.sortOrder ?? 9999) - (b.floor?.sortOrder ?? 9999) || (a.floor?.code ?? '').localeCompare(b.floor?.code ?? '') || a.number.localeCompare(b.number, 'en', { numeric: true }),
    );
    return {
      businessDate: bd,
      requireInspection: await getSetting(this.db, propertyId, SETTINGS.requireInspection),
      rooms: sorted.map((r) => {
        const stay = lines.find((l) => l.roomId === r.id && l.status === 'CHECKED_IN');
        const arrival = lines.find((l) => l.roomId === r.id && l.status !== 'CHECKED_IN');
        const block = blocks.find((b) => b.roomId === r.id);
        const task = tasks.find((t) => t.roomId === r.id);
        return {
          id: r.id,
          number: r.number,
          version: r.version,
          floor: r.floor ? { id: r.floor.id, code: r.floor.code, name: r.floor.name } : null,
          roomType: r.roomType,
          hkStatus: r.hkStatus,
          dnd: r.dnd,
          makeUpRoom: r.makeUpRoom,
          turndown: r.turndown,
          fo: stay ? ('OCCUPIED' as const) : ('VACANT' as const),
          stay: stay ? ref(stay) : null,
          dueOut: Boolean(stay && fromDbDate(stay.departureDate) <= bd),
          arrival: arrival ? ref(arrival) : null,
          block: block ? this.presentBlock(block, users) : null,
          assignment: task ? { id: task.id, status: task.status, task: task.task, attendant: task.attendant } : null,
          openDiscrepancy: openSet.has(r.id),
        };
      }),
    };
  }

  private presentBlock(b: { id: string; kind: 'OOO' | 'OOS'; fromDate: Date; toDate: Date; reason: string; status: 'ACTIVE' | 'RELEASED'; createdAt: Date; createdBy: string; releasedAt: Date | null }, users: Map<string, { id: string; fullName: string }>) {
    return {
      id: b.id,
      kind: b.kind,
      fromDate: fromDbDate(b.fromDate),
      toDate: fromDbDate(b.toDate),
      reason: b.reason,
      status: b.status,
      createdAt: b.createdAt,
      createdBy: users.get(b.createdBy) ?? null,
      releasedAt: b.releasedAt,
    };
  }

  private state(r: { id: string; number: string; hkStatus: HkStatus; version: number; dnd: boolean; makeUpRoom: boolean; turndown: boolean }) {
    return { id: r.id, number: r.number, hkStatus: r.hkStatus, version: r.version, dnd: r.dnd, makeUpRoom: r.makeUpRoom, turndown: r.turndown };
  }

  // ---------- Status & flag ----------
  /** Pastikan status cocok dengan keadaan FO kamar. */
  private async assertTransition(room: { id: string; number: string; hkStatus: string }, to: string, actor: ActorInfo) {
    if (BLOCKED.has(room.hkStatus)) throw new AppError(409, 'ROOM_BLOCKED_STATUS', undefined, undefined, { room: room.number, status: room.hkStatus });
    const occupied = Boolean(await this.inHouse(this.db, room.id));
    if (occupied ? !OCCUPIED_OK.has(to) : !VACANT_OK.has(to)) {
      throw new AppError(409, 'HK_STATUS_INVALID', undefined, { occupied }, { room: room.number, status: to });
    }
    if (to === 'INSPECTED' && !can(actor, 'approve')) throw new AppError(403, 'HK_INSPECT_FORBIDDEN');
  }

  async changeStatus(actor: ActorInfo, roomId: string, body: z.infer<typeof statusChangeSchema>) {
    const { propertyId } = actor.property;
    const room = await this.room(propertyId, roomId);
    await this.assertTransition(room, body.status, actor);
    await this.db.$transaction(async (tx) => {
      await writeStatus(tx, roomId, body.version, body.status, actor.userId, 'HK', body.note);
    });
    return this.state(await this.room(propertyId, roomId));
  }

  async setFlags(actor: ActorInfo, roomId: string, body: { dnd?: boolean | undefined; makeUpRoom?: boolean | undefined; turndown?: boolean | undefined }) {
    const { propertyId } = actor.property;
    await this.room(propertyId, roomId);
    const data: Prisma.RoomUpdateInput = { ...body, updatedBy: actor.userId };
    // DND dan make-up room saling meniadakan
    if (body.dnd) data.makeUpRoom = false;
    if (body.makeUpRoom) data.dnd = false;
    // flag tidak menaikkan version: status kamar yang sedang dibuka orang lain tetap bisa disimpan
    await this.db.room.update({ where: { id: roomId }, data });
    return this.state(await this.room(propertyId, roomId));
  }

  async history(propertyId: string, roomId: string, limit: number) {
    await this.room(propertyId, roomId);
    const logs = await this.db.roomStatusLog.findMany({ where: { roomId }, orderBy: { createdAt: 'desc' }, take: limit });
    const users = await this.userNames(logs.map((l) => l.userId));
    return logs.map((l) => ({ id: l.id, fromStatus: l.fromStatus, toStatus: l.toStatus, source: l.source, note: l.note, user: l.userId ? (users.get(l.userId) ?? null) : null, createdAt: l.createdAt }));
  }

  // ---------- Blok OOO / OOS ----------
  async listBlocks(propertyId: string, q: z.infer<typeof blockQuerySchema>) {
    const rows = await this.db.roomBlock.findMany({
      where: { propertyId, ...(q.status ? { status: q.status } : {}), ...(q.roomId ? { roomId: q.roomId } : {}) },
      include: { room: { select: { id: true, number: true, roomType: { select: { code: true } } } } },
      orderBy: [{ status: 'asc' }, { fromDate: 'desc' }],
      take: q.limit,
    });
    const users = await this.userNames(rows.map((r) => r.createdBy));
    return rows.map((r) => ({ ...this.presentBlock(r, users), room: { id: r.room.id, number: r.room.number, roomTypeCode: r.room.roomType.code } }));
  }

  private async blockView(propertyId: string, id: string) {
    const [b] = (await this.listBlocks(propertyId, { limit: 200 })).filter((x) => x.id === id);
    if (!b) throw new AppError(404, 'NOT_FOUND');
    return b;
  }

  async createBlock(actor: ActorInfo, body: z.infer<typeof createBlockSchema>) {
    const { propertyId } = actor.property;
    const bd = await this.bd(propertyId);
    if (body.fromDate < bd || body.toDate <= body.fromDate || nightsBetween(body.fromDate, body.toDate) > MAX_BLOCK_NIGHTS) {
      throw new AppError(400, 'ROOM_BLOCK_DATES', undefined, undefined, { businessDate: bd, max: MAX_BLOCK_NIGHTS });
    }
    const room = await this.db.room.findFirst({ where: { id: body.roomId, propertyId, isActive: true }, include: { roomType: { select: { code: true } } } });
    if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomId' });
    const from = toDbDate(body.fromDate);
    const to = toDbDate(body.toDate);
    const overlap = await this.db.roomBlock.findFirst({ where: { roomId: room.id, status: 'ACTIVE', fromDate: { lt: to }, toDate: { gt: from } } });
    if (overlap) throw new AppError(409, 'ROOM_BLOCK_OVERLAP', undefined, { roomBlockId: overlap.id }, { room: room.number, from: fromDbDate(overlap.fromDate), to: fromDbDate(overlap.toDate) });
    const lines = await this.db.reservationRoom.findMany({
      where: { roomId: room.id, status: { in: ['CHECKED_IN', ...OPEN_STATUSES] }, arrivalDate: { lt: to }, departureDate: { gt: from } },
      select: { status: true, reservation: { select: { id: true, number: true } } },
    });
    if (lines.some((l) => l.status === 'CHECKED_IN')) throw new AppError(409, 'ROOM_BLOCK_IN_HOUSE', undefined, undefined, { room: room.number });
    if (lines.length) {
      throw new AppError(409, 'ROOM_BLOCK_ASSIGNED', undefined, { reservations: lines.map((l) => l.reservation) }, { room: room.number, reservations: lines.map((l) => l.reservation.number).join(', ') });
    }

    const id = newId();
    try {
      await this.db.$transaction(async (tx) => {
        if (body.kind === 'OOO') await this.assertOooFits(tx, actor, room.roomTypeId, room.roomType.code, body.fromDate, body.toDate, bd);
        await tx.roomBlock.create({ data: { id, propertyId, roomId: room.id, kind: body.kind, fromDate: from, toDate: to, reason: body.reason, createdBy: actor.userId } });
        if (body.fromDate === bd) await writeStatus(tx, room.id, null, body.kind === 'OOO' ? 'OUT_OF_ORDER' : 'OUT_OF_SERVICE', actor.userId, 'HK', body.reason);
        await audit(tx, actor, 'room_block.create', 'room', room.id, { block: id, kind: body.kind, from: body.fromDate, to: body.toDate, reason: body.reason });
      });
    } catch (e) {
      if (isDoubleBooking(e) || String((e as Error).message).includes('room_blocks_no_overlap')) throw new AppError(409, 'ROOM_BLOCK_OVERLAP', undefined, undefined, { room: room.number, from: body.fromDate, to: body.toDate });
      throw e;
    }
    return { block: await this.blockView(propertyId, id), roomId: room.id };
  }

  /** OOO mengurangi inventori: tolak bila malam itu jadi melebihi kapasitas + overbooking (kecuali housekeeping:approve). */
  private async assertOooFits(tx: Tx, actor: ActorInfo, roomTypeId: string, code: string, from: string, to: string, bd: string) {
    const { propertyId } = actor.property;
    await lockRoomTypes(tx, propertyId, [roomTypeId]);
    if (can(actor, 'approve')) return;
    const limit = await getSetting(tx, propertyId, SETTINGS.overbookingLimit);
    const capacity = (await roomCapacity(tx, propertyId, [roomTypeId])).get(roomTypeId) ?? 0;
    const ooo = await oooByNight(tx, propertyId, from, to, [roomTypeId]);
    const booked = await bookedByNight(tx, propertyId, from, to, { roomTypeIds: [roomTypeId] });
    const held = heldByNight(await groupHolds(tx, propertyId, from, to, bd, { roomTypeIds: [roomTypeId] }));
    for (const date of stayNights(from, to)) {
      const key = `${roomTypeId}|${date}`;
      if ((booked.get(key) ?? 0) + (held.get(key) ?? 0) > capacity - (ooo.get(key) ?? 0) - 1 + limit) {
        throw new AppError(409, 'NO_AVAILABILITY', undefined, { roomTypeId, date }, { roomType: code, date });
      }
    }
  }

  async releaseBlock(actor: ActorInfo, id: string) {
    const { propertyId } = actor.property;
    const b = await this.db.roomBlock.findFirst({ where: { id, propertyId } });
    if (!b) throw new AppError(404, 'NOT_FOUND');
    if (b.status !== 'ACTIVE') throw new AppError(409, 'ROOM_BLOCK_RELEASED');
    const bd = toDbDate(await this.bd(propertyId));
    await this.db.$transaction(async (tx) => {
      await tx.roomBlock.update({ where: { id }, data: { status: 'RELEASED', releasedAt: new Date(), releasedBy: actor.userId } });
      if (b.fromDate <= bd && b.toDate > bd) {
        await setHkSource(tx, 'HK', 'Blok dilepas');
        await tx.room.updateMany({ where: { id: b.roomId, hkStatus: { in: ['OUT_OF_ORDER', 'OUT_OF_SERVICE'] } }, data: { hkStatus: 'VACANT_DIRTY', version: { increment: 1 }, updatedBy: actor.userId } });
      }
      await audit(tx, actor, 'room_block.release', 'room', b.roomId, { block: id });
    });
    return { block: await this.blockView(propertyId, id), roomId: b.roomId };
  }

  // ---------- Petugas ----------
  /** User aktif yang role-nya di hotel ini punya housekeeping:update. */
  async attendants(propertyId: string, organizationId: string) {
    return this.db.$queryRaw<{ id: string; fullName: string }[]>`
      SELECT u.id, u.full_name AS "fullName"
        FROM users u
        LEFT JOIN user_property_roles upr ON upr.user_id = u.id AND upr.property_id = ${propertyId}::uuid
        LEFT JOIN roles pr ON pr.id = upr.role_id AND pr.is_active
        LEFT JOIN user_org_roles uor ON uor.user_id = u.id AND uor.organization_id = ${organizationId}::uuid
        LEFT JOIN roles orr ON orr.id = uor.role_id AND orr.is_active
       WHERE u.organization_id = ${organizationId}::uuid AND u.is_active
         AND EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = COALESCE(pr.id, orr.id) AND rp.feature = 'housekeeping' AND rp.action = 'update')
       ORDER BY u.full_name`;
  }

  private async assertAttendants(actor: ActorInfo, ids: string[]) {
    const valid = new Set((await this.attendants(actor.property.propertyId, actor.property.organizationId)).map((a) => a.id));
    const bad = ids.find((id) => !valid.has(id));
    if (bad) throw new AppError(400, 'HK_ATTENDANT_INVALID', undefined, { attendantId: bad });
  }

  // ---------- Penugasan ----------
  async assignments(propertyId: string, q: { date?: string | undefined; attendantId?: string | undefined }) {
    const date = q.date ?? (await this.bd(propertyId));
    const d = toDbDate(date);
    const rows = await this.db.hkAssignment.findMany({
      where: { propertyId, businessDate: d, ...(q.attendantId ? { attendantId: q.attendantId } : {}) },
      include: {
        attendant: { select: { id: true, fullName: true } },
        room: { select: { id: true, number: true, hkStatus: true, dnd: true, floor: { select: { code: true, sortOrder: true } }, roomType: { select: { code: true } } } },
      },
    });
    const roomIds = rows.map((r) => r.roomId);
    const lines = roomIds.length
      ? await this.db.reservationRoom.findMany({
          where: { roomId: { in: roomIds }, OR: [{ status: 'CHECKED_IN' }, { status: { in: [...OPEN_STATUSES] }, arrivalDate: { lte: d }, departureDate: { gt: d } }] },
          select: { roomId: true, status: true, guestName: true, reservation: { select: { guest: { select: { fullName: true, isVip: true } } } } },
        })
      : [];
    rows.sort(
      (a, b) =>
        a.attendant.fullName.localeCompare(b.attendant.fullName) ||
        a.priority - b.priority ||
        (a.room.floor?.sortOrder ?? 9999) - (b.room.floor?.sortOrder ?? 9999) ||
        a.room.number.localeCompare(b.room.number, 'en', { numeric: true }),
    );
    const items = rows.map((r) => {
      const l = lines.find((x) => x.roomId === r.roomId && x.status === 'CHECKED_IN') ?? lines.find((x) => x.roomId === r.roomId);
      return {
        id: r.id,
        businessDate: fromDbDate(r.businessDate),
        room: { id: r.room.id, number: r.room.number, floorCode: r.room.floor?.code ?? null, roomTypeCode: r.room.roomType.code, hkStatus: r.room.hkStatus, dnd: r.room.dnd },
        attendant: r.attendant,
        task: r.task,
        credits: fmt(r.credits),
        priority: r.priority,
        status: r.status,
        guestName: l ? (l.guestName ?? l.reservation.guest.fullName) : null,
        isVip: Boolean(l?.reservation.guest.isVip),
        checklist: (r.checklist ?? null) as { id: string; label: Label; done: boolean }[] | null,
        note: r.note,
        rejectNote: r.rejectNote,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        inspectedAt: r.inspectedAt,
        version: r.version,
      };
    });
    const attendants = new Map<string, { id: string; fullName: string; rooms: number; credits: Decimal; done: number }>();
    for (const it of items) {
      const a = attendants.get(it.attendant.id) ?? { ...it.attendant, rooms: 0, credits: new Decimal(0), done: 0 };
      a.rooms++;
      a.credits = a.credits.plus(it.credits);
      if (it.status === 'DONE' || it.status === 'INSPECTED') a.done++;
      attendants.set(a.id, a);
    }
    return { businessDate: date, attendants: [...attendants.values()].map((a) => ({ ...a, credits: fmt(a.credits) })), items };
  }

  /**
   * Bagi kamar kotor ke petugas: urut lantai lalu nomor, dipotong berurutan supaya tiap petugas
   * mendapat kredit yang kira-kira sama dan lantai yang berdekatan. Kamar departure ×1,5 kredit.
   */
  async generate(actor: ActorInfo, body: z.infer<typeof generateSchema>) {
    const { propertyId } = actor.property;
    const attendantIds = [...new Set(body.attendantIds)];
    await this.assertAttendants(actor, attendantIds);
    const bd = await this.bd(propertyId);
    const d = toDbDate(bd);
    const taken = new Set((await this.db.hkAssignment.findMany({ where: { propertyId, businessDate: d }, select: { roomId: true } })).map((a) => a.roomId));
    const rooms = (
      await this.db.room.findMany({
        where: { propertyId, isActive: true, ...(body.roomIds ? { id: { in: body.roomIds }, hkStatus: { notIn: ['OUT_OF_ORDER', 'OUT_OF_SERVICE'] } } : { hkStatus: { in: [...DIRTY] } }) },
        include: { floor: { select: { code: true, sortOrder: true } }, roomType: { select: { cleaningCredits: true } } },
      })
    ).filter((r) => !taken.has(r.id));
    if (!rooms.length) throw new AppError(409, 'HK_NOTHING_TO_ASSIGN');
    const lines = await this.db.reservationRoom.findMany({
      where: {
        roomId: { in: rooms.map((r) => r.id) },
        OR: [{ status: 'CHECKED_IN' }, { status: 'CHECKED_OUT', departureDate: d }, { status: { in: [...OPEN_STATUSES] }, arrivalDate: { lte: d }, departureDate: { gt: d } }],
      },
      select: { roomId: true, status: true, departureDate: true, reservation: { select: { guest: { select: { isVip: true } } } } },
    });
    const plan = rooms
      .map((r) => {
        const mine = lines.filter((l) => l.roomId === r.id);
        const stay = mine.find((l) => l.status === 'CHECKED_IN');
        const arrival = mine.find((l) => (OPEN_STATUSES as readonly string[]).includes(l.status));
        const out = mine.find((l) => l.status === 'CHECKED_OUT');
        const task = stay ? (fromDbDate(stay.departureDate) <= bd ? 'DEPARTURE' : 'STAYOVER') : arrival ? 'ARRIVAL' : out ? 'DEPARTURE' : 'VACANT';
        const vip = Boolean((stay ?? arrival)?.reservation.guest.isVip);
        const credits = new Decimal(r.roomType.cleaningCredits).times(task === 'DEPARTURE' ? 1.5 : 1);
        return { room: r, task, credits, priority: Math.max(0, PRIORITY[task] - (vip ? 1 : 0)) } as const;
      })
      .sort(
        (a, b) =>
          (a.room.floor?.sortOrder ?? 9999) - (b.room.floor?.sortOrder ?? 9999) ||
          (a.room.floor?.code ?? '').localeCompare(b.room.floor?.code ?? '') ||
          a.room.number.localeCompare(b.room.number, 'en', { numeric: true }),
      );
    const total = plan.reduce((s, p) => s.plus(p.credits), new Decimal(0));
    const share = total.div(attendantIds.length);
    let k = 0;
    let acc = new Decimal(0);
    const rows = plan.map((p) => {
      // pindah ke petugas berikutnya bila kamar ini lebih banyak jatuh ke jatah petugas berikutnya
      if (k < attendantIds.length - 1 && acc.plus(p.credits.div(2)).gt(share.times(k + 1))) k++;
      acc = acc.plus(p.credits);
      return { id: newId(), propertyId, businessDate: d, roomId: p.room.id, attendantId: attendantIds[k]!, task: p.task, credits: p.credits, priority: p.priority, createdBy: actor.userId };
    });
    await this.db.$transaction(async (tx) => {
      await tx.hkAssignment.createMany({ data: rows });
      await recordAudit(tx, { category: 'DATA', action: 'housekeeping.generate', propertyId, userId: actor.userId, deviceId: actor.deviceId, entity: 'housekeeping', entityId: bd, after: { rooms: rows.length, attendants: attendantIds.length } });
    });
    return this.assignments(propertyId, { date: bd });
  }

  private async task(propertyId: string, id: string) {
    const t = await this.db.hkAssignment.findFirst({ where: { id, propertyId }, include: { room: true } });
    if (!t) throw new AppError(404, 'NOT_FOUND');
    return t;
  }

  private async bumpTask(tx: Tx, id: string, version: number, data: Prisma.HkAssignmentUncheckedUpdateManyInput) {
    const r = await tx.hkAssignment.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
    if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
  }

  private async one(propertyId: string, id: string) {
    const t = await this.task(propertyId, id);
    const list = await this.assignments(propertyId, { date: fromDbDate(t.businessDate) });
    return list.items.find((i) => i.id === id)!;
  }

  async updateAssignment(actor: ActorInfo, id: string, body: z.infer<typeof updateAssignmentSchema>) {
    const { propertyId } = actor.property;
    const t = await this.task(propertyId, id);
    if (body.attendantId && body.attendantId !== t.attendantId) {
      if (!['PENDING', 'REJECTED'].includes(t.status)) throw new AppError(409, 'HK_ASSIGNMENT_STATUS', undefined, undefined, { status: t.status });
      await this.assertAttendants(actor, [body.attendantId]);
    }
    await this.db.$transaction(async (tx) => {
      await this.bumpTask(tx, id, body.version, {
        ...(body.attendantId ? { attendantId: body.attendantId } : {}),
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
      });
    });
    return this.one(propertyId, id);
  }

  /** Petugas hanya mengerjakan tugasnya sendiri; supervisor (housekeeping:create) boleh untuk siapa saja. */
  private assertOwner(actor: ActorInfo, t: { attendantId: string }) {
    if (t.attendantId !== actor.userId && !can(actor, 'create')) throw new AppError(403, 'HK_NOT_YOUR_TASK');
  }

  async start(actor: ActorInfo, id: string, version: number) {
    const { propertyId } = actor.property;
    const t = await this.task(propertyId, id);
    this.assertOwner(actor, t);
    if (!['PENDING', 'REJECTED'].includes(t.status)) throw new AppError(409, 'HK_ASSIGNMENT_STATUS', undefined, undefined, { status: t.status });
    await this.db.$transaction(async (tx) => this.bumpTask(tx, id, version, { status: 'IN_PROGRESS', startedAt: new Date() }));
    return this.one(propertyId, id);
  }

  /** Item checklist aktif untuk tipe kamar (kosong → checklist umum). */
  private async checklistFor(propertyId: string, roomTypeId: string) {
    const own = await this.db.hkChecklistItem.findMany({ where: { propertyId, roomTypeId, isActive: true }, orderBy: { sortOrder: 'asc' } });
    return own.length ? own : this.db.hkChecklistItem.findMany({ where: { propertyId, roomTypeId: null, isActive: true }, orderBy: { sortOrder: 'asc' } });
  }

  async finish(actor: ActorInfo, id: string, body: z.infer<typeof finishSchema>) {
    const { propertyId } = actor.property;
    const t = await this.task(propertyId, id);
    this.assertOwner(actor, t);
    if (!['PENDING', 'IN_PROGRESS', 'REJECTED'].includes(t.status)) throw new AppError(409, 'HK_ASSIGNMENT_STATUS', undefined, undefined, { status: t.status });
    if (BLOCKED.has(t.room.hkStatus)) throw new AppError(409, 'ROOM_BLOCKED_STATUS', undefined, undefined, { room: t.room.number, status: t.room.hkStatus });
    const items = await this.checklistFor(propertyId, t.room.roomTypeId);
    const done = new Set(body.done);
    const checklist = items.map((i) => ({ id: i.id, label: i.label as Label, done: done.has(i.id) }));
    const occupied = Boolean(await this.inHouse(this.db, t.roomId));
    await this.db.$transaction(async (tx) => {
      await this.bumpTask(tx, id, body.version, {
        status: 'DONE',
        startedAt: t.startedAt ?? new Date(),
        finishedAt: new Date(),
        checklist: checklist as unknown as Prisma.InputJsonValue,
        ...(body.note !== undefined ? { note: body.note } : {}),
      });
      await writeStatus(tx, t.roomId, null, occupied ? 'OCCUPIED_CLEAN' : 'VACANT_CLEAN', actor.userId, 'HK', `Selesai dibersihkan (${t.task})`);
      if (occupied) await tx.room.update({ where: { id: t.roomId }, data: { makeUpRoom: false } });
    });
    return this.one(propertyId, id);
  }

  async inspect(actor: ActorInfo, id: string, body: z.infer<typeof inspectSchema>) {
    const { propertyId } = actor.property;
    const t = await this.task(propertyId, id);
    if (t.status !== 'DONE') throw new AppError(409, 'HK_ASSIGNMENT_STATUS', undefined, undefined, { status: t.status });
    if (BLOCKED.has(t.room.hkStatus)) throw new AppError(409, 'ROOM_BLOCKED_STATUS', undefined, undefined, { room: t.room.number, status: t.room.hkStatus });
    const occupied = Boolean(await this.inHouse(this.db, t.roomId));
    await this.db.$transaction(async (tx) => {
      if (body.pass) {
        await this.bumpTask(tx, id, body.version, { status: 'INSPECTED', inspectedAt: new Date(), inspectedBy: actor.userId });
        if (!occupied) await writeStatus(tx, t.roomId, null, 'INSPECTED', actor.userId, 'HK', body.note ?? 'Lulus inspeksi');
      } else {
        await this.bumpTask(tx, id, body.version, { status: 'REJECTED', rejectNote: body.note ?? null, inspectedAt: new Date(), inspectedBy: actor.userId });
        await writeStatus(tx, t.roomId, null, occupied ? 'OCCUPIED_DIRTY' : 'VACANT_DIRTY', actor.userId, 'HK', `Inspeksi ditolak: ${body.note ?? ''}`);
      }
    });
    return { assignment: await this.one(propertyId, id), roomId: t.roomId };
  }

  // ---------- Checklist & kredit ----------
  async checklists(propertyId: string) {
    const items = await this.db.hkChecklistItem.findMany({ where: { propertyId, isActive: true }, orderBy: { sortOrder: 'asc' } });
    const types = await this.db.roomType.findMany({ where: { propertyId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, cleaningCredits: true } });
    const view = (i: (typeof items)[number]) => ({ id: i.id, label: i.label as Label, sortOrder: i.sortOrder });
    return {
      general: items.filter((i) => !i.roomTypeId).map(view),
      roomTypes: types.map((t) => ({ roomType: { ...t, name: t.name as Label }, items: items.filter((i) => i.roomTypeId === t.id).map(view) })),
    };
  }

  async putChecklist(actor: ActorInfo, body: z.infer<typeof putChecklistSchema>) {
    const { propertyId } = actor.property;
    if (body.roomTypeId && !(await this.db.roomType.findFirst({ where: { id: body.roomTypeId, propertyId }, select: { id: true } }))) {
      throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomTypeId' });
    }
    await this.db.$transaction(async (tx) => {
      await tx.hkChecklistItem.updateMany({ where: { propertyId, roomTypeId: body.roomTypeId, isActive: true }, data: { isActive: false } });
      if (body.items.length) {
        await tx.hkChecklistItem.createMany({ data: body.items.map((it, i) => ({ id: newId(), propertyId, roomTypeId: body.roomTypeId, label: it.label, sortOrder: i + 1 })) });
      }
      await audit(tx, actor, 'housekeeping.checklist', 'room_type', body.roomTypeId ?? propertyId, { items: body.items.map((i) => i.label.id) });
    });
    return this.checklists(propertyId);
  }

  async putCredits(actor: ActorInfo, body: z.infer<typeof putCreditsSchema>) {
    const { propertyId } = actor.property;
    await this.db.$transaction(async (tx) => {
      for (const it of body.items) {
        const r = await tx.roomType.updateMany({ where: { id: it.roomTypeId, propertyId }, data: { cleaningCredits: it.cleaningCredits, version: { increment: 1 }, updatedBy: actor.userId } });
        if (r.count === 0) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomTypeId', roomTypeId: it.roomTypeId });
      }
      await audit(tx, actor, 'housekeeping.credits', 'room_type', propertyId, { items: body.items });
    });
    return this.checklists(propertyId);
  }

  // ---------- Discrepancy ----------
  async discrepancies(propertyId: string, q: { status?: 'OPEN' | 'RESOLVED' | undefined; limit: number }) {
    const rows = await this.db.hkDiscrepancy.findMany({
      where: { propertyId, ...(q.status ? { status: q.status } : {}) },
      include: { room: { select: { id: true, number: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: q.limit,
    });
    const users = await this.userNames(rows.map((r) => r.createdBy));
    const out = [];
    for (const r of rows) {
      const stay = r.status === 'OPEN' ? await this.inHouse(this.db, r.roomId) : null;
      out.push({
        id: r.id,
        businessDate: fromDbDate(r.businessDate),
        room: r.room,
        observed: r.observed,
        foOccupied: r.foOccupied,
        kind: r.kind,
        note: r.note,
        status: r.status,
        resolution: r.resolution,
        reservationId: stay?.reservationId ?? null,
        createdAt: r.createdAt,
        createdBy: users.get(r.createdBy) ?? null,
        resolvedAt: r.resolvedAt,
      });
    }
    return out;
  }

  async report(actor: ActorInfo, body: z.infer<typeof createDiscrepancySchema>) {
    const { propertyId } = actor.property;
    const room = await this.db.room.findFirst({ where: { id: body.roomId, propertyId, isActive: true }, select: { id: true, number: true } });
    if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomId' });
    const occupied = Boolean(await this.inHouse(this.db, room.id));
    const kind = occupied ? (body.observed === 'VACANT' ? 'SKIP' : body.observed === 'SLEEP_OUT' ? 'SLEEP_OUT' : null) : body.observed === 'OCCUPIED' ? 'OCCUPIED_NO_STAY' : null;
    if (!kind) throw new AppError(409, 'HK_NO_DISCREPANCY', undefined, { foOccupied: occupied }, { room: room.number });
    const id = newId();
    const bd = await this.bd(propertyId);
    await this.db.$transaction(async (tx) => {
      await tx.hkDiscrepancy.create({ data: { id, propertyId, businessDate: toDbDate(bd), roomId: room.id, observed: body.observed, foOccupied: occupied, kind, note: body.note ?? null, createdBy: actor.userId } });
      await audit(tx, actor, 'housekeeping.discrepancy', 'room', room.id, { kind, observed: body.observed });
    });
    return (await this.discrepancies(propertyId, { limit: 200 })).find((d) => d.id === id)!;
  }

  async resolve(actor: ActorInfo, id: string, resolution: string) {
    const { propertyId } = actor.property;
    const r = await this.db.hkDiscrepancy.updateMany({ where: { id, propertyId, status: 'OPEN' }, data: { status: 'RESOLVED', resolution, resolvedAt: new Date(), resolvedBy: actor.userId } });
    if (r.count === 0) {
      if (!(await this.db.hkDiscrepancy.findFirst({ where: { id, propertyId }, select: { id: true } }))) throw new AppError(404, 'NOT_FOUND');
      throw new AppError(409, 'HK_DISCREPANCY_RESOLVED');
    }
    return (await this.discrepancies(propertyId, { limit: 200 })).find((d) => d.id === id)!;
  }
}

