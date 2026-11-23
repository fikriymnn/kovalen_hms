/**
 * Front desk: check-in (reservasi & walk-in), check-out, pindah kamar, ubah tanggal keluar,
 * daftar in-house / kedatangan / keberangkatan, dan posting room charge per malam.
 *
 * Aturan utama:
 *  - Check-in hanya di hari kedatangan (atau tamu terlambat yang belum no-show), kamar wajib siap (VC/INS)
 *  - Setiap kamar mendapat folio; deposit reservasi dipindah ke folio pertama (jurnal Dr Deposit Tamu / Cr Guest Ledger)
 *  - Check-out hanya bila semua folio kamar itu bersaldo nol; folio ditutup dengan nomor invoice
 *  - Status kamar ikut berubah: check-in → terisi, check-out / pindah → kosong kotor
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, idParamSchema, type ActorInfo } from '../../core/crud/crud.js';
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
import { assertAvailability, isDoubleBooking, lockRoomTypes, priceLines } from '../reservations/pricing.js';
import { reservationViewSchema } from '../reservations/reservations.schema.js';
import { ReservationService } from '../reservations/reservations.service.js';
import { assertRoomNotBlocked, readyStatuses, setHkSource } from '../housekeeping/room-state.js';
import { createFolio } from './folios.js';
import {
  changeDepartureSchema,
  checkInSchema,
  checkOutSchema,
  moveRoomSchema,
  roomChargeResultSchema,
  stayQuerySchema,
  staySchema,
  walkInSchema,
} from './front-desk.schema.js';
import { folioBalance, postFolioLine, routeFor } from './ledger.js';
import { addRoute, ensureMasterFolio, putRoutesSchema, routeViewSchema, RoutingService } from './routing.js';

type Tx = Prisma.TransactionClient;
const DONE = new Set(['CHECKED_OUT', 'CANCELLED', 'NO_SHOW']);

const audit = (tx: Tx, actor: ActorInfo, action: string, reservationId: string, after: object, extra: { before?: object; reason?: string } = {}) =>
  recordAudit(tx, {
    category: 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity: 'reservation',
    entityId: reservationId,
    after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
    ...(extra.before ? { before: extra.before as Prisma.InputJsonValue } : {}),
    ...(extra.reason ? { reason: extra.reason } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

async function bumpReservation(tx: Tx, actor: ActorInfo, id: string, version: number, data: Prisma.ReservationUncheckedUpdateManyInput = {}) {
  const r = await tx.reservation.updateMany({
    where: { id, propertyId: actor.property.propertyId, version },
    data: { ...data, version: { increment: 1 }, updatedBy: actor.userId },
  });
  if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
}

/** Status kamar dari front desk (check-in / check-out / pindah); kamar yang dikosongkan kehilangan flag harian. */
async function setRoomStatus(tx: Tx, roomId: string, hkStatus: 'OCCUPIED_CLEAN' | 'VACANT_DIRTY', userId: string) {
  await setHkSource(tx, 'FO');
  const reset = hkStatus === 'VACANT_DIRTY' ? { dnd: false, makeUpRoom: false, turndown: false } : {};
  await tx.room.update({ where: { id: roomId }, data: { hkStatus, ...reset, version: { increment: 1 }, updatedBy: userId } });
}

export class StayService {
  private readonly reservations: ReservationService;
  constructor(private readonly db: Db) {
    this.reservations = new ReservationService(db);
  }

