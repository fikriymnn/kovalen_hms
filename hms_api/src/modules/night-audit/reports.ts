/**
 * Laporan night audit. Dihitung sekali saat audit (sebelum business date maju) lalu disimpan sebagai snapshot.
 *  - Room sold = malam menginap (reservation_nights) kamar yang check-in / sudah check-out pada tanggal itu
 *  - Room revenue = harga dasar (tanpa service & pajak) semua tagihan grup ROOM pada business date, termasuk void dan denda no-show
 *  - ADR / RevPAR memakai room charge per malam saja (tanpa denda no-show / batal)
 *  - MTD / YTD = jumlah angka "hari ini" snapshot Manager Flash sebelumnya + hari ini
 */
import { Prisma, type Db } from '../../core/db/prisma.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { addDays, toDbDate } from '../../core/time/date.js';
import { trialBalance } from '../accounting/trial-balance.js';
import { weekdayOf } from '../reservations/pricing.js';
import type { ReportKind } from './night-audit.schema.js';

/** Hasil langkah no-show yang dicatat di night audit (bertahan bila audit diulang). */
export interface NoShowItem {
  reservationId: string;
  status: 'NO_SHOW' | 'CANCELLED' | 'PARTIAL_NO_SHOW';
  rooms: number;
}

export interface ReportContext {
  propertyId: string;
  businessDate: string;
  /** Batas awal "hari ini" untuk pembatalan: waktu night audit sebelumnya */
  windowStart: Date;
  noShows: NoShowItem[];
}

const pct = (a: Decimal | number, b: Decimal | number) => {
  const den = new Decimal(b);
  return den.isZero() ? '0.00' : new Decimal(a).times(100).div(den).toFixed(2);
};
const ratio = (a: Decimal, b: number) => (b === 0 ? ZERO : a.div(b));
const dec = (v: Prisma.Decimal | string | number | null | undefined) => new Decimal(v ?? 0);

interface Figures {
  days: number;
  totalRooms: number;
  oooRooms: number;
  availableRooms: number;
  roomsSold: number;
  compRooms: number;
  roomRevenue: Decimal;
  roomChargeRevenue: Decimal;
  otherRevenue: Decimal;
  serviceAndTax: Decimal;
  adults: number;
  children: number;
  arrivals: number;
  departures: number;
  noShows: number;
  cancellations: number;
  payments: Decimal;
}

const COUNT_KEYS = ['days', 'totalRooms', 'oooRooms', 'availableRooms', 'roomsSold', 'compRooms', 'adults', 'children', 'arrivals', 'departures', 'noShows', 'cancellations'] as const;
const MONEY_KEYS = ['roomRevenue', 'roomChargeRevenue', 'otherRevenue', 'serviceAndTax', 'payments'] as const;

function present(f: Figures) {
  const total = f.roomRevenue.plus(f.otherRevenue);
  return {
    ...Object.fromEntries(COUNT_KEYS.map((k) => [k, f[k]])),
    occupancy: pct(f.roomsSold, f.availableRooms),
    roomRevenue: fmt(f.roomRevenue),
    roomChargeRevenue: fmt(f.roomChargeRevenue),
    otherRevenue: fmt(f.otherRevenue),
    totalRevenue: fmt(total),
    serviceAndTax: fmt(f.serviceAndTax),
    adr: fmt(ratio(f.roomChargeRevenue, f.roomsSold).toDecimalPlaces(2)),
    revpar: fmt(ratio(f.roomChargeRevenue, f.availableRooms).toDecimalPlaces(2)),
    payments: fmt(f.payments),
  };
}

function add(a: Figures, b: Record<string, unknown>): Figures {
  const out = { ...a };
  for (const k of COUNT_KEYS) out[k] = a[k] + Number(b[k] ?? 0);
  for (const k of MONEY_KEYS) out[k] = a[k].plus(dec(b[k] as string));
  return out;
}

export class NightAuditReports {
  constructor(private readonly db: Db) {}

  async build(ctx: ReportContext): Promise<Record<ReportKind, unknown>> {
    const occupancy = await this.occupancy(ctx);
    const flash = await this.managerFlash(ctx, occupancy.totals);
    return {
      MANAGER_FLASH: flash,
      OCCUPANCY: { rows: occupancy.rows },
      REVENUE: await this.revenue(ctx),
      TRIAL_BALANCE: await trialBalance(this.db, ctx.propertyId, ctx.businessDate, ctx.businessDate, false),
      HIGH_BALANCE: await this.highBalance(ctx),
      RATE_VARIANCE: await this.rateVariance(ctx),
      NO_SHOW_CANCEL: await this.noShowCancel(ctx),
    };
  }

