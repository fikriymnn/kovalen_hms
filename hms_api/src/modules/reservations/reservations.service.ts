/**
 * Reservasi: buat, ubah (harga dihitung ulang), konfirmasi, batal (denda sesuai kebijakan),
 * assign kamar, deposit (jurnal otomatis) dan riwayat.
 *
 * Pengaman overbooking/kamar dobel berlapis:
 *  1. advisory lock per tipe kamar → penyimpanan bersamaan untuk tipe yang sama diproses bergiliran
 *  2. cek ketersediaan per malam (kapasitas + batas overbooking) di dalam lock
 *  3. exclusion constraint database: satu kamar tidak bisa dipakai dua reservasi aktif yang tumpang tindih
 */
import type { PropertyContext } from '../../core/auth/access.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import type { ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { postTransaction } from '../../core/posting/posting.service.js';
import { postFolioLine, shiftFor } from '../front-desk/ledger.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import { assertRoomNotBlocked } from '../housekeeping/room-state.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  assertAvailability,
  cancellationPenalty,
  depositRequired,
  isDoubleBooking,
  lockRoomTypes,
  nightsBetween,
  presentTotals,
  priceLines,
  sumTotals,
  TaxCalculator,
  type PricedLine,
  type StayTotals,
} from './pricing.js';
import {
  OPEN_STATUSES,
  type CreateGuestBody,
  type CreateReservationBody,
  type ReservationLineInput,
  type UpdateReservationBody,
} from './reservations.schema.js';
import type { z } from 'zod';
import type { cancelSchema, depositSchema, reservationListQuerySchema } from './reservations.schema.js';

type Tx = Prisma.TransactionClient;
type ReservationStatus = 'TENTATIVE' | 'CONFIRMED' | 'GUARANTEED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'NO_SHOW';

const isOpen = (status: string) => (OPEN_STATUSES as readonly string[]).includes(status);