  // ---------- Daftar ----------
  async list(propertyId: string, view: z.infer<typeof stayQuerySchema>['view']) {
    const bd = toDbDate((await getBusinessDate(this.db, propertyId)).businessDate);
    const where: Prisma.ReservationRoomWhereInput =
      view === 'in_house'
        ? { propertyId, status: 'CHECKED_IN' }
        : view === 'arrivals'
          ? { propertyId, arrivalDate: { lte: bd }, departureDate: { gt: bd }, status: { in: ['TENTATIVE', 'CONFIRMED', 'GUARANTEED'] } }
          : { propertyId, status: 'CHECKED_IN', departureDate: { lte: bd } };
    const rows = await this.db.reservationRoom.findMany({
      where,
      orderBy: [{ departureDate: 'asc' }, { lineNo: 'asc' }],
      include: {
        reservation: { select: { id: true, number: true, status: true, source: true, version: true, guest: { select: { id: true, fullName: true, isVip: true, idNumber: true } } } },
        roomType: { select: { id: true, code: true } },
        room: { select: { id: true, number: true, hkStatus: true } },
        folios: { orderBy: { number: 'asc' }, select: { id: true, number: true, name: true, status: true } },
      },
    });
    const folioIds = rows.flatMap((r) => r.folios.map((f) => f.id));
    const sums = folioIds.length ? await this.db.folioLine.groupBy({ by: ['folioId'], where: { folioId: { in: folioIds } }, _sum: { amount: true } }) : [];
    const bal = new Map(sums.map((s) => [s.folioId, new Decimal(s._sum.amount ?? 0)]));
    return rows
      .map((r) => {
        const folios = r.folios.map((f) => ({ ...f, balance: fmt(bal.get(f.id) ?? ZERO) }));
        return {
          id: r.id,
          lineNo: r.lineNo,
          status: r.status,
          reservation: { id: r.reservation.id, number: r.reservation.number, status: r.reservation.status, source: r.reservation.source, version: r.reservation.version },
          guest: r.reservation.guest,
          guestName: r.guestName,
          roomType: r.roomType,
          room: r.room,
          arrivalDate: fromDbDate(r.arrivalDate),
          departureDate: fromDbDate(r.departureDate),
          adults: r.adults,
          children: r.children,
          checkedInAt: r.checkedInAt,
          checkedOutAt: r.checkedOutAt,
          balance: fmt(r.folios.reduce((s, f) => s.plus(bal.get(f.id) ?? ZERO), ZERO)),
          folios,
        };
      })
      .sort((a, b) => (a.room?.number ?? '').localeCompare(b.room?.number ?? '', 'en', { numeric: true }));
  }

