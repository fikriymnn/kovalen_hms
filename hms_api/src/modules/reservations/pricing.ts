/**
 * Harga dan ketersediaan kamar.
 *  - Harga per malam: harga khusus tanggal (rate_days) atau harga dasar hari kerja/akhir pekan,
 *    ditambah extra adult (di atas base occupancy) dan extra child.
 *  - Pajak & service dihitung per malam lewat tax engine, memakai transaction code rate plan.
 *  - Ketersediaan: kamar aktif per tipe dikurangi baris reservasi aktif yang menginap malam itu
 *    dan sisa block grup yang belum di-pick-up (sampai cut-off grup).
 */
import type { Db } from '../../core/db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { computeCharge, type TaxSpec } from '../../core/tax/tax-engine.js';
import { resolveTaxSpecs } from '../../core/tax/tax-rates.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import { oooByNight } from '../housekeeping/room-state.js';
import { ACTIVE_STATUSES, MAX_NIGHTS, type ReservationLineInput } from './reservations.schema.js';

type Tx = Prisma.TransactionClient;
type DbLike = Db | Tx;

/** Daftar malam menginap: [arrival, departure) */
export function stayNights(arrival: string, departure: string): string[] {
  const nights: string[] = [];
  for (let d = arrival; d < departure; d = addDays(d, 1)) nights.push(d);
  return nights;
}

export const nightsBetween = (arrival: string, departure: string) =>
  Math.round((toDbDate(departure).getTime() - toDbDate(arrival).getTime()) / 86_400_000);

export const weekdayOf = (ymd: string) => toDbDate(ymd).getUTCDay();

const round2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

// ---------- Pajak per malam ----------
export interface StayTotals {
  roomCharge: Decimal;
  taxes: Map<string, Decimal>;
  total: Decimal;
  /** total per malam (harga + pajak), urut tanggal */
  nightTotals: Decimal[];
}

/** Menghitung pajak per malam dengan cache tarif per transaction code + tanggal. */
export class TaxCalculator {
  private codes = new Map<string, { priceIncludesTax: boolean; taxTypes: { id: string; code: string; sequence: number }[] }>();
  private specs = new Map<string, TaxSpec[]>();

  constructor(private readonly db: DbLike) {}

  async priceIncludesTax(transactionCodeId: string): Promise<boolean> {
    return (await this.code(transactionCodeId)).priceIncludesTax;
  }

  private async code(id: string) {
    let c = this.codes.get(id);
    if (!c) {
      const code = await this.db.transactionCode.findUnique({ where: { id }, select: { priceIncludesTax: true } });
      if (!code) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'transactionCodeId' });
      const links = await this.db.transactionCodeTax.findMany({ where: { transactionCodeId: id }, select: { taxTypeId: true } });
      const taxTypes = await this.db.taxType.findMany({
        where: { id: { in: links.map((l) => l.taxTypeId) }, isActive: true },
        select: { id: true, code: true, sequence: true },
      });
      c = { priceIncludesTax: code.priceIncludesTax, taxTypes };
      this.codes.set(id, c);
    }
    return c;
  }

  /** Harga dasar dari total yang sudah termasuk pajak (untuk kode yang harganya sebelum pajak). */
  async baseFromTotal(transactionCodeId: string, total: Decimal, date: string): Promise<Decimal> {
    const code = await this.code(transactionCodeId);
    const specs = await resolveTaxSpecs(this.db, code.taxTypes, date);
    return computeCharge({ amount: total, priceIncludesTax: true, taxes: specs }).base;
  }

  async totals(transactionCodeId: string, nights: { date: string; amount: Decimal }[]): Promise<StayTotals> {
    const code = await this.code(transactionCodeId);
    const taxes = new Map<string, Decimal>();
    let roomCharge = ZERO;
    let total = ZERO;
    const nightTotals: Decimal[] = [];
    for (const night of nights) {
      const key = `${transactionCodeId}|${night.date}`;
      let specs = this.specs.get(key);
      if (!specs) {
        specs = await resolveTaxSpecs(this.db, code.taxTypes, night.date);
        this.specs.set(key, specs);
      }
      const b = computeCharge({ amount: night.amount, priceIncludesTax: code.priceIncludesTax, taxes: specs });
      roomCharge = roomCharge.plus(b.base);
      total = total.plus(b.total);
      nightTotals.push(b.total);
      for (const t of b.taxes) taxes.set(t.code, (taxes.get(t.code) ?? ZERO).plus(t.amount));
    }
    return { roomCharge, taxes, total, nightTotals };
  }
}