  // ---------- Occupancy per tipe kamar ----------
  private async occupancy(ctx: ReportContext) {
    const { propertyId } = ctx;
    const d = toDbDate(ctx.businessDate);
    const types = await this.db.roomType.findMany({ where: { propertyId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true } });
    const rooms = await this.db.room.groupBy({ by: ['roomTypeId', 'hkStatus'], where: { propertyId, isActive: true }, _count: { _all: true } });
    const sold = await this.db.$queryRaw<{ room_type_id: string; sold: number; comp: number; adults: number; children: number }[]>`
      SELECT rr.room_type_id, count(*)::int AS sold, count(*) FILTER (WHERE n.amount = 0)::int AS comp,
             COALESCE(sum(rr.adults), 0)::int AS adults, COALESCE(sum(rr.children), 0)::int AS children
        FROM reservation_nights n
        JOIN reservation_rooms rr ON rr.id = n.reservation_room_id
       WHERE rr.property_id = ${propertyId}::uuid AND n.date = ${d}::date AND rr.status IN ('CHECKED_IN', 'CHECKED_OUT')
       GROUP BY rr.room_type_id`;
    // room charge malam ini per tipe, termasuk void-nya
    const revenue = await this.db.$queryRaw<{ room_type_id: string; amount: Prisma.Decimal }[]>`
      SELECT rr.room_type_id, sum(fl.base_amount) AS amount
        FROM folio_lines fl
        LEFT JOIN folio_lines o ON o.id = fl.void_of_id
        JOIN reservation_rooms rr ON rr.id = COALESCE(fl.reservation_room_id, o.reservation_room_id)
       WHERE fl.property_id = ${propertyId}::uuid AND fl.business_date = ${d}::date AND fl.kind = 'CHARGE'
         AND COALESCE(fl.night_date, o.night_date) IS NOT NULL
       GROUP BY rr.room_type_id`;
    const soldBy = new Map(sold.map((s) => [s.room_type_id, s]));
    const revBy = new Map(revenue.map((r) => [r.room_type_id, dec(r.amount)]));
    const totals = { totalRooms: 0, oooRooms: 0, roomsSold: 0, compRooms: 0, adults: 0, children: 0 };
    const rows = types.map((t) => {
      const mine = rooms.filter((r) => r.roomTypeId === t.id);
      const total = mine.reduce((s, r) => s + r._count._all, 0);
      const ooo = mine.filter((r) => r.hkStatus === 'OUT_OF_ORDER').reduce((s, r) => s + r._count._all, 0);
      const s = soldBy.get(t.id);
      const rev = revBy.get(t.id) ?? ZERO;
      const n = s?.sold ?? 0;
      totals.totalRooms += total;
      totals.oooRooms += ooo;
      totals.roomsSold += n;
      totals.compRooms += s?.comp ?? 0;
      totals.adults += s?.adults ?? 0;
      totals.children += s?.children ?? 0;
      return {
        roomTypeId: t.id,
        code: t.code,
        totalRooms: total,
        oooRooms: ooo,
        roomsSold: n,
        occupancy: pct(n, total - ooo),
        revenue: fmt(rev),
        adr: fmt(ratio(rev, n).toDecimalPlaces(2)),
        adults: s?.adults ?? 0,
        children: s?.children ?? 0,
      };
    });
    return { rows, totals };
  }