const audit = (tx: Tx, actor: ActorInfo, action: string, entityId: string, after: object, extra: { before?: object; reason?: string } = {}) =>
  recordAudit(tx, {
    category: 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity: 'reservation',
    entityId,
    after: after as Prisma.InputJsonValue,
    ...(extra.before ? { before: extra.before as Prisma.InputJsonValue } : {}),
    ...(extra.reason ? { reason: extra.reason } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

type GuestFields<T> = Omit<T, 'birthDate'> & { birthDate?: Date | null };

/** Ubah body profil tamu ke kolom database (tanggal lahir → DATE). */
export function guestData<T extends Partial<CreateGuestBody>>(body: T): GuestFields<T> {
  const { birthDate, ...rest } = body;
  return { ...rest, ...(birthDate !== undefined ? { birthDate: birthDate === null ? null : toDbDate(birthDate) } : {}) } as GuestFields<T>;
}

const lineSummary = (p: PricedLine) => ({
  line: p.lineNo,
  roomType: p.roomType.code,
  ratePlan: p.ratePlan.code,
  arrival: p.input.arrivalDate,
  departure: p.input.departureDate,
  adults: p.input.adults,
  children: p.input.children,
  roomId: p.input.roomId ?? null,
  total: fmt(p.totals.total),
  ...(p.rateOverride ? { rateOverride: true } : {}),
});

export class ReservationService {
  constructor(private readonly db: Db) {}

  private async pricingContext(propertyId: string, canOverride: boolean) {
    const bd = await getBusinessDate(this.db, propertyId);
    const weekendNights = await getSetting(this.db, propertyId, SETTINGS.weekendNights);
    return { businessDate: bd.businessDate, weekendNights, canOverride };
  }

  // ---------- Harga ----------
  async quote(property: PropertyContext, lines: ReservationLineInput[], canOverride: boolean, groupId?: string, companyId?: string) {
    const opts = await this.pricingContext(property.propertyId, canOverride);
    const group = groupId ? await this.groupContext(property.propertyId, groupId) : undefined;
    const priced = await priceLines(this.db, property.propertyId, lines, {
      ...opts,
      ...(group ? { groupRates: group.rates } : {}),
      companyId: companyId ?? group?.group.companyId ?? null,
    });
    const total = sumTotals(priced.map((p) => p.totals));
    const calc = new TaxCalculator(this.db);
    return {
      lines: priced.map((p) => ({
        lineNo: p.lineNo,
        roomTypeId: p.roomType.id,
        ratePlanId: p.ratePlan.id,
        arrivalDate: p.input.arrivalDate,
        departureDate: p.input.departureDate,
        nights: p.nights.map((n) => ({ date: n.date, amount: fmt(n.amount) })),
        rateOverride: p.rateOverride,
        ...presentTotals(p.totals),
        depositRequired: fmt(p.depositRequired),
      })),
      ...presentTotals(total),
      depositRequired: fmt(priced.reduce((s, p) => s.plus(p.depositRequired), ZERO)),
      priceIncludesTax: await calc.priceIncludesTax(priced[0]!.ratePlan.transactionCodeId),
    };
  }

  // ---------- Validasi ----------
  private async assertGuest(tx: Tx | Db, organizationId: string, guestId: string) {
    const guest = await tx.guest.findFirst({ where: { id: guestId, organizationId, isActive: true }, select: { id: true } });
    if (!guest) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'guestId' });
  }

  private async assertRooms(tx: Tx, propertyId: string, priced: PricedLine[]) {
    // kamar yang sama boleh dipakai dua baris bila malamnya tidak tumpang tindih; constraint database yang memutuskan
    for (const p of priced) {
      const roomId = p.input.roomId;
      if (!roomId) continue;
      const room = await tx.room.findFirst({ where: { id: roomId, propertyId, isActive: true }, select: { roomTypeId: true, hkStatus: true, number: true } });
      if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { line: p.lineNo, field: 'roomId' });
      if (room.roomTypeId !== p.roomType.id) {
        throw new AppError(400, 'ROOM_TYPE_MISMATCH', undefined, { line: p.lineNo }, { room: room.number, roomType: p.roomType.code });
      }
      if (room.hkStatus === 'OUT_OF_ORDER') throw new AppError(409, 'ROOM_OUT_OF_ORDER', undefined, { line: p.lineNo }, { room: room.number });
      await assertRoomNotBlocked(tx, { id: roomId, number: room.number }, p.input.arrivalDate, p.input.departureDate, { line: p.lineNo });
    }
  }

  /** Simpan baris kamar + harga per malam. */
  private async insertLines(tx: Tx, reservationId: string, propertyId: string, status: ReservationStatus, priced: PricedLine[]) {
    const rows = priced.map((p) => ({
      id: newId(),
      reservationId,
      propertyId,
      lineNo: p.lineNo,
      roomTypeId: p.roomType.id,
      roomId: p.input.roomId ?? null,
      ratePlanId: p.ratePlan.id,
      arrivalDate: toDbDate(p.input.arrivalDate),
      departureDate: toDbDate(p.input.departureDate),
      adults: p.input.adults ?? 1,
      children: p.input.children ?? 0,
      guestName: p.input.guestName ?? null,
      rateOverride: p.rateOverride,
      status,
    }));
    await tx.reservationRoom.createMany({ data: rows });
    await tx.reservationNight.createMany({
      data: priced.flatMap((p, i) => p.nights.map((n) => ({ reservationRoomId: rows[i]!.id, date: toDbDate(n.date), amount: n.amount }))),
    });
  }

  private async withDoubleBookingGuard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (isDoubleBooking(err)) throw new AppError(409, 'ROOM_ALREADY_BOOKED');
      throw err;
    }
  }

  private stayRange(priced: PricedLine[]) {
    const arrival = priced.reduce((m, p) => (p.input.arrivalDate < m ? p.input.arrivalDate : m), priced[0]!.input.arrivalDate);
    const departure = priced.reduce((m, p) => (p.input.departureDate > m ? p.input.departureDate : m), priced[0]!.input.departureDate);
    return { arrivalDate: toDbDate(arrival), departureDate: toDbDate(departure) };
  }

  availabilityLines(priced: PricedLine[], groupId: string | null = null, lineNo?: (p: PricedLine) => number) {
    return priced.map((p) => ({
      lineNo: lineNo ? lineNo(p) : p.lineNo,
      roomTypeId: p.roomType.id,
      roomTypeCode: p.roomType.code,
      arrivalDate: p.input.arrivalDate,
      departureDate: p.input.departureDate,
      groupId,
    }));
  }

  private async assertCompany(db: Tx | Db, organizationId: string, companyId: string) {
    const c = await db.company.findFirst({ where: { id: companyId, organizationId, isActive: true }, select: { id: true } });
    if (!c) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'companyId' });
  }

  /** Grup tujuan reservasi + harga block per malam (key `${roomTypeId}|${date}`). */
  async groupContext(propertyId: string, groupId: string) {
    const group = await this.db.reservationGroup.findFirst({ where: { id: groupId, propertyId }, select: { id: true, number: true, status: true, companyId: true } });
    if (!group) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'groupId' });
    if (group.status === 'CANCELLED') throw new AppError(409, 'GROUP_CANCELLED', undefined, undefined, { group: group.number });
    const blocks = await this.db.groupBlock.findMany({ where: { groupId, rate: { not: null } }, select: { roomTypeId: true, date: true, rate: true } });
    const rates = new Map(blocks.map((b) => [`${b.roomTypeId}|${fromDbDate(b.date)}`, new Decimal(b.rate!)]));
    return { group, rates };
  }

  // ---------- Buat ----------
  /** Validasi + hitung harga di luar transaksi; hasilnya disimpan lewat insertPrepared(). */
  async prepare(actor: ActorInfo, body: CreateReservationBody, canOverride: boolean, group?: Awaited<ReturnType<ReservationService['groupContext']>>) {
    const { propertyId, organizationId } = actor.property;
    if (body.guestId) await this.assertGuest(this.db, organizationId, body.guestId);
    const groupCtx = group ?? (body.groupId ? await this.groupContext(propertyId, body.groupId) : undefined);
    const companyId = body.companyId ?? groupCtx?.group.companyId ?? null;
    if (body.companyId) await this.assertCompany(this.db, organizationId, body.companyId);
    if (body.billing !== 'GUEST_PAYS' && !companyId) throw new AppError(400, 'BILLING_COMPANY_REQUIRED');
    const opts = await this.pricingContext(propertyId, canOverride);
    const priced = await priceLines(this.db, propertyId, body.rooms, { ...opts, ...(groupCtx ? { groupRates: groupCtx.rates } : {}), companyId });
    return { id: newId(), body, priced, companyId, groupId: groupCtx?.group.id ?? null, businessDate: opts.businessDate };
  }

  /** Simpan reservasi yang sudah disiapkan. Panggil di dalam transaksi setelah lock + cek ketersediaan. */
  async insertPrepared(tx: Tx, actor: ActorInfo, p: Awaited<ReturnType<ReservationService['prepare']>>) {
    const { propertyId, organizationId } = actor.property;
    const { body, priced, id } = p;
    await this.assertRooms(tx, propertyId, priced);
    let guestId = body.guestId;
    if (!guestId) {
      guestId = newId();
      await tx.guest.create({ data: { id: guestId, organizationId, ...guestData(body.guest!), createdBy: actor.userId, updatedBy: actor.userId } });
    }
    const { number } = await nextDocumentNumber(tx, propertyId, 'RESERVATION');
    const status = body.status as ReservationStatus;
    await tx.reservation.create({
      data: {
        id,
        propertyId,
        number,
        status,
        guestId,
        companyId: p.companyId,
        groupId: p.groupId,
        billing: body.billing,
        source: body.source,
        channelRef: body.channelRef ?? null,
        ...this.stayRange(priced),
        notes: body.notes ?? null,
        specialRequests: body.specialRequests ?? null,
        confirmedAt: status === 'CONFIRMED' ? new Date() : null,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      },
    });
    await this.insertLines(tx, id, propertyId, status, priced);
    await audit(tx, actor, 'reservation.create', id, {
      number,
      status,
      guestId,
      source: body.source,
      ...(p.companyId ? { companyId: p.companyId } : {}),
      ...(p.groupId ? { groupId: p.groupId } : {}),
      rooms: priced.map(lineSummary),
    });
    return { id, number };
  }

  withGuard<T>(work: () => Promise<T>): Promise<T> {
    return this.withDoubleBookingGuard(work);
  }

  async create(actor: ActorInfo, body: CreateReservationBody, canOverride: boolean) {
    const { propertyId } = actor.property;
    const prepared = await this.prepare(actor, body, canOverride);
    const overbookingLimit = await getSetting(this.db, propertyId, SETTINGS.overbookingLimit);

    await this.withDoubleBookingGuard(() =>
      this.db.$transaction(async (tx) => {
        await lockRoomTypes(tx, propertyId, prepared.priced.map((p) => p.roomType.id));
        await assertAvailability(tx, propertyId, this.availabilityLines(prepared.priced, prepared.groupId), { overbookingLimit, businessDate: prepared.businessDate });
        await this.insertPrepared(tx, actor, prepared);
      }),
    );
    return this.view(propertyId, prepared.id);
  }

  // ---------- Ubah ----------
  private async current(propertyId: string, id: string) {
    const row = await this.db.reservation.findFirst({ where: { id, propertyId } });
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  private assertOpen(status: string) {
    if (!isOpen(status)) throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status }, { status });
  }

  /** Naikkan version (optimistic lock); baris reservasi ikut terkunci sampai transaksi selesai. */
  private async bump(tx: Tx, actor: ActorInfo, id: string, version: number, data: Prisma.ReservationUncheckedUpdateManyInput = {}) {
    const r = await tx.reservation.updateMany({
      where: { id, propertyId: actor.property.propertyId, version },
      data: { ...data, version: { increment: 1 }, updatedBy: actor.userId },
    });
    if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
  }

  async update(actor: ActorInfo, id: string, body: UpdateReservationBody, canOverride: boolean) {
    const { propertyId, organizationId } = actor.property;
    const current = await this.current(propertyId, id);
    this.assertOpen(current.status);
    if (body.guestId && body.guestId !== current.guestId) await this.assertGuest(this.db, organizationId, body.guestId);
    if (body.companyId && body.companyId !== current.companyId) await this.assertCompany(this.db, organizationId, body.companyId);
    const companyId = body.companyId !== undefined ? body.companyId : current.companyId;
    if ((body.billing ?? current.billing) !== 'GUEST_PAYS' && !companyId) throw new AppError(400, 'BILLING_COMPANY_REQUIRED');

    let priced: PricedLine[] | undefined;
    const opts = await this.pricingContext(propertyId, canOverride);
    if (body.rooms) {
      const group = current.groupId ? await this.groupContext(propertyId, current.groupId) : undefined;
      priced = await priceLines(this.db, propertyId, body.rooms, { ...opts, ...(group ? { groupRates: group.rates } : {}), companyId });
    }
    const overbookingLimit = await getSetting(this.db, propertyId, SETTINGS.overbookingLimit);

    const header: Prisma.ReservationUncheckedUpdateManyInput = {
      ...(body.guestId !== undefined ? { guestId: body.guestId } : {}),
      ...(body.source !== undefined ? { source: body.source } : {}),
      ...(body.channelRef !== undefined ? { channelRef: body.channelRef } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
      ...(body.specialRequests !== undefined ? { specialRequests: body.specialRequests } : {}),
      ...(body.companyId !== undefined ? { companyId: body.companyId } : {}),
      ...(body.billing !== undefined ? { billing: body.billing } : {}),
      ...(priced ? this.stayRange(priced) : {}),
    };

    await this.withDoubleBookingGuard(() =>
      this.db.$transaction(async (tx) => {
        await this.bump(tx, actor, id, body.version, header);
        let before: object | undefined;
        if (priced) {
          await this.assertRooms(tx, propertyId, priced);
          const old = await tx.reservationRoom.findMany({ where: { reservationId: id }, select: { roomTypeId: true } });
          await lockRoomTypes(tx, propertyId, [...old.map((o) => o.roomTypeId), ...priced.map((p) => p.roomType.id)]);
          await assertAvailability(tx, propertyId, this.availabilityLines(priced, current.groupId), {
            overbookingLimit,
            businessDate: opts.businessDate,
            excludeReservationId: id,
          });
          before = { arrivalDate: fromDbDate(current.arrivalDate), departureDate: fromDbDate(current.departureDate) };
          await tx.reservationRoom.deleteMany({ where: { reservationId: id } });
          await this.insertLines(tx, id, propertyId, current.status as ReservationStatus, priced);
        }
        const { version: _v, rooms: _r, ...changes } = body;
        await audit(tx, actor, 'reservation.update', id, { ...changes, ...(priced ? { rooms: priced.map(lineSummary) } : {}) }, before ? { before } : {});
      }),
    );
    return this.view(propertyId, id);
  }

  async confirm(actor: ActorInfo, id: string, version: number) {
    const current = await this.current(actor.property.propertyId, id);
    if (current.status !== 'TENTATIVE') throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status: current.status }, { status: current.status });
    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, version, { status: 'CONFIRMED', confirmedAt: new Date() });
      await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { status: 'CONFIRMED' } });
      await audit(tx, actor, 'reservation.confirm', id, { status: 'CONFIRMED' }, { before: { status: current.status } });
    });
    return this.view(actor.property.propertyId, id);
  }

  // ---------- Batal ----------
  /** Denda pembatalan menurut kebijakan rate plan tiap kamar dan business date. */
  async penaltyOf(propertyId: string, id: string): Promise<Decimal> {
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const lines = await this.db.reservationRoom.findMany({
      where: { reservationId: id },
      include: { ratePlan: true, nights: { orderBy: { date: 'asc' } } },
      orderBy: { lineNo: 'asc' },
    });
    const calc = new TaxCalculator(this.db);
    let penalty = ZERO;
    for (const line of lines) {
      const totals = await calc.totals(
        line.ratePlan.transactionCodeId,
        line.nights.map((n) => ({ date: fromDbDate(n.date), amount: new Decimal(n.amount) })),
      );
      penalty = penalty.plus(cancellationPenalty(line.ratePlan, totals, fromDbDate(line.arrivalDate), bd));
    }
    return penalty;
  }

  async cancel(actor: ActorInfo, id: string, body: z.infer<typeof cancelSchema>, canApprove: boolean) {
    const { propertyId } = actor.property;
    const current = await this.current(propertyId, id);
    this.assertOpen(current.status);
    if (body.waivePenalty && !canApprove) throw new AppError(403, 'PENALTY_WAIVE_FORBIDDEN');
    const policy = await this.penaltyOf(propertyId, id);
    const penalty = body.waivePenalty ? ZERO : policy;

    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, body.version, {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: actor.userId,
        cancelReason: body.reason,
        cancelPenalty: penalty,
      });
      await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { status: 'CANCELLED' } });
      await audit(
        tx,
        actor,
        'reservation.cancel',
        id,
        { status: 'CANCELLED', penalty: fmt(penalty), ...(body.waivePenalty ? { waived: fmt(policy) } : {}) },
        { before: { status: current.status }, reason: body.reason },
      );
    });
    return this.view(propertyId, id);
  }

  // ---------- Assign kamar ----------
  async assignRoom(actor: ActorInfo, id: string, lineId: string, body: { version: number; roomId: string | null }) {
    const { propertyId } = actor.property;
    const current = await this.current(propertyId, id);
    const line = await this.db.reservationRoom.findFirst({ where: { id: lineId, reservationId: id }, include: { roomType: { select: { code: true } } } });
    if (!line) throw new AppError(404, 'NOT_FOUND');
    // kamar lain dalam reservasi yang sebagian sudah check-in tetap bisa di-assign; kamar in-house dipindah lewat /stays/{id}/move
    if (!isOpen(line.status) || !(isOpen(current.status) || current.status === 'CHECKED_IN')) {
      throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status: line.status }, { status: line.status });
    }

    let roomNumber: string | null = null;
    if (body.roomId) {
      const room = await this.db.room.findFirst({ where: { id: body.roomId, propertyId, isActive: true }, select: { roomTypeId: true, hkStatus: true, number: true } });
      if (!room) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomId' });
      if (room.roomTypeId !== line.roomTypeId) throw new AppError(400, 'ROOM_TYPE_MISMATCH', undefined, undefined, { room: room.number, roomType: line.roomType.code });
      if (room.hkStatus === 'OUT_OF_ORDER') throw new AppError(409, 'ROOM_OUT_OF_ORDER', undefined, undefined, { room: room.number });
      await assertRoomNotBlocked(this.db, { id: body.roomId, number: room.number }, fromDbDate(line.arrivalDate), fromDbDate(line.departureDate));
      roomNumber = room.number;
    }

    await this.withDoubleBookingGuard(() =>
      this.db.$transaction(async (tx) => {
        await this.bump(tx, actor, id, body.version);
        await tx.reservationRoom.update({ where: { id: lineId }, data: { roomId: body.roomId } });
        await audit(tx, actor, 'reservation.assign_room', id, { line: line.lineNo, roomId: body.roomId, room: roomNumber }, { before: { roomId: line.roomId } });
      }),
    );
    return this.view(propertyId, id);
  }

  // ---------- Deposit ----------
  async addDeposit(actor: ActorInfo, id: string, body: z.infer<typeof depositSchema>) {
    const { propertyId } = actor.property;
    const current = await this.current(propertyId, id);
    this.assertOpen(current.status);
    const code = await this.db.transactionCode.findFirst({ where: { id: body.transactionCodeId, propertyId, isActive: true } });
    if (!code || code.group !== 'DEPOSIT') throw new AppError(400, 'DEPOSIT_CODE_INVALID');
    const amount = new Decimal(body.amount);
    if (amount.lte(0)) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const guaranteed = current.status === 'GUARANTEED';
    const shiftId = await shiftFor(this.db, propertyId, actor.userId);

    await this.db.$transaction(async (tx) => {
      await this.bump(tx, actor, id, body.version, guaranteed ? {} : { status: 'GUARANTEED', confirmedAt: current.confirmedAt ?? new Date() });
      if (!guaranteed) await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { status: 'GUARANTEED' } });
      const { number } = await nextDocumentNumber(tx, propertyId, 'DEPOSIT');
      const posted = await postTransaction(tx, {
        propertyId,
        code: code.code,
        amount,
        date: bd,
        description: `Deposit ${number} reservasi ${current.number}`,
        sourceModule: 'reservation',
        sourceId: id,
        createdBy: actor.userId,
      });
      await tx.reservationDeposit.create({
        data: {
          id: newId(),
          reservationId: id,
          propertyId,
          number,
          transactionCodeId: code.id,
          amount,
          journalEntryId: posted.journal.id,
          note: body.note ?? null,
          shiftId,
          createdBy: actor.userId,
        },
      });
      await audit(tx, actor, 'reservation.deposit', id, { number, code: code.code, amount: fmt(amount), journal: posted.journal.number, ...(guaranteed ? {} : { status: 'GUARANTEED' }) });
    });
    return this.view(propertyId, id);
  }

  // ---------- Tagih denda ----------
  /**
   * Folio non-tamu untuk denda batal / no-show: charge kode denda (setting frontOffice.cancellationChargeCode)
   * sebesar denda yang tercatat (sudah termasuk pajak), lalu semua deposit yang belum dipakai diterapkan (DEPAPP).
   * Sisa tagihan dilunasi atau di-CL; kelebihan deposit di-refund lewat folio.
   */
  async penaltyFolio(actor: ActorInfo, id: string) {
    const { propertyId } = actor.property;
    const r = await this.db.reservation.findFirst({ where: { id, propertyId }, include: { guest: { select: { fullName: true } }, company: { select: { name: true } } } });
    if (!r) throw new AppError(404, 'NOT_FOUND');
    if (r.status !== 'CANCELLED' && r.status !== 'NO_SHOW') throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status: r.status }, { status: r.status });
    const penalty = new Decimal(r.cancelPenalty ?? 0);
    if (penalty.lte(0)) throw new AppError(409, 'PENALTY_NONE');
    if (await this.db.folio.findFirst({ where: { reservationId: id, type: 'NON_GUEST' }, select: { id: true } })) throw new AppError(409, 'PENALTY_FOLIO_EXISTS');
    const codeValue = await getSetting(this.db, propertyId, SETTINGS.cancellationChargeCode);
    const code = await this.db.transactionCode.findFirst({ where: { propertyId, code: codeValue, isActive: true } });
    if (!code || !['ROOM', 'OTHER_REVENUE'].includes(code.group)) throw new AppError(409, 'TRANSACTION_CODE_INVALID', undefined, { code: codeValue }, { code: codeValue });
    const depositApp = await this.db.transactionCode.findFirst({ where: { propertyId, code: 'DEPAPP', isActive: true } });
    const deposits = await this.db.reservationDeposit.findMany({ where: { reservationId: id }, orderBy: { createdAt: 'asc' } });
    const applied = new Set(
      (await this.db.folioLine.findMany({ where: { reservationDepositId: { in: deposits.map((d) => d.id) } }, select: { reservationDepositId: true } })).map((x) => x.reservationDepositId),
    );
    const toApply = deposits.filter((d) => !applied.has(d.id));
    if (toApply.length && !depositApp) throw new AppError(409, 'TRANSACTION_CODE_INVALID', undefined, { code: 'DEPAPP' }, { code: 'DEPAPP' });
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    // denda tercatat sudah termasuk service & pajak; kode harga sebelum pajak → hitung harga dasarnya
    const input = code.priceIncludesTax ? penalty : await new TaxCalculator(this.db).baseFromTotal(code.id, penalty, bd);
    const folioId = newId();
    await this.db.$transaction(async (tx) => {
      const { number } = await nextDocumentNumber(tx, propertyId, 'FOLIO');
      await tx.folio.create({
        data: { id: folioId, propertyId, number, type: 'NON_GUEST', reservationId: id, guestId: r.guestId, companyId: r.companyId, name: r.guest.fullName, createdBy: actor.userId },
      });
      const label = r.status === 'NO_SHOW' ? 'No-show' : 'Denda pembatalan';
      await postFolioLine(tx, { folioId, propertyId, businessDate: bd, kind: 'CHARGE', code, inputAmount: input, description: `${label} ${r.number}`, actor, reference: r.number });
      for (const d of toApply) {
        await postFolioLine(tx, { folioId, propertyId, businessDate: bd, kind: 'PAYMENT', code: depositApp!, inputAmount: d.amount, description: `Deposit ${d.number}`, actor, reservationDepositId: d.id, reference: d.number });
      }
      await audit(tx, actor, 'reservation.penalty_folio', id, { folio: number, penalty: fmt(penalty), deposits: toApply.map((d) => d.number) });
    });
    return folioId;
  }

  // ---------- Baca ----------
  async view(propertyId: string, id: string) {
    const r = await this.db.reservation.findFirst({
      where: { id, propertyId },
      include: {
        guest: { select: { id: true, fullName: true, phone: true, email: true, isVip: true } },
        company: { select: { id: true, code: true, name: true } },
        group: { select: { id: true, number: true, name: true } },
        rooms: {
          orderBy: { lineNo: 'asc' },
          include: {
            roomType: { select: { id: true, code: true, name: true } },
            ratePlan: true,
            room: { select: { id: true, number: true } },
            nights: { orderBy: { date: 'asc' } },
          },
        },
        deposits: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!r) throw new AppError(404, 'NOT_FOUND');

    const calc = new TaxCalculator(this.db);
    const lineTotals: StayTotals[] = [];
    let required = ZERO;
    for (const line of r.rooms) {
      const totals = await calc.totals(
        line.ratePlan.transactionCodeId,
        line.nights.map((n) => ({ date: fromDbDate(n.date), amount: new Decimal(n.amount) })),
      );
      required = required.plus(depositRequired(line.ratePlan, totals));
      lineTotals.push(totals);
    }
    const codeIds = [...new Set(r.deposits.map((d) => d.transactionCodeId))];
    const codes = new Map(
      (await this.db.transactionCode.findMany({ where: { id: { in: codeIds } }, select: { id: true, code: true } })).map((c) => [c.id, c.code]),
    );
    const deposit = r.deposits.reduce((s, d) => s.plus(d.amount), ZERO);
    const total = sumTotals(lineTotals);
    const penaltyFolio = await this.db.folio.findFirst({ where: { reservationId: id, type: 'NON_GUEST' }, select: { id: true, number: true, status: true } });
    const penaltyBalance = penaltyFolio ? await this.db.folioLine.aggregate({ where: { folioId: penaltyFolio.id }, _sum: { amount: true } }) : null;
    const due = required.minus(deposit);

    return {
      id: r.id,
      propertyId: r.propertyId,
      number: r.number,
      status: r.status,
      source: r.source,
      channelRef: r.channelRef,
      arrivalDate: fromDbDate(r.arrivalDate),
      departureDate: fromDbDate(r.departureDate),
      nights: nightsBetween(fromDbDate(r.arrivalDate), fromDbDate(r.departureDate)),
      notes: r.notes,
      specialRequests: r.specialRequests,
      confirmedAt: r.confirmedAt,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      cancelPenalty: r.cancelPenalty === null ? null : fmt(r.cancelPenalty),
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      guest: r.guest,
      company: r.company,
      group: r.group,
      billing: r.billing,
      penaltyFolio: penaltyFolio ? { ...penaltyFolio, balance: fmt(penaltyBalance?._sum.amount ?? 0) } : null,
      rooms: r.rooms.map((line, i) => ({
        id: line.id,
        lineNo: line.lineNo,
        status: line.status,
        roomType: line.roomType,
        ratePlan: { id: line.ratePlan.id, code: line.ratePlan.code, name: line.ratePlan.name },
        room: line.room,
        arrivalDate: fromDbDate(line.arrivalDate),
        departureDate: fromDbDate(line.departureDate),
        adults: line.adults,
        children: line.children,
        guestName: line.guestName,
        rateOverride: line.rateOverride,
        nights: line.nights.map((n) => ({ date: fromDbDate(n.date), amount: fmt(n.amount) })),
        ...presentTotals(lineTotals[i]!),
      })),
      deposits: r.deposits.map((d) => ({
        id: d.id,
        number: d.number,
        transactionCode: codes.get(d.transactionCodeId) ?? '',
        amount: fmt(d.amount),
        note: d.note,
        createdAt: d.createdAt,
      })),
      totals: { ...presentTotals(total), deposit: fmt(deposit), depositRequired: fmt(required), depositDue: fmt(due.isNegative() ? ZERO : due) },
    };
  }

  async list(property: PropertyContext, q: z.infer<typeof reservationListQuerySchema>) {
    const where: Prisma.ReservationWhereInput = {
      propertyId: property.propertyId,
      ...(q.status ? { status: { in: q.status } } : {}),
      ...(q.arrivalFrom || q.arrivalTo
        ? { arrivalDate: { ...(q.arrivalFrom ? { gte: toDbDate(q.arrivalFrom) } : {}), ...(q.arrivalTo ? { lte: toDbDate(q.arrivalTo) } : {}) } }
        : {}),
      ...(q.stayDate ? { arrivalDate: { lte: toDbDate(q.stayDate) }, departureDate: { gt: toDbDate(q.stayDate) } } : {}),
      ...(q.groupId ? { groupId: q.groupId } : {}),
      ...(q.companyId ? { companyId: q.companyId } : {}),
      ...(q.q
        ? {
            OR: [
              { number: { contains: q.q, mode: 'insensitive' } },
              { channelRef: { contains: q.q, mode: 'insensitive' } },
              { guest: { fullName: { contains: q.q, mode: 'insensitive' } } },
              { guest: { phone: { contains: q.q.replace(/[\s()-]/g, '') } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.reservation.findMany({
        where,
        orderBy: [{ arrivalDate: 'asc' }, { number: 'asc' }],
        skip: q.offset,
        take: q.limit,
        include: {
          guest: { select: { id: true, fullName: true, phone: true, isVip: true } },
          company: { select: { id: true, code: true, name: true } },
          group: { select: { id: true, number: true, name: true } },
          rooms: { orderBy: { lineNo: 'asc' }, select: { adults: true, children: true, roomType: { select: { code: true } }, room: { select: { number: true } } } },
        },
      }),
      this.db.reservation.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        number: r.number,
        status: r.status,
        source: r.source,
        channelRef: r.channelRef,
        arrivalDate: fromDbDate(r.arrivalDate),
        departureDate: fromDbDate(r.departureDate),
        nights: nightsBetween(fromDbDate(r.arrivalDate), fromDbDate(r.departureDate)),
        guest: r.guest,
        company: r.company,
        group: r.group,
        roomCount: r.rooms.length,
        roomTypes: [...new Set(r.rooms.map((l) => l.roomType.code))],
        roomNumbers: r.rooms.flatMap((l) => (l.room ? [l.room.number] : [])),
        adults: r.rooms.reduce((s, l) => s + l.adults, 0),
        children: r.rooms.reduce((s, l) => s + l.children, 0),
        version: r.version,
        createdAt: r.createdAt,
      })),
      total,
      limit: q.limit,
      offset: q.offset,
    };
  }

  async history(propertyId: string, id: string) {
    await this.current(propertyId, id);
    const logs = await this.db.auditLog.findMany({ where: { entity: 'reservation', entityId: id }, orderBy: { createdAt: 'asc' } });
    const userIds = [...new Set(logs.flatMap((l) => (l.userId ? [l.userId] : [])))];
    const users = new Map(
      (await this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]),
    );
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      userId: l.userId,
      userName: l.userId ? (users.get(l.userId) ?? null) : null,
      before: l.before,
      after: l.after,
      reason: l.reason,
      createdAt: l.createdAt,
    }));
  }
}