export const presentTotals = (t: StayTotals) => ({
  roomCharge: fmt(t.roomCharge),
  taxes: [...t.taxes.entries()].map(([code, amount]) => ({ code, amount: fmt(amount) })),
  total: fmt(t.total),
});

export function sumTotals(list: StayTotals[]): StayTotals {
  const taxes = new Map<string, Decimal>();
  let roomCharge = ZERO;
  let total = ZERO;
  for (const t of list) {
    roomCharge = roomCharge.plus(t.roomCharge);
    total = total.plus(t.total);
    for (const [code, amount] of t.taxes) taxes.set(code, (taxes.get(code) ?? ZERO).plus(amount));
  }
  return { roomCharge, taxes, total, nightTotals: [] };
}

// ---------- Kebijakan deposit & pembatalan ----------
export interface PolicySource {
  freeCancelDays: number | null;
  cancelPenalty: string;
  cancelPercent: Decimal | string | null;
  deposit: string;
  depositPercent: Decimal | string | null;
}

function policyAmount(kind: string, percent: Decimal | string | null, totals: StayTotals): Decimal {
  switch (kind) {
    case 'FIRST_NIGHT':
      return totals.nightTotals[0] ?? ZERO;
    case 'PERCENT':
      return round2(totals.total.times(new Decimal(percent ?? 0)).div(100));
    case 'FULL':
      return totals.total;
    default:
      return ZERO;
  }
}

export const depositRequired = (plan: PolicySource, totals: StayTotals) => policyAmount(plan.deposit, plan.depositPercent, totals);

/** Denda no-show: kebijakan no-show rate plan, tanpa pengecualian bebas batal. */
export const noShowPenalty = (plan: { noShowPenalty: string; noShowPercent: Decimal | string | null }, totals: StayTotals) =>
  policyAmount(plan.noShowPenalty, plan.noShowPercent, totals);

/** Denda batal: gratis bila dibatalkan minimal `freeCancelDays` hari sebelum kedatangan (menurut business date). */
export function cancellationPenalty(plan: PolicySource, totals: StayTotals, arrivalDate: string, businessDate: string): Decimal {
  const daysBefore = nightsBetween(businessDate, arrivalDate);
  if (plan.freeCancelDays !== null && daysBefore >= plan.freeCancelDays) return ZERO;
  return policyAmount(plan.cancelPenalty, plan.cancelPercent, totals);
}

// ---------- Harga reservasi ----------
type RoomTypeRow = { id: string; code: string; name: unknown; maxAdults: number; maxChildren: number; baseOccupancy: number };
type RatePlanRow = PolicySource & { id: string; code: string; name: unknown; minStay: number; transactionCodeId: string };

export interface PricedLine {
  lineNo: number;
  input: ReservationLineInput;
  roomType: RoomTypeRow;
  ratePlan: RatePlanRow;
  nights: { date: string; amount: Decimal }[];
  rateOverride: boolean;
  totals: StayTotals;
  depositRequired: Decimal;
}

export interface PriceOptions {
  businessDate: string;
  weekendNights: number[];
  /** user boleh mengisi harga manual (reservation:approve) */
  canOverride: boolean;
  /** Harga grup per malam (key `${roomTypeId}|${date}`), dari block grup; dipakai bila baris tanpa harga manual */
  groupRates?: Map<string, Decimal>;
  /** Perusahaan pemesan: rate plan restricted hanya boleh bila perusahaan punya kontrak aktif */
  companyId?: string | null;
}

/** Rate plan restricted boleh dipakai bila perusahaan punya kontrak yang mencakup semua malam [arrival, departure). */
export async function hasContract(db: DbLike, companyId: string | null | undefined, ratePlanId: string, arrival: string, departure: string): Promise<boolean> {
  if (!companyId) return false;
  const c = await db.companyRatePlan.findUnique({ where: { companyId_ratePlanId: { companyId, ratePlanId } } });
  if (!c) return false;
  const last = addDays(departure, -1);
  return (!c.validFrom || fromDbDate(c.validFrom) <= arrival) && (!c.validTo || fromDbDate(c.validTo) >= last);
}

const lineError = (status: number, code: string, line: number, extra: Record<string, unknown> = {}, params?: Record<string, string | number>) =>
  new AppError(status, code, undefined, { line, ...extra }, params);

