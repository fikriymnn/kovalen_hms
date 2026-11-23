/**
 * Grup: block kamar per tipe per malam, rooming list → reservasi grup, master folio, batal grup.
 *  - Block menahan kamar dari inventori umum sampai cut-off (lihat groupHolds di pricing.ts)
 *  - Reservasi grup mengambil dari block lebih dulu; harga per malam dari block bila diisi
 *  - Satu master folio per grup (tagihan bersama, diposting manual; routing otomatis menyusul)
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import { permissionKey } from '../../core/auth/permissions.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, idParamSchema, type ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { resolveLanguage, translate, type Language } from '../../core/i18n/messages.js';
import { folioBalance } from '../front-desk/ledger.js';
import { StayService } from '../front-desk/stays.js';
import { oooByNight, readyStatuses } from '../housekeeping/room-state.js';
import { folioViewSchema } from '../front-desk/front-desk.schema.js';
import { FolioService } from '../front-desk/folios.js';
import { assertAvailability, bookedByNight, hasContract, groupHolds, heldByNight, lockRoomTypes, nightsBetween, roomCapacity } from '../reservations/pricing.js';
import { ACTIVE_STATUSES, OPEN_STATUSES, type CreateReservationBody } from '../reservations/reservations.schema.js';
import { ReservationService } from '../reservations/reservations.service.js';
import {
  cancelGroupSchema,
  createGroupSchema,
  groupArrivalsSchema,
  groupCheckInResultSchema,
  groupCheckInSchema,
  groupListSchema,
  groupQuerySchema,
  groupViewSchema,
  MAX_GROUP_NIGHTS,
  putBlocksSchema,
  roomingListResultSchema,
  roomingListSchema,
  updateGroupSchema,
  type blockInputSchema,
} from './groups.schema.js';

type Tx = Prisma.TransactionClient;
type BlockInput = z.infer<typeof blockInputSchema>;

const audit = (tx: Tx, actor: ActorInfo, action: string, entityId: string, after: object, extra: { before?: object; reason?: string } = {}) =>
  recordAudit(tx, {
    category: 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity: 'group',
    entityId,
    after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
    ...(extra.before ? { before: JSON.parse(JSON.stringify(extra.before)) as Prisma.InputJsonValue } : {}),
    ...(extra.reason ? { reason: extra.reason } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

const SOURCE_BY_COMPANY: Record<string, 'CORPORATE' | 'TRAVEL_AGENT' | 'OTHER'> = { CORPORATE: 'CORPORATE', GOVERNMENT: 'CORPORATE', TRAVEL_AGENT: 'TRAVEL_AGENT', OTHER: 'OTHER' };

export class GroupService {
  private readonly reservations: ReservationService;
  private readonly folios: FolioService;
  private readonly stays: StayService;

  constructor(private readonly db: Db) {
    this.reservations = new ReservationService(db);
    this.folios = new FolioService(db);
    this.stays = new StayService(db);
  }

  private bd(propertyId: string) {
    return getBusinessDate(this.db, propertyId).then((b) => b.businessDate);
  }

  private async current(propertyId: string, id: string) {
    const g = await this.db.reservationGroup.findFirst({ where: { id, propertyId } });
    if (!g) throw new AppError(404, 'NOT_FOUND');
    return g;
  }

  private assertActive(g: { status: string; number: string }) {
    if (g.status === 'CANCELLED') throw new AppError(409, 'GROUP_CANCELLED', undefined, undefined, { group: g.number });
  }

  /** Tanggal grup, rate plan, perusahaan dan akun AR harus konsisten. */
  private async validateHeader(
    actor: ActorInfo,
    v: { arrivalDate: string; departureDate: string; cutOffDate: string; ratePlanId: string; companyId: string | null; arAccountId: string | null },
    businessDate: string,
    datesChanged: boolean,
  ) {
    const { propertyId, organizationId } = actor.property;
    if (v.departureDate <= v.arrivalDate) throw new AppError(400, 'STAY_DATES_INVALID');
    if (nightsBetween(v.arrivalDate, v.departureDate) > MAX_GROUP_NIGHTS) throw new AppError(400, 'STAY_TOO_LONG', undefined, undefined, { max: MAX_GROUP_NIGHTS });
    if (v.cutOffDate > v.arrivalDate) throw new AppError(400, 'GROUP_CUTOFF_INVALID');
    if (datesChanged && v.arrivalDate < businessDate) throw new AppError(400, 'ARRIVAL_BEFORE_BUSINESS_DATE', undefined, undefined, { businessDate });
    const plan = await this.db.ratePlan.findFirst({ where: { id: v.ratePlanId, propertyId, isActive: true }, select: { id: true, code: true, restricted: true } });
    if (!plan) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'ratePlanId' });
    if (plan.restricted && !(await hasContract(this.db, v.companyId, plan.id, v.arrivalDate, v.departureDate))) {
      throw new AppError(409, 'RATE_PLAN_RESTRICTED', undefined, undefined, { ratePlan: plan.code });
    }
    if (v.companyId) {
      const c = await this.db.company.findFirst({ where: { id: v.companyId, organizationId, isActive: true }, select: { id: true } });
      if (!c) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'companyId' });
    }
    if (v.arAccountId) {
      const a = await this.db.arAccount.findFirst({ where: { id: v.arAccountId, propertyId, isActive: true }, select: { companyId: true } });
      if (!a) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'arAccountId' });
      if (a.companyId !== v.companyId) throw new AppError(400, 'AR_ACCOUNT_COMPANY_MISMATCH');
    }
  }

  /** Normalisasi block: tanpa duplikat, di dalam tanggal grup, tipe kamar aktif; baris 0 kamar dibuang. */
  private async normalizeBlocks(propertyId: string, blocks: BlockInput[], arrival: string, departure: string) {
    const seen = new Set<string>();
    const types = new Map(
      (await this.db.roomType.findMany({ where: { propertyId, isActive: true }, select: { id: true, code: true } })).map((t) => [t.id, t.code]),
    );
    const result: { roomTypeId: string; date: string; rooms: number; rate: Decimal | null }[] = [];
    for (const b of blocks) {
      const key = `${b.roomTypeId}|${b.date}`;
      if (seen.has(key)) throw new AppError(400, 'GROUP_BLOCK_DUPLICATE', undefined, { roomTypeId: b.roomTypeId, date: b.date }, { date: b.date });
      seen.add(key);
      if (!types.has(b.roomTypeId)) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomTypeId', roomTypeId: b.roomTypeId });
      if (b.date < arrival || b.date >= departure) throw new AppError(400, 'GROUP_BLOCK_OUTSIDE_DATES', undefined, { date: b.date }, { date: b.date });
      if (b.rooms > 0) result.push({ roomTypeId: b.roomTypeId, date: b.date, rooms: b.rooms, rate: b.rate ? new Decimal(b.rate) : null });
    }
    return { blocks: result, types };
  }

  /**
   * Penambahan block harus muat di ketersediaan: terpesan + block grup lain + (block baru − pick-up grup ini) ≤ kapasitas + overbooking.
   * Panggil di dalam transaksi setelah lockRoomTypes.
   */
  private async assertBlocksFit(
    tx: Tx,
    propertyId: string,
    groupId: string,
    blocks: { roomTypeId: string; date: string; rooms: number }[],
    previous: Map<string, number>,
    types: Map<string, string>,
    businessDate: string,
  ) {
    const increased = blocks.filter((b) => b.rooms > (previous.get(`${b.roomTypeId}|${b.date}`) ?? 0));
    if (!increased.length) return;
    const from = increased.reduce((m, b) => (b.date < m ? b.date : m), increased[0]!.date);
    const to = increased.reduce((m, b) => (b.date > m ? b.date : m), increased[0]!.date);
    const end = addDays(to, 1);
    const typeIds = [...new Set(increased.map((b) => b.roomTypeId))];
    const overbookingLimit = await getSetting(tx, propertyId, SETTINGS.overbookingLimit);
    const capacity = await roomCapacity(tx, propertyId, typeIds);
    const ooo = await oooByNight(tx, propertyId, from, end, typeIds);
    const booked = await bookedByNight(tx, propertyId, from, end, { roomTypeIds: typeIds });
    const others = heldByNight(await groupHolds(tx, propertyId, from, end, businessDate, { roomTypeIds: typeIds, excludeGroupId: groupId }));
    const pickup = await this.pickup(tx, groupId);
    for (const b of increased) {
      const key = `${b.roomTypeId}|${b.date}`;
      const used = (booked.get(key) ?? 0) + (others.get(key) ?? 0) + Math.max(b.rooms - (pickup.get(key) ?? 0), 0);
      if (used > (capacity.get(b.roomTypeId) ?? 0) - (ooo.get(key) ?? 0) + overbookingLimit) {
        throw new AppError(409, 'NO_AVAILABILITY', undefined, { roomTypeId: b.roomTypeId, date: b.date }, { roomType: types.get(b.roomTypeId) ?? '', date: b.date });
      }
    }
  }

  /** Pick-up grup per tipe per malam (reservasi grup yang aktif). Key: `${roomTypeId}|${date}` */
  private async pickup(db: Db | Tx, groupId: string): Promise<Map<string, number>> {
    const statuses = [...ACTIVE_STATUSES];
    const rows = await db.$queryRaw<{ room_type_id: string; date: Date; n: number }[]>`
      SELECT rr.room_type_id, d::date AS date, count(*)::int AS n
        FROM reservations r
        JOIN reservation_rooms rr ON rr.reservation_id = r.id
        CROSS JOIN LATERAL generate_series(rr.arrival_date, rr.departure_date - 1, interval '1 day') AS d
       WHERE r.group_id = ${groupId}::uuid AND rr.status::text = ANY(${statuses})
       GROUP BY rr.room_type_id, d`;
    return new Map(rows.map((r) => [`${r.room_type_id}|${fromDbDate(r.date)}`, r.n]));
  }

  private async replaceBlocks(tx: Tx, groupId: string, blocks: { roomTypeId: string; date: string; rooms: number; rate: Decimal | null }[]) {
    await tx.groupBlock.deleteMany({ where: { groupId } });
    if (blocks.length) {
      await tx.groupBlock.createMany({ data: blocks.map((b) => ({ groupId, roomTypeId: b.roomTypeId, date: toDbDate(b.date), rooms: b.rooms, rate: b.rate })) });
    }
  }

  private async bump(tx: Tx, actor: ActorInfo, id: string, version: number, data: Prisma.ReservationGroupUncheckedUpdateManyInput = {}) {
    const r = await tx.reservationGroup.updateMany({ where: { id, propertyId: actor.property.propertyId, version }, data: { ...data, version: { increment: 1 }, updatedBy: actor.userId } });
    if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
  }

  // ---------- Buat / ubah ----------
  async create(actor: ActorInfo, body: z.infer<typeof createGroupSchema>) {
    const { propertyId } = actor.property;
    const bd = await this.bd(propertyId);
    const header = { ...body, companyId: body.companyId ?? null, arAccountId: body.arAccountId ?? null };
    await this.validateHeader(actor, header, bd, true);
    const { blocks, types } = await this.normalizeBlocks(propertyId, body.blocks, body.arrivalDate, body.departureDate);
    const id = newId();
    await this.db.$transaction(async (tx) => {
      const { number } = await nextDocumentNumber(tx, propertyId, 'GROUP');
      await tx.reservationGroup.create({
        data: {
          id,
          propertyId,
          number,
          name: body.name,
          status: body.status,
          billing: body.billing,
          companyId: header.companyId,
          arAccountId: header.arAccountId,
          contactName: body.contactName ?? null,
          contactPhone: body.contactPhone ?? null,
          contactEmail: body.contactEmail ?? null,
          arrivalDate: toDbDate(body.arrivalDate),
          departureDate: toDbDate(body.departureDate),
          cutOffDate: toDbDate(body.cutOffDate),
          ratePlanId: body.ratePlanId,
          notes: body.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
      if (blocks.length) {
        await lockRoomTypes(tx, propertyId, blocks.map((b) => b.roomTypeId));
        await this.assertBlocksFit(tx, propertyId, id, blocks, new Map(), types, bd);
        await this.replaceBlocks(tx, id, blocks);
      }
      const { blocks: _b, ...rest } = body;
      await audit(tx, actor, 'group.create', id, { number, ...rest, blocks: blocks.length });
    });
    return this.view(propertyId, id);
  }

  async update(actor: ActorInfo, id: string, body: z.infer<typeof updateGroupSchema>) {
    const { propertyId } = actor.property;
    const g = await this.current(propertyId, id);
    this.assertActive(g);
    const bd = await this.bd(propertyId);
    const next = {
      arrivalDate: body.arrivalDate ?? fromDbDate(g.arrivalDate),
      departureDate: body.departureDate ?? fromDbDate(g.departureDate),
      cutOffDate: body.cutOffDate ?? fromDbDate(g.cutOffDate),
      ratePlanId: body.ratePlanId ?? g.ratePlanId,
      companyId: body.companyId !== undefined ? body.companyId : g.companyId,
      arAccountId: body.arAccountId !== undefined ? body.arAccountId : g.arAccountId,
    };
    const datesChanged = next.arrivalDate !== fromDbDate(g.arrivalDate) || next.departureDate !== fromDbDate(g.departureDate);
    await this.validateHeader(actor, next, bd, datesChanged);
    if (datesChanged) {
      const outside = await this.db.groupBlock.findFirst({
        where: { groupId: id, OR: [{ date: { lt: toDbDate(next.arrivalDate) } }, { date: { gte: toDbDate(next.departureDate) } }] },
        select: { date: true },
      });
      if (outside) throw new AppError(409, 'GROUP_BLOCK_OUTSIDE_DATES', undefined, { date: fromDbDate(outside.date) }, { date: fromDbDate(outside.date) });
    }
    const { version, ...changes } = body;
    const data: Prisma.ReservationGroupUncheckedUpdateManyInput = {
      ...(changes.status !== undefined ? { status: changes.status } : {}),
      ...(changes.billing !== undefined ? { billing: changes.billing } : {}),
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.companyId !== undefined ? { companyId: changes.companyId } : {}),
      ...(changes.arAccountId !== undefined ? { arAccountId: changes.arAccountId } : {}),
      ...(changes.contactName !== undefined ? { contactName: changes.contactName } : {}),
      ...(changes.contactPhone !== undefined ? { contactPhone: changes.contactPhone } : {}),
      ...(changes.contactEmail !== undefined ? { contactEmail: changes.contactEmail } : {}),
      ...(changes.notes !== undefined ? { notes: changes.notes } : {}),
      ...(changes.ratePlanId !== undefined ? { ratePlanId: changes.ratePlanId } : {}),
      ...(changes.arrivalDate !== undefined ? { arrivalDate: toDbDate(changes.arrivalDate) } : {}),
      ...(changes.departureDate !== undefined ? { departureDate: toDbDate(changes.departureDate) } : {}),
      ...(changes.cutOffDate !== undefined ? { cutOffDate: toDbDate(changes.cutOffDate) } : {}),
    };
    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, version, data);
      const before = Object.fromEntries(
        Object.keys(changes).map((k) => {
          const v = (g as Record<string, unknown>)[k];
          return [k, v instanceof Date ? fromDbDate(v) : v];
        }),
      );
      await audit(tx, actor, 'group.update', id, changes, { before });
    });
    return this.view(propertyId, id);
  }

  async putBlocks(actor: ActorInfo, id: string, body: z.infer<typeof putBlocksSchema>) {
    const { propertyId } = actor.property;
    const g = await this.current(propertyId, id);
    this.assertActive(g);
    const bd = await this.bd(propertyId);
    const { blocks, types } = await this.normalizeBlocks(propertyId, body.blocks, fromDbDate(g.arrivalDate), fromDbDate(g.departureDate));
    const old = await this.db.groupBlock.findMany({ where: { groupId: id } });
    const previous = new Map(old.map((b) => [`${b.roomTypeId}|${fromDbDate(b.date)}`, b.rooms]));
    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, body.version);
      await lockRoomTypes(tx, propertyId, [...old.map((b) => b.roomTypeId), ...blocks.map((b) => b.roomTypeId)]);
      // block yang sudah dilepas (lewat cut-off) tidak menahan kamar, jadi tidak perlu dicek
      if (fromDbDate(g.cutOffDate) >= bd) await this.assertBlocksFit(tx, propertyId, id, blocks, previous, types, bd);
      await this.replaceBlocks(tx, id, blocks);
      await audit(
        tx,
        actor,
        'group.blocks',
        id,
        { blocks: blocks.map((b) => ({ roomType: types.get(b.roomTypeId), date: b.date, rooms: b.rooms, rate: b.rate ? fmt(b.rate) : null })) },
        { before: { blocks: old.map((b) => ({ roomType: types.get(b.roomTypeId), date: fromDbDate(b.date), rooms: b.rooms, rate: b.rate ? fmt(b.rate) : null })) } },
      );
    });
    return this.view(propertyId, id);
  }

  // ---------- Rooming list ----------
  async roomingList(actor: ActorInfo, id: string, body: z.infer<typeof roomingListSchema>, canOverride: boolean) {
    const { propertyId, organizationId } = actor.property;
    const g = await this.db.reservationGroup.findFirst({ where: { id, propertyId }, include: { company: { select: { type: true } } } });
    if (!g) throw new AppError(404, 'NOT_FOUND');
    this.assertActive(g);
    const ctx = await this.reservations.groupContext(propertyId, id);
    const types = new Map(
      (await this.db.roomType.findMany({ where: { propertyId, isActive: true }, select: { id: true, code: true } })).map((t) => [t.code, t.id]),
    );
    const status = g.status === 'DEFINITE' ? 'CONFIRMED' : 'TENTATIVE';
    const source = g.company ? SOURCE_BY_COMPANY[g.company.type]! : 'OTHER';

    const prepared: Awaited<ReturnType<ReservationService['prepare']>>[] = [];
    for (const [index, row] of body.rows.entries()) {
      const rowNo = index + 1;
      const roomTypeId = types.get(row.roomTypeCode);
      if (!roomTypeId) throw new AppError(400, 'ROOMING_ROOM_TYPE_UNKNOWN', undefined, { row: rowNo }, { row: rowNo, code: row.roomTypeCode });
      // cocokkan profil tamu lewat telepon / email agar tidak ganda
      const match = row.phone || row.email
        ? await this.db.guest.findFirst({
            where: { organizationId, isActive: true, OR: [...(row.phone ? [{ phone: row.phone }] : []), ...(row.email ? [{ email: row.email }] : [])] },
            select: { id: true },
          })
        : null;
      const reservation: CreateReservationBody = {
        ...(match ? { guestId: match.id } : { guest: { fullName: row.guestName, phone: row.phone ?? null, email: row.email ?? null } }),
        status,
        source,
        billing: 'GUEST_PAYS',
        groupId: id,
        companyId: g.companyId,
        notes: row.notes ?? null,
        rooms: [
          {
            roomTypeId,
            ratePlanId: g.ratePlanId,
            arrivalDate: row.arrivalDate ?? fromDbDate(g.arrivalDate),
            departureDate: row.departureDate ?? fromDbDate(g.departureDate),
            adults: row.adults,
            children: row.children,
            ...(match ? { guestName: row.guestName } : {}),
          },
        ],
      };
      try {
        prepared.push(await this.reservations.prepare(actor, reservation, canOverride, ctx));
      } catch (err) {
        if (err instanceof AppError) throw new AppError(err.status, err.code, undefined, { row: rowNo, ...(typeof err.details === 'object' && err.details ? err.details : {}) }, err.params);
        throw err;
      }
    }

    const overbookingLimit = await getSetting(this.db, propertyId, SETTINGS.overbookingLimit);
    const created: { id: string; number: string; guestName: string }[] = [];
    await this.reservations.withGuard(() =>
      this.db.$transaction(
        async (tx) => {
          await lockRoomTypes(tx, propertyId, prepared.flatMap((p) => p.priced.map((l) => l.roomType.id)));
          await assertAvailability(
            tx,
            propertyId,
            prepared.flatMap((p, i) => this.reservations.availabilityLines(p.priced, id, () => i + 1)),
            { overbookingLimit, businessDate: prepared[0]!.businessDate },
          );
          for (const [i, p] of prepared.entries()) {
            const r = await this.reservations.insertPrepared(tx, actor, p);
            created.push({ ...r, guestName: body.rows[i]!.guestName });
          }
          await audit(tx, actor, 'group.rooming_list', id, { created: created.length, reservations: created.map((c) => c.number) });
        },
        { timeout: 60_000 },
      ),
    );
    return { created: created.length, reservations: created };
  }

  // ---------- Master folio ----------
  async createMasterFolio(actor: ActorInfo, id: string) {
    const { propertyId } = actor.property;
    const g = await this.current(propertyId, id);
    this.assertActive(g);
    if (await this.db.folio.findFirst({ where: { groupId: id, type: 'MASTER' }, select: { id: true } })) throw new AppError(409, 'MASTER_FOLIO_EXISTS');
    const folioId = newId();
    await this.db.$transaction(async (tx) => {
      const { number } = await nextDocumentNumber(tx, propertyId, 'FOLIO');
      await tx.folio.create({
        data: { id: folioId, propertyId, number, type: 'MASTER', groupId: id, companyId: g.companyId, name: `${g.name} (Master)`.slice(0, 120), createdBy: actor.userId },
      });
      await audit(tx, actor, 'group.master_folio', id, { folio: number });
    });
    return this.folios.view(propertyId, folioId);
  }

  // ---------- Batal ----------
  async cancel(actor: ActorInfo, id: string, body: z.infer<typeof cancelGroupSchema>, canApprove: boolean) {
    const { propertyId } = actor.property;
    const g = await this.current(propertyId, id);
    this.assertActive(g);
    if (body.waivePenalty && !canApprove) throw new AppError(403, 'PENALTY_WAIVE_FORBIDDEN');
    const reservations = await this.db.reservation.findMany({ where: { groupId: id }, select: { id: true, number: true, status: true } });
    const inHouse = reservations.find((r) => r.status === 'CHECKED_IN');
    if (inHouse) throw new AppError(409, 'GROUP_HAS_IN_HOUSE', undefined, { reservationId: inHouse.id }, { reservation: inHouse.number });
    const master = await this.db.folio.findFirst({ where: { groupId: id, type: 'MASTER', status: 'OPEN' } });
    if (master) {
      const bal = await folioBalance(this.db, master.id);
      if (!bal.isZero()) throw new AppError(409, 'FOLIO_BALANCE_NOT_ZERO', undefined, { folioId: master.id, balance: fmt(bal) }, { folio: master.number, balance: fmt(bal) });
    }
    const open = reservations.filter((r) => (OPEN_STATUSES as readonly string[]).includes(r.status));
    const penalties = new Map<string, Decimal>();
    for (const r of open) penalties.set(r.id, body.waivePenalty ? ZERO : await this.reservations.penaltyOf(propertyId, r.id));

    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, body.version, { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: body.reason });
      for (const r of open) {
        const penalty = penalties.get(r.id)!;
        await tx.reservation.update({
          where: { id: r.id },
          data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: body.reason, cancelPenalty: penalty, version: { increment: 1 }, updatedBy: actor.userId },
        });
        await tx.reservationRoom.updateMany({ where: { reservationId: r.id }, data: { status: 'CANCELLED' } });
        await recordAudit(tx, {
          category: 'DATA',
          action: 'reservation.cancel',
          propertyId,
          userId: actor.userId,
          deviceId: actor.deviceId,
          entity: 'reservation',
          entityId: r.id,
          before: { status: r.status },
          after: { status: 'CANCELLED', penalty: fmt(penalty), group: g.number },
          reason: body.reason,
          ...(actor.ip ? { ip: actor.ip } : {}),
        });
      }
      if (master) {
        const hasLines = await tx.folioLine.count({ where: { folioId: master.id } });
        const invoice = hasLines ? (await nextDocumentNumber(tx, propertyId, 'INVOICE')).number : null;
        await tx.folio.update({ where: { id: master.id }, data: { status: 'CLOSED', invoiceNumber: invoice, closedAt: new Date(), closedBy: actor.userId, version: { increment: 1 } } });
      }
      await audit(tx, actor, 'group.cancel', id, { status: 'CANCELLED', reservations: open.length, waived: body.waivePenalty }, { before: { status: g.status }, reason: body.reason });
    });
    return { group: await this.view(propertyId, id), reservationIds: open.map((r) => r.id) };
  }

  // ---------- Check-in grup ----------
  /** Kamar grup yang bisa check-in hari ini (belum check-in, kedatangan s/d business date). */
  private async arrivalLines(propertyId: string, groupId: string, bd: string) {
    const d = toDbDate(bd);
    return this.db.reservationRoom.findMany({
      where: { propertyId, reservation: { groupId }, status: { in: [...OPEN_STATUSES] }, arrivalDate: { lte: d }, departureDate: { gt: d } },
      include: {
        roomType: { select: { id: true, code: true } },
        room: { select: { id: true, number: true, hkStatus: true } },
        reservation: { select: { id: true, number: true, status: true, version: true, guest: { select: { fullName: true, idNumber: true } } } },
      },
      orderBy: [{ reservation: { number: 'asc' } }, { lineNo: 'asc' }],
    });
  }

  /** Kamar siap dan tidak terpakai pada [arrival, departure) untuk tipe ini. */
  private async freeRoom(propertyId: string, roomTypeId: string, arrival: Date, departure: Date, exclude: string[], ready: string[]) {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM rooms r
       WHERE r.property_id = ${propertyId}::uuid AND r.room_type_id = ${roomTypeId}::uuid AND r.is_active
         AND r.hk_status::text = ANY(${ready}) AND NOT (r.id = ANY(${exclude}::uuid[]))
         AND NOT EXISTS (
           SELECT 1 FROM room_blocks b
            WHERE b.room_id = r.id AND b.status = 'ACTIVE' AND b.from_date < ${departure}::date AND b.to_date > ${arrival}::date)
         AND NOT EXISTS (
           SELECT 1 FROM reservation_rooms rr
            WHERE rr.room_id = r.id AND rr.status IN ('TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN')
              AND rr.arrival_date < ${departure}::date AND rr.departure_date > ${arrival}::date)
       ORDER BY length(r.number), r.number
       LIMIT 1`;
    return rows[0]?.id ?? null;
  }

  async arrivals(propertyId: string, id: string): Promise<z.infer<typeof groupArrivalsSchema>> {
    await this.current(propertyId, id);
    const bd = await this.bd(propertyId);
    const lines = await this.arrivalLines(propertyId, id, bd);
    const requireId = await getSetting(this.db, propertyId, SETTINGS.requireGuestIdOnCheckIn);
    const readySet = await readyStatuses(this.db, propertyId);
    const out = new Map<string, z.infer<typeof groupArrivalsSchema>['reservations'][number]>();
    for (const l of lines) {
      const r = l.reservation;
      if (!out.has(r.id)) {
        out.set(r.id, { id: r.id, number: r.number, status: r.status, version: r.version, guest: r.guest.fullName, issue: requireId && !r.guest.idNumber ? 'GUEST_ID_REQUIRED' : null, rooms: [] });
      }
      out.get(r.id)!.rooms.push({
        id: l.id,
        lineNo: l.lineNo,
        guestName: l.guestName,
        roomType: l.roomType,
        room: l.room,
        arrivalDate: fromDbDate(l.arrivalDate),
        departureDate: fromDbDate(l.departureDate),
        issue: !l.room ? 'ROOM_NOT_ASSIGNED' : readySet.has(l.room.hkStatus) ? null : 'ROOM_NOT_READY',
      });
    }
    const typeIds = [...new Set(lines.map((l) => l.roomTypeId))];
    const d = toDbDate(bd);
    const free = typeIds.length
      ? await this.db.$queryRaw<{ room_type_id: string; n: number }[]>`
          SELECT r.room_type_id, count(*)::int AS n FROM rooms r
           WHERE r.property_id = ${propertyId}::uuid AND r.room_type_id = ANY(${typeIds}::uuid[]) AND r.is_active
             AND r.hk_status::text = ANY(${[...readySet]})
             AND NOT EXISTS (SELECT 1 FROM room_blocks b WHERE b.room_id = r.id AND b.status = 'ACTIVE' AND b.from_date <= ${d}::date AND b.to_date > ${d}::date)
             AND NOT EXISTS (
               SELECT 1 FROM reservation_rooms rr
                WHERE rr.room_id = r.id AND rr.status IN ('TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN')
                  AND rr.arrival_date <= ${d}::date AND rr.departure_date > ${d}::date)
           GROUP BY r.room_type_id`
      : [];
    return { businessDate: bd, reservations: [...out.values()], freeRooms: Object.fromEntries(typeIds.map((t) => [t, free.find((f) => f.room_type_id === t)?.n ?? 0])) };
  }

  /**
   * Check-in banyak reservasi grup sekaligus. Tiap reservasi diproses di transaksinya sendiri;
   * yang gagal (identitas, kamar belum siap, …) dilewati dengan alasannya. Kamar yang belum siap dalam
   * reservasi yang sama tidak menghalangi kamar lain yang sudah siap.
   */
  async checkInMany(actor: ActorInfo, id: string, body: z.infer<typeof groupCheckInSchema>, language: Language): Promise<z.infer<typeof groupCheckInResultSchema> & { roomIds: string[] }> {
    const { propertyId } = actor.property;
    const g = await this.current(propertyId, id);
    this.assertActive(g);
    const bd = await this.bd(propertyId);
    const readySet = await readyStatuses(this.db, propertyId);
    const results: z.infer<typeof groupCheckInResultSchema>['results'] = [];
    const roomIds: string[] = [];
    for (const reservationId of [...new Set(body.reservationIds)]) {
      let number: string | null = null;
      try {
        let lines = (await this.arrivalLines(propertyId, id, bd)).filter((l) => l.reservationId === reservationId);
        if (!lines.length) throw new AppError(409, 'GROUP_NO_ARRIVALS');
        number = lines[0]!.reservation.number;
        let version = lines[0]!.reservation.version;
        if (body.autoAssign) {
          const taken: string[] = [];
          for (const l of lines.filter((x) => !x.roomId)) {
            const roomId = await this.freeRoom(propertyId, l.roomTypeId, l.arrivalDate, l.departureDate, taken, [...readySet]);
            if (!roomId) continue;
            version = (await this.reservations.assignRoom(actor, reservationId, l.id, { version, roomId })).version;
            taken.push(roomId);
          }
          lines = (await this.arrivalLines(propertyId, id, bd)).filter((l) => l.reservationId === reservationId);
        }
        const ready = lines.filter((l) => l.room && readySet.has(l.room.hkStatus));
        if (!ready.length) throw new AppError(409, lines.some((l) => !l.room) ? 'ROOM_NOT_ASSIGNED' : 'ROOM_NOT_READY', undefined, undefined, { room: lines[0]?.room?.number ?? '', status: lines[0]?.room?.hkStatus ?? '' });
        const r = await this.stays.checkIn(actor, reservationId, { version, lineIds: ready.map((l) => l.id) });
        roomIds.push(...r.roomIds);
        results.push({ reservationId, number, ok: true, rooms: ready.map((l) => l.room!.number), pendingRooms: lines.length - ready.length, code: null, message: null });
      } catch (e) {
        if (!(e instanceof AppError) || e.status >= 500) throw e;
        results.push({ reservationId, number, ok: false, rooms: [], pendingRooms: 0, code: e.code, message: translate(e.code, language, e.params) ?? e.message });
      }
    }
    const ok = results.filter((r) => r.ok);
    return { checkedIn: ok.length, skipped: results.length - ok.length, rooms: ok.reduce((s, r) => s + r.rooms.length, 0), results, roomIds };
  }

  // ---------- Baca ----------
  private readonly include = {
    company: { select: { id: true, code: true, name: true } },
    ratePlan: { select: { id: true, code: true } },
  } as const;

  /** Room night block dan pick-up per grup (untuk daftar). */
  private async totals(groupIds: string[]) {
    if (!groupIds.length) return new Map<string, { blocked: number; picked: number }>();
    const statuses = [...ACTIVE_STATUSES];
    const blocked = await this.db.groupBlock.groupBy({ by: ['groupId'], where: { groupId: { in: groupIds } }, _sum: { rooms: true } });
    const picked = await this.db.$queryRaw<{ group_id: string; n: number }[]>`
      SELECT r.group_id, COALESCE(sum(rr.departure_date - rr.arrival_date), 0)::int AS n
        FROM reservations r JOIN reservation_rooms rr ON rr.reservation_id = r.id
       WHERE r.group_id = ANY(${groupIds}::uuid[]) AND rr.status::text = ANY(${statuses})
       GROUP BY r.group_id`;
    const map = new Map(groupIds.map((g) => [g, { blocked: 0, picked: 0 }]));
    for (const b of blocked) map.get(b.groupId)!.blocked = b._sum.rooms ?? 0;
    for (const p of picked) map.get(p.group_id)!.picked = p.n;
    return map;
  }

  private summary(g: Prisma.ReservationGroupGetPayload<{ include: GroupService['include'] }>, t: { blocked: number; picked: number } | undefined) {
    return {
      id: g.id,
      number: g.number,
      name: g.name,
      status: g.status,
      billing: g.billing,
      company: g.company,
      arrivalDate: fromDbDate(g.arrivalDate),
      departureDate: fromDbDate(g.departureDate),
      cutOffDate: fromDbDate(g.cutOffDate),
      ratePlan: g.ratePlan,
      blockedRoomNights: t?.blocked ?? 0,
      pickedUpRoomNights: t?.picked ?? 0,
      version: g.version,
    };
  }

  async list(propertyId: string, q: z.infer<typeof groupQuerySchema>) {
    const where: Prisma.ReservationGroupWhereInput = {
      propertyId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.companyId ? { companyId: q.companyId } : {}),
      ...(q.from ? { departureDate: { gt: toDbDate(q.from) } } : {}),
      ...(q.to ? { arrivalDate: { lte: toDbDate(q.to) } } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { name: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const rows = await this.db.reservationGroup.findMany({ where, include: this.include, orderBy: [{ arrivalDate: 'asc' }, { number: 'asc' }], skip: q.offset, take: q.limit });
    const total = await this.db.reservationGroup.count({ where });
    const totals = await this.totals(rows.map((r) => r.id));
    return { items: rows.map((r) => this.summary(r, totals.get(r.id))), total, limit: q.limit, offset: q.offset };
  }

  async view(propertyId: string, id: string) {
    const g = await this.db.reservationGroup.findFirst({ where: { id, propertyId }, include: { ...this.include, arAccount: { select: { id: true, code: true } } } });
    if (!g) throw new AppError(404, 'NOT_FOUND');
    const bd = await this.bd(propertyId);
    const blocks = await this.db.groupBlock.findMany({ where: { groupId: id }, include: { roomType: { select: { code: true, sortOrder: true } } } });
    blocks.sort((a, b) => a.roomType.sortOrder - b.roomType.sortOrder || a.roomType.code.localeCompare(b.roomType.code) || a.date.getTime() - b.date.getTime());
    const pickup = await this.pickup(this.db, id);
    const master = await this.db.folio.findFirst({ where: { groupId: id, type: 'MASTER' } });
    const counts = await this.db.reservation.groupBy({ by: ['status'], where: { groupId: id }, _count: { _all: true } });
    const totals = await this.totals([id]);
    return {
      ...this.summary(g, totals.get(id)),
      arAccount: g.arAccount,
      contactName: g.contactName,
      contactPhone: g.contactPhone,
      contactEmail: g.contactEmail,
      notes: g.notes,
      released: g.status !== 'CANCELLED' && fromDbDate(g.cutOffDate) < bd,
      cancelledAt: g.cancelledAt,
      cancelReason: g.cancelReason,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
      blocks: blocks.map((b) => {
        const date = fromDbDate(b.date);
        return { roomTypeId: b.roomTypeId, roomTypeCode: b.roomType.code, date, rooms: b.rooms, rate: b.rate === null ? null : fmt(b.rate), pickup: pickup.get(`${b.roomTypeId}|${date}`) ?? 0 };
      }),
      masterFolio: master ? { id: master.id, number: master.number, status: master.status, balance: fmt(await folioBalance(this.db, master.id)) } : null,
      reservations: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    };
  }
}

// ---------- Route ----------
export function groupRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new GroupService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const id = (req: Request) => idParamSchema.parse(req.params).id;
  const can = (req: Request, feature: 'group' | 'reservation', action: 'approve') => propertyOf(req).permissions.has(permissionKey(feature, action));
  const emit = (res: Response, req: Request, g: { id: string; version: number }) =>
    queueEvent(res, { type: 'group.updated', propertyId: propertyOf(req).propertyId, feature: 'group', payload: { id: g.id, version: g.version } });
  const reservationsChanged = (res: Response, req: Request, ids: string[]) => {
    for (const rid of ids) queueEvent(res, { type: 'reservation.updated', propertyId: propertyOf(req).propertyId, feature: 'reservation', payload: { id: rid } });
  };

  router.get('/', requirePermission('group', 'read'), async (req, res) => {
    res.json(await service.list(propertyOf(req).propertyId, groupQuerySchema.parse(req.query)));
  });
  router.get('/:id', requirePermission('group', 'read'), async (req, res) => {
    res.json(await service.view(propertyOf(req).propertyId, id(req)));
  });
  router.post('/', requirePermission('group', 'create'), async (req, res) => {
    const g = await service.create(actorInfo(req), createGroupSchema.parse(req.body));
    emit(res, req, g);
    res.status(201).json(g);
  });
  router.patch('/:id', requirePermission('group', 'update'), async (req, res) => {
    const g = await service.update(actorInfo(req), id(req), updateGroupSchema.parse(req.body));
    emit(res, req, g);
    res.json(g);
  });
  router.put('/:id/blocks', requirePermission('group', 'update'), async (req, res) => {
    const g = await service.putBlocks(actorInfo(req), id(req), putBlocksSchema.parse(req.body));
    emit(res, req, g);
    res.json(g);
  });
  router.post('/:id/rooming-list', requirePermission('group', 'update'), requirePermission('reservation', 'create'), async (req, res) => {
    const r = await service.roomingList(actorInfo(req), id(req), roomingListSchema.parse(req.body), can(req, 'reservation', 'approve'));
    queueEvent(res, { type: 'group.updated', propertyId: propertyOf(req).propertyId, feature: 'group', payload: { id: id(req) } });
    for (const c of r.reservations) queueEvent(res, { type: 'reservation.created', propertyId: propertyOf(req).propertyId, feature: 'reservation', payload: { id: c.id } });
    res.status(201).json(r);
  });
  router.post('/:id/master-folio', requirePermission('group', 'update'), requirePermission('folio', 'create'), async (req, res) => {
    const f = await service.createMasterFolio(actorInfo(req), id(req));
    queueEvent(res, { type: 'group.updated', propertyId: propertyOf(req).propertyId, feature: 'group', payload: { id: id(req) } });
    queueEvent(res, { type: 'folio.updated', propertyId: propertyOf(req).propertyId, feature: 'folio', payload: { id: f.id, reservationId: null } });
    res.status(201).json(f);
  });
  router.get('/:id/arrivals', requirePermission('group', 'read'), requirePermission('stay', 'read'), async (req, res) => {
    res.json(await service.arrivals(propertyOf(req).propertyId, id(req)));
  });
  router.post('/:id/check-in', requirePermission('stay', 'create'), async (req, res) => {
    const { roomIds, ...result } = await service.checkInMany(actorInfo(req), id(req), groupCheckInSchema.parse(req.body), resolveLanguage(req.headers['accept-language']));
    const propertyId = propertyOf(req).propertyId;
    queueEvent(res, { type: 'group.updated', propertyId, feature: 'group', payload: { id: id(req) } });
    reservationsChanged(res, req, result.results.filter((r) => r.ok).map((r) => r.reservationId));
    if (result.checkedIn) queueEvent(res, { type: 'stay.updated', propertyId, feature: 'stay', payload: { groupId: id(req) } });
    for (const roomId of roomIds) queueEvent(res, { type: 'room.updated', propertyId, feature: 'room', payload: { id: roomId } });
    res.json(result);
  });
  router.post('/:id/cancel', requirePermission('group', 'update'), async (req, res) => {
    const r = await service.cancel(actorInfo(req), id(req), cancelGroupSchema.parse(req.body), can(req, 'group', 'approve'));
    emit(res, req, r.group);
    reservationsChanged(res, req, r.reservationIds);
    res.json(r.group);
  });
  return router;
}

const tags = ['Groups'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const view = { description: 'Grup', content: jsonContent(groupViewSchema) };

export const groupPaths: ZodOpenApiPathsObject = {
  '/api/v1/groups': {
    get: {
      tags,
      summary: 'Daftar grup',
      requestParams: { ...header, query: groupQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(groupListSchema) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Buat grup + block kamar',
      description:
        'Block menahan kamar dari inventori umum sampai `cutOffDate`. Penambahan block dicek terhadap ketersediaan (kapasitas + batas overbooking). ' +
        'Butuh izin `group:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createGroupSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('NO_AVAILABILITY') },
    },
  },
  '/api/v1/groups/{id}': {
    get: {
      tags,
      summary: 'Detail grup: block, pick-up per tipe per malam, master folio, jumlah reservasi',
      requestParams: withId,
      responses: { '200': view, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
    patch: {
      tags,
      summary: 'Ubah grup',
      description: 'Status TENTATIVE ↔ DEFINITE. Tanggal baru harus tetap mencakup semua block. Butuh izin `group:update` dan `version` terakhir.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateGroupSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT, GROUP_CANCELLED, GROUP_BLOCK_OUTSIDE_DATES') },
    },
  },
  '/api/v1/groups/{id}/blocks': {
    put: {
      tags,
      summary: 'Ganti seluruh block grup',
      description: 'Baris 0 kamar dibuang. Block boleh lebih kecil dari pick-up (kelebihan memakai inventori umum). Butuh izin `group:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(putBlocksSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('NO_AVAILABILITY, VERSION_CONFLICT, GROUP_CANCELLED') },
    },
  },
  '/api/v1/groups/{id}/rooming-list': {
    post: {
      tags,
      summary: 'Impor rooming list → reservasi grup',
      description:
        'Semua baris disimpan atau tidak sama sekali. Status reservasi: CONFIRMED bila grup DEFINITE, TENTATIVE bila belum. ' +
        'Rate plan dari grup; harga per malam dari block bila diisi. Butuh izin `group:update` dan `reservation:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(roomingListSchema) },
      responses: { '201': { description: 'Reservasi dibuat', content: jsonContent(roomingListResultSchema) }, ...protectedErrors, '409': errorResponse('NO_AVAILABILITY, GROUP_CANCELLED') },
    },
  },
  '/api/v1/groups/{id}/master-folio': {
    post: {
      tags,
      summary: 'Buka master folio grup',
      description: 'Satu master folio per grup; tagihan bersama diposting lewat endpoint folio biasa. Butuh izin `group:update` dan `folio:create`.',
      requestParams: withId,
      responses: { '201': { description: 'Folio', content: jsonContent(folioViewSchema) }, ...protectedErrors, '409': errorResponse('MASTER_FOLIO_EXISTS, GROUP_CANCELLED') },
    },
  },
  '/api/v1/groups/{id}/arrivals': {
    get: {
      tags,
      summary: 'Kedatangan grup hari ini (untuk check-in sekaligus)',
      description: 'Kamar reservasi grup yang belum check-in dengan kedatangan s/d business date, beserta kendalanya. Butuh izin `group:read` dan `stay:read`.',
      requestParams: withId,
      responses: { '200': { description: 'Kedatangan', content: jsonContent(groupArrivalsSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
  },
  '/api/v1/groups/{id}/check-in': {
    post: {
      tags,
      summary: 'Check-in grup sekaligus',
      description:
        'Tiap reservasi diproses terpisah: yang gagal (identitas wajib, kamar belum siap, versi berubah) dilewati dengan alasannya, yang lain tetap check-in. ' +
        'Dengan `autoAssign`, kamar yang belum di-assign diisi kamar siap (VC/INS) tipe yang sama. Routing ke master folio dibuat seperti check-in biasa. Butuh izin `stay:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(groupCheckInSchema) },
      responses: { '200': { description: 'Hasil per reservasi', content: jsonContent(groupCheckInResultSchema) }, ...protectedErrors, '409': errorResponse('GROUP_CANCELLED') },
    },
  },
  '/api/v1/groups/{id}/cancel': {
    post: {
      tags,
      summary: 'Batalkan grup',
      description:
        'Semua reservasi grup yang belum check-in ikut batal dengan denda sesuai rate plan (bisa dihapus dengan `waivePenalty`, butuh `group:approve`). ' +
        'Ditolak bila ada tamu in-house atau master folio masih bersaldo; master folio bersaldo nol ditutup.',
      requestParams: withId,
      requestBody: { content: jsonContent(cancelGroupSchema) },
      responses: { '200': view, ...protectedErrors, '403': errorResponse('PENALTY_WAIVE_FORBIDDEN'), '409': errorResponse('GROUP_HAS_IN_HOUSE, FOLIO_BALANCE_NOT_ZERO, VERSION_CONFLICT') },
    },
  },
};