  // ---------- Manager flash ----------
  private async managerFlash(ctx: ReportContext, occ: { totalRooms: number; oooRooms: number; roomsSold: number; compRooms: number; adults: number; children: number }) {
    const { propertyId, businessDate } = ctx;
    const d = toDbDate(businessDate);
    const [rev] = await this.db.$queryRaw<{ room: Prisma.Decimal | null; nightly: Prisma.Decimal | null; other: Prisma.Decimal | null; tax: Prisma.Decimal | null }[]>`
      SELECT sum(fl.base_amount) FILTER (WHERE tc."group" = 'ROOM') AS room,
             sum(fl.base_amount) FILTER (WHERE COALESCE(fl.night_date, o.night_date) IS NOT NULL) AS nightly,
             sum(fl.base_amount) FILTER (WHERE tc."group" IN ('FNB', 'OTHER_REVENUE', 'ALLOWANCE')) AS other,
             sum(fl.tax_amount) FILTER (WHERE tc."group" IN ('ROOM', 'FNB', 'OTHER_REVENUE', 'ALLOWANCE')) AS tax
        FROM folio_lines fl
        JOIN transaction_codes tc ON tc.id = fl.transaction_code_id
        LEFT JOIN folio_lines o ON o.id = fl.void_of_id
       WHERE fl.property_id = ${propertyId}::uuid AND fl.business_date = ${d}::date AND fl.kind = 'CHARGE'`;
    const payments = await this.payments(propertyId, d);
    const [dep] = await this.db.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
      SELECT sum(rd.amount) AS amount FROM reservation_deposits rd JOIN journal_entries e ON e.id = rd.journal_entry_id
       WHERE rd.property_id = ${propertyId}::uuid AND e.business_date = ${d}::date`;
    const arrivals = await this.db.reservationRoom.count({ where: { propertyId, arrivalDate: d, status: { in: ['CHECKED_IN', 'CHECKED_OUT'] } } });
    const departures = await this.db.reservationRoom.count({ where: { propertyId, departureDate: d, status: 'CHECKED_OUT' } });
    const cancellations = await this.db.reservation.count({ where: { propertyId, status: 'CANCELLED', cancelledAt: { gt: ctx.windowStart } } });

    const today: Figures = {
      days: 1,
      totalRooms: occ.totalRooms,
      oooRooms: occ.oooRooms,
      availableRooms: occ.totalRooms - occ.oooRooms,
      roomsSold: occ.roomsSold,
      compRooms: occ.compRooms,
      roomRevenue: dec(rev?.room),
      roomChargeRevenue: dec(rev?.nightly),
      otherRevenue: dec(rev?.other),
      serviceAndTax: dec(rev?.tax),
      adults: occ.adults,
      children: occ.children,
      arrivals,
      departures,
      noShows: ctx.noShows.filter((n) => n.status === 'NO_SHOW').length,
      cancellations,
      payments: payments.reduce((s, p) => s.plus(p.amount), ZERO),
    };

    const prior = async (from: string) => {
      const rows = await this.db.nightAuditReport.findMany({
        where: { propertyId, kind: 'MANAGER_FLASH', businessDate: { gte: toDbDate(from), lt: d } },
        select: { data: true },
      });
      return rows.reduce((acc, r) => add(acc, ((r.data as { today?: Record<string, unknown> }).today ?? {}) as Record<string, unknown>), today);
    };
    const mtd = await prior(`${businessDate.slice(0, 7)}-01`);
    const ytd = await prior(`${businessDate.slice(0, 4)}-01-01`);

    const next = addDays(businessDate, 1);
    const nd = toDbDate(next);
    const tomorrowArrivals = await this.db.reservationRoom.count({ where: { propertyId, arrivalDate: nd, status: { in: ['TENTATIVE', 'CONFIRMED', 'GUARANTEED'] } } });
    const tomorrowDepartures = await this.db.reservationRoom.count({ where: { propertyId, departureDate: nd, status: 'CHECKED_IN' } });
    const booked = await this.db.reservationNight.count({
      where: { date: nd, reservationRoom: { propertyId, status: { in: ['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN'] } } },
    });

    return {
      today: present(today),
      mtd: present(mtd),
      ytd: present(ytd),
      payments: payments.map((p) => ({ ...p, amount: fmt(p.amount) })),
      deposits: fmt(dec(dep?.amount)),
      tomorrow: { date: next, arrivals: tomorrowArrivals, departures: tomorrowDepartures, roomsBooked: booked, occupancy: pct(booked, today.availableRooms) },
    };
  }

  /** Pembayaran folio per kode (tanpa pemakaian deposit / transfer). */
  private async payments(propertyId: string, d: Date) {
    const rows = await this.db.$queryRaw<{ code: string; group: string; count: number; amount: Prisma.Decimal }[]>`
      SELECT fl.code, tc."group"::text AS "group", count(*)::int AS count, -sum(fl.amount) AS amount
        FROM folio_lines fl JOIN transaction_codes tc ON tc.id = fl.transaction_code_id
       WHERE fl.property_id = ${propertyId}::uuid AND fl.business_date = ${d}::date AND fl.kind = 'PAYMENT' AND tc."group" <> 'TRANSFER'
       GROUP BY fl.code, tc."group"
       ORDER BY fl.code`;
    return rows.map((r) => ({ code: r.code, group: r.group, count: r.count, amount: dec(r.amount) }));
  }

  // ---------- Revenue per kode ----------
  private async revenue(ctx: ReportContext) {
    const d = toDbDate(ctx.businessDate);
    const charges = await this.db.$queryRaw<{ code: string; group: string; count: number; base: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal }[]>`
      SELECT fl.code, tc."group"::text AS "group", count(*)::int AS count, sum(fl.base_amount) AS base, sum(fl.tax_amount) AS tax, sum(fl.amount) AS total
        FROM folio_lines fl JOIN transaction_codes tc ON tc.id = fl.transaction_code_id
       WHERE fl.property_id = ${ctx.propertyId}::uuid AND fl.business_date = ${d}::date AND fl.kind = 'CHARGE'
       GROUP BY fl.code, tc."group"
       ORDER BY tc."group", fl.code`;
    const payments = await this.payments(ctx.propertyId, d);
    const sum = (k: 'base' | 'tax' | 'total') => charges.reduce((s, c) => s.plus(dec(c[k])), ZERO);
    return {
      charges: charges.map((c) => ({ code: c.code, group: c.group, count: c.count, base: fmt(dec(c.base)), tax: fmt(dec(c.tax)), total: fmt(dec(c.total)) })),
      payments: payments.map((p) => ({ ...p, amount: fmt(p.amount) })),
      totals: { base: fmt(sum('base')), tax: fmt(sum('tax')), total: fmt(sum('total')), payments: fmt(payments.reduce((s, p) => s.plus(p.amount), ZERO)) },
    };
  }

  // ---------- High balance ----------
  private async highBalance(ctx: ReportContext) {
    const limit = await getSetting(this.db, ctx.propertyId, SETTINGS.highBalanceLimit);
    if (limit <= 0) return { limit, rows: [] };
    const rows = await this.db.$queryRaw<
      { id: string; number: string; type: string; name: string; room: string | null; reservation_id: string | null; balance: Prisma.Decimal; credit_limit: Prisma.Decimal | null }[]
    >`
      SELECT f.id, f.number, f.type::text AS type, f.name, rm.number AS room, f.reservation_id, b.balance,
             (SELECT min(a.credit_limit) FROM ar_accounts a WHERE a.company_id = f.company_id AND a.property_id = f.property_id) AS credit_limit
        FROM folios f
        JOIN (SELECT folio_id, sum(amount) AS balance FROM folio_lines WHERE property_id = ${ctx.propertyId}::uuid GROUP BY folio_id) b ON b.folio_id = f.id
        LEFT JOIN reservation_rooms rr ON rr.id = f.reservation_room_id
        LEFT JOIN rooms rm ON rm.id = rr.room_id
       WHERE f.property_id = ${ctx.propertyId}::uuid AND f.status = 'OPEN' AND b.balance > ${limit}
       ORDER BY b.balance DESC
       LIMIT 200`;
    return {
      limit,
      rows: rows.map((r) => ({
        folioId: r.id,
        number: r.number,
        type: r.type,
        name: r.name,
        room: r.room,
        reservationId: r.reservation_id,
        balance: fmt(dec(r.balance)),
        creditLimit: r.credit_limit === null ? null : fmt(dec(r.credit_limit)),
      })),
    };
  }

  // ---------- Rate variance ----------
  private async rateVariance(ctx: ReportContext) {
    const { propertyId, businessDate } = ctx;
    const d = toDbDate(businessDate);
    const weekend = (await getSetting(this.db, propertyId, SETTINGS.weekendNights)).includes(weekdayOf(businessDate));
    const nights = await this.db.reservationNight.findMany({
      where: { date: d, reservationRoom: { propertyId, status: 'CHECKED_IN' } },
      include: {
        reservationRoom: {
          select: {
            id: true,
            roomTypeId: true,
            ratePlanId: true,
            adults: true,
            children: true,
            rateOverride: true,
            guestName: true,
            room: { select: { number: true } },
            roomType: { select: { code: true, baseOccupancy: true } },
            ratePlan: { select: { code: true } },
            reservation: { select: { id: true, number: true, groupId: true, guest: { select: { fullName: true } } } },
          },
        },
      },
    });
    const rows = [];
    for (const n of nights) {
      const l = n.reservationRoom;
      const price = await this.db.ratePlanPrice.findUnique({ where: { ratePlanId_roomTypeId: { ratePlanId: l.ratePlanId, roomTypeId: l.roomTypeId } } });
      if (!price) continue;
      const day = await this.db.rateDay.findUnique({ where: { ratePlanId_roomTypeId_date: { ratePlanId: l.ratePlanId, roomTypeId: l.roomTypeId, date: d } } });
      const base = day?.amount ?? (weekend ? (price.weekendAmount ?? price.weekdayAmount) : price.weekdayAmount);
      const rack = dec(base)
        .plus(dec(price.extraAdultAmount).times(Math.max(0, l.adults - l.roomType.baseOccupancy)))
        .plus(dec(price.extraChildAmount).times(l.children));
      const actual = dec(n.amount);
      if (actual.equals(rack)) continue;
      let reason: 'OVERRIDE' | 'GROUP' | 'CHANGED' = 'CHANGED';
      if (l.rateOverride) reason = 'OVERRIDE';
      else if (l.reservation.groupId) {
        const block = await this.db.groupBlock.findFirst({ where: { groupId: l.reservation.groupId, roomTypeId: l.roomTypeId, date: d, rate: { not: null } }, select: { date: true } });
        if (block) reason = 'GROUP';
      }
      const variance = actual.minus(rack);
      rows.push({
        reservationId: l.reservation.id,
        number: l.reservation.number,
        room: l.room?.number ?? null,
        guest: l.guestName ?? l.reservation.guest.fullName,
        ratePlan: l.ratePlan.code,
        roomType: l.roomType.code,
        rack: fmt(rack),
        actual: fmt(actual),
        variance: fmt(variance),
        variancePct: pct(variance, rack),
        reason,
      });
    }
    rows.sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '', 'en', { numeric: true }));
    return { rows, checked: nights.length };
  }

  // ---------- No-show & pembatalan ----------
  private async noShowCancel(ctx: ReportContext) {
    const { propertyId } = ctx;
    const fromAudit = new Map(ctx.noShows.map((n) => [n.reservationId, n]));
    const manual = await this.db.reservation.findMany({
      where: { propertyId, status: 'CANCELLED', cancelledAt: { gt: ctx.windowStart }, id: { notIn: [...fromAudit.keys()] } },
      select: { id: true },
    });
    const ids = [...fromAudit.keys(), ...manual.map((m) => m.id)];
    if (!ids.length) return { rows: [] };
    const list = await this.db.reservation.findMany({
      where: { id: { in: ids } },
      select: { id: true, number: true, status: true, cancelPenalty: true, cancelReason: true, guest: { select: { fullName: true } }, _count: { select: { rooms: true } } },
      orderBy: { number: 'asc' },
    });
    const deposits = await this.db.reservationDeposit.groupBy({ by: ['reservationId'], where: { reservationId: { in: ids } }, _sum: { amount: true } });
    const depBy = new Map(deposits.map((x) => [x.reservationId, dec(x._sum.amount)]));
    const folios = await this.db.folio.findMany({ where: { reservationId: { in: ids }, type: 'NON_GUEST' }, select: { reservationId: true, number: true } });
    const folioBy = new Map(folios.map((f) => [f.reservationId!, f.number]));
    return {
      rows: list.map((r) => {
        const a = fromAudit.get(r.id);
        const partial = a?.status === 'PARTIAL_NO_SHOW';
        return {
          reservationId: r.id,
          number: r.number,
          guest: r.guest.fullName,
          status: partial ? ('PARTIAL_NO_SHOW' as const) : (r.status as 'NO_SHOW' | 'CANCELLED'),
          source: a ? ('NIGHT_AUDIT' as const) : ('MANUAL' as const),
          rooms: a?.rooms ?? r._count.rooms,
          penalty: partial ? '0.00' : fmt(dec(r.cancelPenalty)),
          deposits: fmt(depBy.get(r.id) ?? ZERO),
          penaltyFolio: folioBy.get(r.id) ?? null,
          reason: r.cancelReason,
        };
      }),
    };
  }
}