/** Hitung harga semua baris reservasi dan periksa aturan (tanggal, okupansi, stop sell, min stay, override). */
export async function priceLines(db: DbLike, propertyId: string, lines: ReservationLineInput[], opts: PriceOptions): Promise<PricedLine[]> {
  const calc = new TaxCalculator(db);
  const result: PricedLine[] = [];
  for (const [index, input] of lines.entries()) {
    const lineNo = index + 1;
    if (input.departureDate <= input.arrivalDate) throw lineError(400, 'STAY_DATES_INVALID', lineNo);
    if (input.arrivalDate < opts.businessDate) {
      throw lineError(400, 'ARRIVAL_BEFORE_BUSINESS_DATE', lineNo, {}, { businessDate: opts.businessDate });
    }
    const dates = stayNights(input.arrivalDate, input.departureDate);
    if (dates.length > MAX_NIGHTS) throw lineError(400, 'STAY_TOO_LONG', lineNo, {}, { max: MAX_NIGHTS });

    const roomType = await db.roomType.findFirst({
      where: { id: input.roomTypeId, propertyId, isActive: true },
      select: { id: true, code: true, name: true, maxAdults: true, maxChildren: true, baseOccupancy: true },
    });
    if (!roomType) throw lineError(400, 'INVALID_REFERENCE', lineNo, { field: 'roomTypeId' });
    const ratePlan = await db.ratePlan.findFirst({
      where: { id: input.ratePlanId, propertyId, isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        minStay: true,
        transactionCodeId: true,
        freeCancelDays: true,
        cancelPenalty: true,
        cancelPercent: true,
        deposit: true,
        depositPercent: true,
        restricted: true,
      },
    });
    if (!ratePlan) throw lineError(400, 'INVALID_REFERENCE', lineNo, { field: 'ratePlanId' });
    if (ratePlan.restricted && !(await hasContract(db, opts.companyId, ratePlan.id, input.arrivalDate, input.departureDate))) {
      throw lineError(409, 'RATE_PLAN_RESTRICTED', lineNo, {}, { ratePlan: ratePlan.code });
    }
    const price = await db.ratePlanPrice.findUnique({
      where: { ratePlanId_roomTypeId: { ratePlanId: ratePlan.id, roomTypeId: roomType.id } },
    });
    if (!price) throw lineError(409, 'RATE_NOT_AVAILABLE', lineNo, {}, { ratePlan: ratePlan.code, roomType: roomType.code });

    const adults = input.adults ?? 1;
    const children = input.children ?? 0;
    if (adults > roomType.maxAdults || children > roomType.maxChildren) {
      throw lineError(400, 'OCCUPANCY_EXCEEDED', lineNo, {}, { roomType: roomType.code, adults: roomType.maxAdults, children: roomType.maxChildren });
    }

    const days = await db.rateDay.findMany({
      where: { ratePlanId: ratePlan.id, roomTypeId: roomType.id, date: { gte: toDbDate(input.arrivalDate), lt: toDbDate(input.departureDate) } },
    });
    const dayOf = new Map(days.map((d) => [fromDbDate(d.date), d]));
    const closed = dates.find((d) => dayOf.get(d)?.closed);
    if (closed) throw lineError(409, 'RATE_CLOSED', lineNo, { date: closed }, { date: closed, ratePlan: ratePlan.code });
    const minStay = dayOf.get(input.arrivalDate)?.minStay ?? ratePlan.minStay;
    if (dates.length < minStay) throw lineError(409, 'MIN_STAY_NOT_MET', lineNo, {}, { minStay });

    let nights: { date: string; amount: Decimal }[];
    const rateOverride = Boolean(input.nights?.length);
    if (rateOverride) {
      if (!opts.canOverride) throw lineError(403, 'RATE_OVERRIDE_FORBIDDEN', lineNo);
      const given = new Map(input.nights!.map((n) => [n.date, n.amount]));
      if (given.size !== dates.length || dates.some((d) => !given.has(d))) throw lineError(400, 'RATE_OVERRIDE_NIGHTS', lineNo);
      nights = dates.map((date) => ({ date, amount: new Decimal(given.get(date)!) }));
    } else if (opts.groupRates && dates.every((d) => opts.groupRates!.has(`${roomType.id}|${d}`))) {
      nights = dates.map((date) => ({ date, amount: opts.groupRates!.get(`${roomType.id}|${date}`)! }));
    } else {
      const extras = new Decimal(price.extraAdultAmount)
        .times(Math.max(0, adults - roomType.baseOccupancy))
        .plus(new Decimal(price.extraChildAmount).times(children));
      nights = dates.map((date) => {
        const special = dayOf.get(date)?.amount;
        const weekend = opts.weekendNights.includes(weekdayOf(date));
        const base = special ?? (weekend ? (price.weekendAmount ?? price.weekdayAmount) : price.weekdayAmount);
        return { date, amount: new Decimal(base).plus(extras) };
      });
    }

    const totals = await calc.totals(ratePlan.transactionCodeId, nights);
    result.push({
      lineNo,
      input: { ...input, adults, children },
      roomType,
      ratePlan,
      nights,
      rateOverride,
      totals,
      depositRequired: depositRequired(ratePlan, totals),
    });
  }
  return result;
}