  // ---------- Check-in ----------
  async checkIn(actor: ActorInfo, reservationId: string, body: z.infer<typeof checkInSchema>) {
    const { propertyId, organizationId } = actor.property;
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const r = await this.db.reservation.findFirst({
      where: { id: reservationId, propertyId },
      include: { guest: true, rooms: { orderBy: { lineNo: 'asc' }, include: { room: true } } },
    });
    if (!r) throw new AppError(404, 'NOT_FOUND');
    const company = r.companyId ? await this.db.company.findUnique({ where: { id: r.companyId }, select: { name: true } }) : null;
    const group = r.groupId ? await this.db.reservationGroup.findUnique({ where: { id: r.groupId }, select: { id: true, name: true, companyId: true, billing: true } }) : null;
    if (!['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN'].includes(r.status)) {
      throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status: r.status }, { status: r.status });
    }
    const pending = r.rooms.filter((l) => ['TENTATIVE', 'CONFIRMED', 'GUARANTEED'].includes(l.status));
    const lines = body.lineIds ? pending.filter((l) => body.lineIds!.includes(l.id)) : pending.filter((l) => l.roomId);
    if (body.lineIds && lines.length !== body.lineIds.length) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'lineIds' });
    if (!lines.length) throw new AppError(409, 'ROOM_NOT_ASSIGNED');

    const ready = await readyStatuses(this.db, propertyId);
    for (const l of lines) {
      if (fromDbDate(l.arrivalDate) > bd) throw new AppError(409, 'ARRIVAL_NOT_TODAY', undefined, { line: l.lineNo }, { date: fromDbDate(l.arrivalDate) });
      if (fromDbDate(l.departureDate) <= bd) throw new AppError(409, 'STAY_ALREADY_ENDED', undefined, { line: l.lineNo });
      if (!l.room) throw new AppError(409, 'ROOM_NOT_ASSIGNED', undefined, { line: l.lineNo });
      if (!ready.has(l.room.hkStatus)) throw new AppError(409, 'ROOM_NOT_READY', undefined, { line: l.lineNo }, { room: l.room.number, status: l.room.hkStatus });
      await assertRoomNotBlocked(this.db, l.room, bd, fromDbDate(l.departureDate), { line: l.lineNo });
    }

    const idNumber = body.guestId?.idNumber ?? r.guest.idNumber;
    if (!idNumber && (await getSetting(this.db, propertyId, SETTINGS.requireGuestIdOnCheckIn))) throw new AppError(409, 'GUEST_ID_REQUIRED');
    const depositApp = await this.db.transactionCode.findFirst({ where: { propertyId, code: 'DEPAPP', isActive: true } });
    const deposits = await this.db.reservationDeposit.findMany({ where: { reservationId, propertyId }, orderBy: { createdAt: 'asc' } });
    const applied = new Set(
      (await this.db.folioLine.findMany({ where: { reservationDepositId: { in: deposits.map((d) => d.id) } }, select: { reservationDepositId: true } })).map((x) => x.reservationDepositId),
    );
    const toApply = deposits.filter((d) => !applied.has(d.id));
    if (toApply.length && !depositApp) throw new AppError(409, 'TRANSACTION_CODE_INVALID', undefined, { code: 'DEPAPP' }, { code: 'DEPAPP' });

    await this.db.$transaction(async (tx) => {
      await bumpReservation(tx, actor, reservationId, body.version, { status: 'CHECKED_IN', ...(r.confirmedAt ? {} : { confirmedAt: new Date() }) });
      if (body.guestId) {
        await tx.guest.updateMany({
          where: { id: r.guestId, organizationId },
          data: { idType: body.guestId.idType, idNumber: body.guestId.idNumber, ...(body.guestId.nationality ? { nationality: body.guestId.nationality } : {}), version: { increment: 1 }, updatedBy: actor.userId },
        });
      }
      const folios: string[] = [];
      for (const l of lines) {
        await tx.reservationRoom.update({ where: { id: l.id }, data: { status: 'CHECKED_IN', checkedInAt: new Date(), checkedInBy: actor.userId } });
        await setRoomStatus(tx, l.roomId!, 'OCCUPIED_CLEAN', actor.userId);
        const f = await createFolio(tx, actor, { reservationId, reservationRoomId: l.id, guestId: r.guestId, name: l.guestName ?? r.guest.fullName });
        folios.push(f.id);
        // routing otomatis: billing reservasi ke folio perusahaan, atau billing grup ke master folio
        if (r.billing !== 'GUEST_PAYS' && company) {
          const cf = await createFolio(tx, actor, { reservationId, reservationRoomId: l.id, guestId: r.guestId, name: company.name, companyId: r.companyId });
          await addRoute(tx, actor, l.id, cf.id, r.billing === 'ROOM_TO_COMPANY' ? 'ROOM' : 'ALL');
        } else if (group && group.billing !== 'GUEST_PAYS') {
          const masterId = await ensureMasterFolio(tx, actor, group);
          await addRoute(tx, actor, l.id, masterId, group.billing === 'ROOM_TO_MASTER' ? 'ROOM' : 'ALL');
        }
      }
      for (const d of toApply) {
        await postFolioLine(tx, {
          folioId: folios[0]!,
          propertyId,
          businessDate: bd,
          kind: 'PAYMENT',
          code: depositApp!,
          inputAmount: d.amount,
          description: `Deposit ${d.number}`,
          actor,
          reservationDepositId: d.id,
          reference: d.number,
        });
      }
      await audit(tx, actor, 'reservation.check_in', reservationId, {
        rooms: lines.map((l) => ({ line: l.lineNo, room: l.room!.number })),
        ...(toApply.length ? { depositsApplied: toApply.map((d) => d.number) } : {}),
      });
    });
    return { reservation: await this.reservations.view(propertyId, reservationId), roomIds: lines.map((l) => l.roomId!) };
  }

  /** Walk-in: buat reservasi lalu langsung check-in. Syarat check-in dicek dulu supaya tidak meninggalkan reservasi setengah jadi. */
  async walkIn(actor: ActorInfo, body: z.infer<typeof walkInSchema>, canOverride: boolean) {
    const propertyId = actor.property.propertyId;
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const ready = await readyStatuses(this.db, propertyId);
    for (const [i, line] of body.rooms.entries()) {
      if (line.arrivalDate !== bd) throw new AppError(409, 'ARRIVAL_NOT_TODAY', undefined, { line: i + 1 }, { date: line.arrivalDate });
      const room = await this.db.room.findFirst({ where: { id: line.roomId!, propertyId, isActive: true }, select: { number: true, hkStatus: true } });
      if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { line: i + 1, field: 'roomId' });
      if (!ready.has(room.hkStatus)) throw new AppError(409, 'ROOM_NOT_READY', undefined, { line: i + 1 }, { room: room.number, status: room.hkStatus });
    }
    const hasId = body.guest ? Boolean(body.guest.idNumber) : Boolean((await this.db.guest.findFirst({ where: { id: body.guestId! }, select: { idNumber: true } }))?.idNumber);
    if (!hasId && (await getSetting(this.db, propertyId, SETTINGS.requireGuestIdOnCheckIn))) throw new AppError(409, 'GUEST_ID_REQUIRED');

    const created = await this.reservations.create(
      actor,
      {
        ...(body.guestId ? { guestId: body.guestId } : { guest: body.guest! }),
        status: 'CONFIRMED',
        source: 'WALK_IN',
        billing: 'GUEST_PAYS',
        notes: body.notes ?? null,
        specialRequests: body.specialRequests ?? null,
        rooms: body.rooms,
      },
      canOverride,
    );
    return this.checkIn(actor, created.id, { version: created.version });
  }

  // ---------- Check-out ----------
  private async inHouseLine(propertyId: string, lineId: string) {
    const line = await this.db.reservationRoom.findFirst({
      where: { id: lineId, propertyId },
      include: { reservation: { select: { id: true, number: true, version: true } }, room: { select: { id: true, number: true } } },
    });
    if (!line) throw new AppError(404, 'NOT_FOUND');
    if (line.status !== 'CHECKED_IN') throw new AppError(409, 'STAY_NOT_IN_HOUSE');
    return line;
  }

  async checkOut(actor: ActorInfo, lineId: string, version: number) {
    const propertyId = actor.property.propertyId;
    const line = await this.inHouseLine(propertyId, lineId);
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const folios = await this.db.folio.findMany({ where: { reservationRoomId: lineId, status: 'OPEN' }, orderBy: { number: 'asc' } });
    for (const f of folios) {
      const bal = await folioBalance(this.db, f.id);
      if (!bal.isZero()) throw new AppError(409, 'FOLIO_BALANCE_NOT_ZERO', undefined, { folioId: f.id, balance: fmt(bal) }, { folio: f.number, balance: fmt(bal) });
    }
    const arrival = fromDbDate(line.arrivalDate);
    const plannedDeparture = fromDbDate(line.departureDate);
    // keluar lebih awal: tanggal keluar dimajukan, malam yang belum diposting dilepas
    const departure = bd < plannedDeparture ? (bd > arrival ? bd : addDays(arrival, 1)) : plannedDeparture;

    await this.db.$transaction(async (tx) => {
      await bumpReservation(tx, actor, line.reservationId, version);
      for (const f of folios) {
        const hasLines = await tx.folioLine.count({ where: { folioId: f.id } });
        const invoice = hasLines ? (await nextDocumentNumber(tx, propertyId, 'INVOICE')).number : null;
        await tx.folio.update({ where: { id: f.id }, data: { status: 'CLOSED', invoiceNumber: invoice, closedAt: new Date(), closedBy: actor.userId, version: { increment: 1 } } });
      }
      if (departure !== plannedDeparture) {
        await tx.reservationNight.deleteMany({ where: { reservationRoomId: lineId, date: { gte: toDbDate(departure) } } });
      }
      await tx.reservationRoom.update({
        where: { id: lineId },
        data: { status: 'CHECKED_OUT', checkedOutAt: new Date(), checkedOutBy: actor.userId, departureDate: toDbDate(departure) },
      });
      if (line.roomId) await setRoomStatus(tx, line.roomId, 'VACANT_DIRTY', actor.userId);
      const others = await tx.reservationRoom.findMany({ where: { reservationId: line.reservationId }, select: { status: true } });
      if (others.every((o) => DONE.has(o.status))) await tx.reservation.update({ where: { id: line.reservationId }, data: { status: 'CHECKED_OUT' } });
      await this.syncHeaderDates(tx, line.reservationId);
      await audit(tx, actor, 'reservation.check_out', line.reservationId, {
        line: line.lineNo,
        room: line.room?.number ?? null,
        ...(departure !== plannedDeparture ? { earlyDeparture: departure } : {}),
      });
    });
    return { reservation: await this.reservations.view(propertyId, line.reservationId), roomIds: line.roomId ? [line.roomId] : [] };
  }

  private async syncHeaderDates(tx: Tx, reservationId: string) {
    const agg = await tx.reservationRoom.aggregate({ where: { reservationId }, _min: { arrivalDate: true }, _max: { departureDate: true } });
    if (agg._min.arrivalDate && agg._max.departureDate) {
      await tx.reservation.update({ where: { id: reservationId }, data: { arrivalDate: agg._min.arrivalDate, departureDate: agg._max.departureDate } });
    }
  }

  // ---------- Pindah kamar ----------
  async move(actor: ActorInfo, lineId: string, body: z.infer<typeof moveRoomSchema>) {
    const propertyId = actor.property.propertyId;
    const line = await this.inHouseLine(propertyId, lineId);
    if (line.roomId === body.roomId) throw new AppError(400, 'ROOM_SAME');
    const room = await this.db.room.findFirst({ where: { id: body.roomId, propertyId, isActive: true }, select: { id: true, number: true, hkStatus: true, roomTypeId: true } });
    if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomId' });
    if (!(await readyStatuses(this.db, propertyId)).has(room.hkStatus)) throw new AppError(409, 'ROOM_NOT_READY', undefined, undefined, { room: room.number, status: room.hkStatus });
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    await assertRoomNotBlocked(this.db, room, bd, fromDbDate(line.departureDate));
    try {
      await this.db.$transaction(async (tx) => {
        await bumpReservation(tx, actor, line.reservationId, body.version);
        await tx.reservationRoom.update({ where: { id: lineId }, data: { roomId: room.id, roomTypeId: room.roomTypeId } });
        if (line.roomId) await setRoomStatus(tx, line.roomId, 'VACANT_DIRTY', actor.userId);
        await setRoomStatus(tx, room.id, 'OCCUPIED_CLEAN', actor.userId);
        await audit(tx, actor, 'reservation.move_room', line.reservationId, { line: line.lineNo, from: line.room?.number ?? null, to: room.number }, { reason: body.reason });
      });
    } catch (err) {
      if (isDoubleBooking(err)) throw new AppError(409, 'ROOM_ALREADY_BOOKED');
      throw err;
    }
    return { reservation: await this.reservations.view(propertyId, line.reservationId), roomIds: [line.roomId, room.id].filter((x): x is string => Boolean(x)) };
  }

  // ---------- Ubah tanggal keluar ----------
  async changeDeparture(actor: ActorInfo, lineId: string, body: z.infer<typeof changeDepartureSchema>) {
    const propertyId = actor.property.propertyId;
    const line = await this.inHouseLine(propertyId, lineId);
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const arrival = fromDbDate(line.arrivalDate);
    const current = fromDbDate(line.departureDate);
    const next = body.departureDate;
    if (next === current) throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'departureDate', message: 'Sama dengan tanggal sekarang' }]);
    if (next <= arrival || next < bd) throw new AppError(400, 'DEPARTURE_INVALID', undefined, undefined, { businessDate: bd });

    if (next > current) {
      const weekendNights = await getSetting(this.db, propertyId, SETTINGS.weekendNights);
      const lastNight = await this.db.reservationNight.findFirst({ where: { reservationRoomId: lineId }, orderBy: { date: 'desc' } });
      const priced = await priceLines(
        this.db,
        propertyId,
        [
          {
            roomTypeId: line.roomTypeId,
            ratePlanId: line.ratePlanId,
            arrivalDate: current,
            departureDate: next,
            adults: line.adults,
            children: line.children,
            // harga manual ikut diperpanjang dengan harga malam terakhir
            ...(line.rateOverride && lastNight
              ? { nights: Array.from({ length: 400 }, (_, i) => addDays(current, i)).filter((d) => d < next).map((date) => ({ date, amount: fmt(lastNight.amount) })) }
              : {}),
          },
        ],
        {
          businessDate: bd,
          weekendNights,
          canOverride: true,
          companyId: (await this.db.reservation.findUniqueOrThrow({ where: { id: line.reservationId }, select: { companyId: true } })).companyId,
        },
      );
      if (line.room) await assertRoomNotBlocked(this.db, line.room, current, next);
      const overbookingLimit = await getSetting(this.db, propertyId, SETTINGS.overbookingLimit);
      const roomType = await this.db.roomType.findUniqueOrThrow({ where: { id: line.roomTypeId }, select: { code: true } });
      try {
        await this.db.$transaction(async (tx) => {
          await bumpReservation(tx, actor, line.reservationId, body.version);
          await lockRoomTypes(tx, propertyId, [line.roomTypeId]);
          const { groupId } = await tx.reservation.findUniqueOrThrow({ where: { id: line.reservationId }, select: { groupId: true } });
          await assertAvailability(
            tx,
            propertyId,
            [{ lineNo: line.lineNo, roomTypeId: line.roomTypeId, roomTypeCode: roomType.code, arrivalDate: current, departureDate: next, groupId }],
            { overbookingLimit, businessDate: bd },
          );
          await tx.reservationRoom.update({ where: { id: lineId }, data: { departureDate: toDbDate(next) } });
          await tx.reservationNight.createMany({ data: priced[0]!.nights.map((n) => ({ reservationRoomId: lineId, date: toDbDate(n.date), amount: n.amount })) });
          await this.syncHeaderDates(tx, line.reservationId);
          await audit(tx, actor, 'reservation.extend', line.reservationId, { line: line.lineNo, departureDate: next }, { before: { departureDate: current } });
        });
      } catch (err) {
        if (isDoubleBooking(err)) throw new AppError(409, 'ROOM_ALREADY_BOOKED');
        throw err;
      }
    } else {
      const posted = await this.db.folioLine.count({ where: { reservationRoomId: lineId, nightDate: { gte: toDbDate(next) } } });
      if (posted) throw new AppError(409, 'NIGHT_ALREADY_POSTED');
      await this.db.$transaction(async (tx) => {
        await bumpReservation(tx, actor, line.reservationId, body.version);
        await tx.reservationNight.deleteMany({ where: { reservationRoomId: lineId, date: { gte: toDbDate(next) } } });
        await tx.reservationRoom.update({ where: { id: lineId }, data: { departureDate: toDbDate(next) } });
        await this.syncHeaderDates(tx, line.reservationId);
        await audit(tx, actor, 'reservation.shorten', line.reservationId, { line: line.lineNo, departureDate: next }, { before: { departureDate: current } });
      });
    }
    return { reservation: await this.reservations.view(propertyId, line.reservationId), roomIds: [] };
  }

  // ---------- Room charge ----------
  /**
   * Posting harga kamar malam ini (business date) ke folio pertama setiap kamar in-house.
   * Aman diulang: satu malam hanya diposting sekali per kamar. Nanti dipanggil otomatis oleh night audit.
   */
  async postRoomCharges(actor: ActorInfo) {
    const propertyId = actor.property.propertyId;
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const nights = await this.db.reservationNight.findMany({
      where: { date: toDbDate(bd), reservationRoom: { propertyId, status: 'CHECKED_IN' } },
      include: {
        reservationRoom: {
          select: {
            id: true,
            reservationId: true,
            ratePlan: { select: { code: true, transactionCodeId: true } },
            room: { select: { number: true } },
            folios: { where: { status: 'OPEN' }, orderBy: { number: 'asc' }, take: 1, select: { id: true } },
          },
        },
      },
    });
    let posted = 0;
    let skipped = 0;
    let total = ZERO;
    for (const n of nights) {
      const line = n.reservationRoom;
      const folio = line.folios[0];
      const done = await this.db.folioLine.findFirst({ where: { reservationRoomId: line.id, nightDate: n.date }, select: { id: true } });
      if (!folio || done || n.amount.isZero()) {
        skipped++;
        continue;
      }
      const code = await this.db.transactionCode.findUniqueOrThrow({ where: { id: line.ratePlan.transactionCodeId }, select: { id: true, code: true, group: true } });
      const target = await routeFor(this.db, line.id, folio.id, code);
      const r = await this.db.$transaction(async (tx) =>
        postFolioLine(tx, {
          folioId: target?.id ?? folio.id,
          propertyId,
          businessDate: bd,
          kind: 'CHARGE',
          code,
          inputAmount: n.amount,
          description: `Room charge ${line.room?.number ?? ''} · ${line.ratePlan.code}`.trim(),
          actor,
          reservationRoomId: line.id,
          nightDate: bd,
          sourceId: folio.id,
        }),
      );
      posted++;
      total = total.plus(r.total);
    }
    return { businessDate: bd, posted, total: fmt(total), skipped };
  }
}