// ---------- Ketersediaan ----------
/** Kunci per tipe kamar selama transaksi: dua penyimpanan bersamaan untuk tipe yang sama diproses bergiliran. */
export async function lockRoomTypes(tx: Tx, propertyId: string, roomTypeIds: string[]): Promise<void> {
  for (const id of [...new Set(roomTypeIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`rsv:${propertyId}:${id}`}, 0))`;
  }
}

export async function roomCapacity(db: DbLike, propertyId: string, roomTypeIds?: string[]): Promise<Map<string, number>> {
  const rows = await db.room.groupBy({
    by: ['roomTypeId'],
    where: { propertyId, isActive: true, ...(roomTypeIds ? { roomTypeId: { in: roomTypeIds } } : {}) },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.roomTypeId, r._count._all]));
}

/** Jumlah kamar terpesan per tipe per malam pada [from, to). Key: `${roomTypeId}|${date}` */
export async function bookedByNight(
  db: DbLike,
  propertyId: string,
  from: string,
  to: string,
  options: { roomTypeIds?: string[]; excludeReservationId?: string } = {},
): Promise<Map<string, number>> {
  const statuses = [...ACTIVE_STATUSES];
  const rows = await db.$queryRaw<{ room_type_id: string; date: Date; booked: number }[]>`
    SELECT rr.room_type_id, d::date AS date, count(*)::int AS booked
      FROM generate_series(${from}::date, ${to}::date - 1, interval '1 day') AS d
      JOIN reservation_rooms rr
        ON rr.property_id = ${propertyId}::uuid
       AND rr.arrival_date <= d::date AND rr.departure_date > d::date
       AND rr.status::text = ANY(${statuses})
       AND (${options.excludeReservationId ?? null}::uuid IS NULL OR rr.reservation_id <> ${options.excludeReservationId ?? null}::uuid)
       AND (${options.roomTypeIds ?? null}::uuid[] IS NULL OR rr.room_type_id = ANY(${options.roomTypeIds ?? null}::uuid[]))
     GROUP BY rr.room_type_id, d`;
  return new Map(rows.map((r) => [`${r.room_type_id}|${fromDbDate(r.date)}`, r.booked]));
}

export interface GroupHold {
  groupId: string;
  roomTypeId: string;
  date: string;
  block: number;
  pickup: number;
}

/**
 * Block grup yang masih menahan kamar pada [from, to): grup belum batal dan business date belum melewati cut-off.
 * `pickup` = kamar reservasi grup yang aktif pada malam itu (tanpa reservasi `excludeReservationId`).
 */
export async function groupHolds(
  db: DbLike,
  propertyId: string,
  from: string,
  to: string,
  businessDate: string,
  options: { roomTypeIds?: string[]; excludeReservationId?: string; excludeGroupId?: string } = {},
): Promise<GroupHold[]> {
  const statuses = [...ACTIVE_STATUSES];
  const rows = await db.$queryRaw<{ group_id: string; room_type_id: string; date: Date; rooms: number; pickup: number }[]>`
    SELECT b.group_id, b.room_type_id, b.date, b.rooms,
           (SELECT count(*)::int
              FROM reservation_rooms rr
              JOIN reservations r ON r.id = rr.reservation_id
             WHERE r.group_id = b.group_id
               AND rr.room_type_id = b.room_type_id
               AND rr.arrival_date <= b.date AND rr.departure_date > b.date
               AND rr.status::text = ANY(${statuses})
               AND (${options.excludeReservationId ?? null}::uuid IS NULL OR rr.reservation_id <> ${options.excludeReservationId ?? null}::uuid)) AS pickup
      FROM group_blocks b
      JOIN reservation_groups g ON g.id = b.group_id
     WHERE g.property_id = ${propertyId}::uuid
       AND g.status <> 'CANCELLED'
       AND g.cut_off_date >= ${businessDate}::date
       AND b.rooms > 0
       AND b.date >= ${from}::date AND b.date < ${to}::date
       AND (${options.roomTypeIds ?? null}::uuid[] IS NULL OR b.room_type_id = ANY(${options.roomTypeIds ?? null}::uuid[]))
       AND (${options.excludeGroupId ?? null}::uuid IS NULL OR b.group_id <> ${options.excludeGroupId ?? null}::uuid)`;
  return rows.map((r) => ({ groupId: r.group_id, roomTypeId: r.room_type_id, date: fromDbDate(r.date), block: r.rooms, pickup: r.pickup }));
}

/** Total kamar yang masih ditahan block grup per tipe per malam. Key: `${roomTypeId}|${date}` */
export function heldByNight(holds: GroupHold[]): Map<string, number> {
  const held = new Map<string, number>();
  for (const h of holds) {
    const key = `${h.roomTypeId}|${h.date}`;
    held.set(key, (held.get(key) ?? 0) + Math.max(h.block - h.pickup, 0));
  }
  return held;
}

export interface AvailabilityLine {
  lineNo: number;
  roomTypeId: string;
  roomTypeCode: string;
  arrivalDate: string;
  departureDate: string;
  /** Baris reservasi grup: mengambil dari block grup lebih dulu */
  groupId?: string | null;
}

/**
 * Pastikan baris baru muat di ketersediaan (kapasitas + batas overbooking), memperhitungkan block grup.
 * Panggil di dalam transaksi setelah lockRoomTypes.
 */
export async function assertAvailability(
  tx: Tx,
  propertyId: string,
  lines: AvailabilityLine[],
  opts: { overbookingLimit: number; businessDate: string; excludeReservationId?: string },
): Promise<void> {
  if (!lines.length) return;
  const from = lines.reduce((m, l) => (l.arrivalDate < m ? l.arrivalDate : m), lines[0]!.arrivalDate);
  const to = lines.reduce((m, l) => (l.departureDate > m ? l.departureDate : m), lines[0]!.departureDate);
  const typeIds = [...new Set(lines.map((l) => l.roomTypeId))];
  const exclude = opts.excludeReservationId ? { excludeReservationId: opts.excludeReservationId } : {};
  const capacity = await roomCapacity(tx, propertyId, typeIds);
  const ooo = await oooByNight(tx, propertyId, from, to, typeIds);
  const booked = await bookedByNight(tx, propertyId, from, to, { roomTypeIds: typeIds, ...exclude });
  const holds = await groupHolds(tx, propertyId, from, to, opts.businessDate, { roomTypeIds: typeIds, ...exclude });
  const hold = new Map(holds.map((h) => [`${h.groupId}|${h.roomTypeId}|${h.date}`, h]));
  const held = heldByNight(holds);
  for (const line of lines) {
    for (const date of stayNights(line.arrivalDate, line.departureDate)) {
      const key = `${line.roomTypeId}|${date}`;
      booked.set(key, (booked.get(key) ?? 0) + 1);
      // kamar grup yang masih dalam block tidak menambah pemakaian: block yang ditahan berkurang satu
      const h = line.groupId ? hold.get(`${line.groupId}|${key}`) : undefined;
      if (h) {
        if (h.pickup < h.block) held.set(key, (held.get(key) ?? 0) - 1);
        h.pickup += 1;
      }
      const used = (booked.get(key) ?? 0) + (held.get(key) ?? 0);
      // kamar OOO keluar dari inventori jual
      const limit = (capacity.get(line.roomTypeId) ?? 0) - (ooo.get(key) ?? 0) + opts.overbookingLimit;
      if (used > limit) {
        throw new AppError(409, 'NO_AVAILABILITY', undefined, { line: line.lineNo, roomTypeId: line.roomTypeId, date }, { roomType: line.roomTypeCode, date });
      }
    }
  }
}

/** Kenali pelanggaran exclusion constraint kamar dobel dari database. */
export function isDoubleBooking(err: unknown): boolean {
  const text = err instanceof Error ? `${err.message} ${JSON.stringify((err as { meta?: unknown }).meta ?? {})} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err);
  return text.includes('reservation_rooms_no_double_booking') || text.includes('23P01');
}