// ---------- Route ----------
function emit(res: Response, req: Request, result: { reservation: { id: string; version: number; status: string }; roomIds: string[] }) {
  const propertyId = propertyOf(req).propertyId;
  queueEvent(res, { type: 'reservation.updated', propertyId, feature: 'reservation', payload: { id: result.reservation.id, version: result.reservation.version, status: result.reservation.status } });
  queueEvent(res, { type: 'stay.updated', propertyId, feature: 'stay', payload: { reservationId: result.reservation.id } });
  for (const roomId of result.roomIds) queueEvent(res, { type: 'room.updated', propertyId, feature: 'room', payload: { id: roomId } });
}

const can = (req: Request, p: string) => propertyOf(req).permissions.has(p);

export function stayRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new StayService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/', requirePermission('stay', 'read'), async (req, res) => {
    res.json(await service.list(propertyOf(req).propertyId, stayQuerySchema.parse(req.query).view));
  });
  router.post('/walk-in', requirePermission('stay', 'create'), requirePermission('reservation', 'create'), async (req, res) => {
    const r = await service.walkIn(actorInfo(req), walkInSchema.parse(req.body), can(req, 'reservation:approve'));
    emit(res, req, r);
    res.status(201).json(r.reservation);
  });
  router.post('/room-charges', requirePermission('business_date', 'update'), async (req, res) => {
    const r = await service.postRoomCharges(actorInfo(req));
    queueEvent(res, { type: 'folio.updated', propertyId: propertyOf(req).propertyId, feature: 'folio', payload: { roomCharges: r.posted } });
    res.json(r);
  });
  router.post('/:id/check-out', requirePermission('stay', 'update'), async (req, res) => {
    const r = await service.checkOut(actorInfo(req), idParamSchema.parse(req.params).id, checkOutSchema.parse(req.body).version);
    emit(res, req, r);
    res.json(r.reservation);
  });
  router.post('/:id/move', requirePermission('stay', 'update'), async (req, res) => {
    const r = await service.move(actorInfo(req), idParamSchema.parse(req.params).id, moveRoomSchema.parse(req.body));
    emit(res, req, r);
    res.json(r.reservation);
  });
  router.post('/:id/departure', requirePermission('stay', 'update'), async (req, res) => {
    const r = await service.changeDeparture(actorInfo(req), idParamSchema.parse(req.params).id, changeDepartureSchema.parse(req.body));
    emit(res, req, r);
    res.json(r.reservation);
  });
  const routing = new RoutingService(db);
  router.get('/:id/routes', requirePermission('folio', 'read'), async (req, res) => {
    res.json(await routing.list(propertyOf(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.put('/:id/routes', requirePermission('folio', 'update'), async (req, res) => {
    const id = idParamSchema.parse(req.params).id;
    const routes = await routing.put(actorInfo(req), id, putRoutesSchema.parse(req.body));
    queueEvent(res, { type: 'stay.updated', propertyId: propertyOf(req).propertyId, feature: 'stay', payload: { lineId: id } });
    queueEvent(res, { type: 'reservation.updated', propertyId: propertyOf(req).propertyId, feature: 'reservation', payload: {} });
    res.json(routes);
  });
  return router;
}

/** POST /reservations/:id/check-in dipasang di router reservasi */
export function checkInRoute(db: Db): Router {
  const service = new StayService(db);
  const router = Router({ mergeParams: true });
  router.post('/:id/check-in', requirePermission('stay', 'create'), async (req, res) => {
    const r = await service.checkIn(actorInfo(req), idParamSchema.parse(req.params).id, checkInSchema.parse(req.body));
    emit(res, req, r);
    res.json(r.reservation);
  });
  return router;
}

const tags = ['Front Desk'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const view = { description: 'Reservasi', content: jsonContent(reservationViewSchema) };

export const stayPaths: ZodOpenApiPathsObject = {
  '/api/v1/stays': {
    get: {
      tags,
      summary: 'In-house, kedatangan, keberangkatan',
      description: '`in_house` = sedang menginap; `arrivals` = belum check-in dan seharusnya datang hari ini; `departures` = seharusnya check-out hari ini (atau lewat).',
      requestParams: { ...header, query: stayQuerySchema },
      responses: { '200': { description: 'Kamar', content: jsonContent(z.array(staySchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/reservations/{id}/check-in': {
    post: {
      tags,
      summary: 'Check-in reservasi',
      description:
        'Kamar wajib sudah di-assign dan siap (VC/INS). Tiap kamar mendapat folio; deposit dipindah ke folio pertama. ' +
        'Identitas tamu wajib bila setting `frontOffice.requireGuestIdOnCheckIn` aktif. Butuh izin `stay:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(checkInSchema) },
      responses: {
        '200': view,
        ...protectedErrors,
        '409': errorResponse('ARRIVAL_NOT_TODAY, ROOM_NOT_ASSIGNED, ROOM_NOT_READY, GUEST_ID_REQUIRED, RESERVATION_STATUS_INVALID, VERSION_CONFLICT'),
      },
    },
  },
  '/api/v1/stays/walk-in': {
    post: {
      tags,
      summary: 'Walk-in (reservasi + check-in sekaligus)',
      description: 'Setiap kamar wajib dipilih (`roomId`) dan tiba hari ini. Butuh izin `stay:create` dan `reservation:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(walkInSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('ROOM_NOT_READY, NO_AVAILABILITY, GUEST_ID_REQUIRED') },
    },
  },
  '/api/v1/stays/{id}/check-out': {
    post: {
      tags,
      summary: 'Check-out kamar',
      description: 'Semua folio kamar harus bersaldo nol; folio ditutup dengan nomor invoice dan kamar menjadi kosong kotor. Keluar lebih awal: malam sisa dilepas.',
      requestParams: withId,
      requestBody: { content: jsonContent(checkOutSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('FOLIO_BALANCE_NOT_ZERO, STAY_NOT_IN_HOUSE, VERSION_CONFLICT') },
    },
  },
  '/api/v1/stays/{id}/move': {
    post: {
      tags,
      summary: 'Pindah kamar',
      description: 'Kamar baru harus siap. Kamar lama menjadi kosong kotor. Harga tidak berubah.',
      requestParams: withId,
      requestBody: { content: jsonContent(moveRoomSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('ROOM_NOT_READY, ROOM_ALREADY_BOOKED') },
    },
  },
  '/api/v1/stays/{id}/departure': {
    post: {
      tags,
      summary: 'Perpanjang / persingkat menginap',
      description: 'Perpanjang: cek ketersediaan dan harga malam tambahan dari rate plan. Persingkat: malam yang sudah diposting tidak bisa dilepas.',
      requestParams: withId,
      requestBody: { content: jsonContent(changeDepartureSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('NO_AVAILABILITY, ROOM_ALREADY_BOOKED, NIGHT_ALREADY_POSTED') },
    },
  },
  '/api/v1/stays/{id}/routes': {
    get: {
      tags,
      summary: 'Routing instruction kamar',
      description: '`id` = baris kamar reservasi. Route aktif berurutan sesuai prioritas. Butuh izin `folio:read`.',
      requestParams: withId,
      responses: { '200': { description: 'Routing', content: jsonContent(z.array(routeViewSchema)) }, ...protectedErrors },
    },
    put: {
      tags,
      summary: 'Ganti routing instruction kamar',
      description:
        'Tagihan kamar ini yang cocok (ROOM / semua / kode tertentu) otomatis diposting ke folio tujuan: master folio, folio perusahaan atau folio kamar lain. ' +
        'Berlaku untuk tagihan manual, room charge dan night audit. Butuh izin `folio:update` dan `version` reservasi.',
      requestParams: withId,
      requestBody: { content: jsonContent(putRoutesSchema) },
      responses: { '200': { description: 'Routing', content: jsonContent(z.array(routeViewSchema)) }, ...protectedErrors, '409': errorResponse('FOLIO_CLOSED, VERSION_CONFLICT') },
    },
  },
  '/api/v1/stays/room-charges': {
    post: {
      tags,
      summary: 'Posting room charge malam ini',
      description: 'Harga kamar business date diposting ke folio pertama tiap kamar in-house. Aman diulang. Nanti dijalankan otomatis oleh night audit. Butuh izin `business_date:update`.',
      requestParams: header,
      responses: { '200': { description: 'Hasil', content: jsonContent(roomChargeResultSchema) }, ...protectedErrors },
    },
  },
};
