/**
 * Night audit: tutup hari operasional hotel.
 *
 * Urutan (setiap langkah aman diulang; audit yang gagal dilanjutkan dari langkah yang belum selesai):
 *  1. Pemeriksaan: shift kasir terbuka, due-out belum check-out, periode fiskal, kedatangan tertunda → memblokir
 *  2. No-show: kedatangan s/d business date yang belum check-in
 *       TENTATIVE → CANCELLED tanpa denda; CONFIRMED/GUARANTEED → NO_SHOW + denda no-show rate plan,
 *       folio denda dibuat otomatis (deposit langsung dipakai). Kamar yang tidak datang di reservasi yang
 *       sebagian sudah check-in → baris kamar NO_SHOW tanpa denda.
 *  3. Room charge malam ini (routing berlaku)
 *  4. Kamar terisi → terisi kotor (setting housekeeping)
 *  5. Snapshot laporan
 *  6. Business date maju satu hari + audit COMPLETED dalam satu transaksi
 */
import { recordAudit } from '../../core/audit/audit.service.js';
import { assertPeriodOpen } from '../../core/accounting/fiscal-period.js';
import { advanceBusinessDate, getBusinessDate } from '../../core/business-date/business-date.service.js';
import type { ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import { Prisma, type Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { translate } from '../../core/i18n/messages.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import { StayService } from '../front-desk/stays.js';
import { rollHousekeeping } from '../housekeeping/housekeeping.service.js';
import { setHkSource } from '../housekeeping/room-state.js';
import { noShowPenalty, TaxCalculator } from '../reservations/pricing.js';
import { OPEN_STATUSES } from '../reservations/reservations.schema.js';
import { ReservationService } from '../reservations/reservations.service.js';
import { REPORT_KINDS, type CHECK_CODES, type ReportKind } from './night-audit.schema.js';
import { NightAuditReports, type NoShowItem } from './reports.js';

type Tx = Prisma.TransactionClient;
type CheckCode = (typeof CHECK_CODES)[number];

/** Audit RUNNING tanpa aktivitas selama ini dianggap terhenti (server mati) dan boleh dilanjutkan. */
const STALE_MS = 10 * 60_000;
const MAX_ITEMS = 50;

interface Steps {
  noShowItems?: NoShowItem[];
  noShow?: { noShow: number; cancelled: number; partial: number; penaltyFolios: number; penalty: string };
  roomCharges?: { posted: number; skipped: number; total: string };
  housekeeping?: { rooms: number };
  reports?: { created: number };
}

interface Check {
  code: CheckCode;
  severity: 'BLOCK' | 'WARN';
  count: number;
  items: { id: string; label: string; reservationId: string | null; folioId: string | null }[];
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const isStale = (a: { status: string; updatedAt: Date }, now = Date.now()) => a.status === 'RUNNING' && now - a.updatedAt.getTime() > STALE_MS;

export class NightAuditService {
  private readonly stays: StayService;
  private readonly reservations: ReservationService;
  private readonly reports: NightAuditReports;

  constructor(private readonly db: Db) {
    this.stays = new StayService(db);
    this.reservations = new ReservationService(db);
    this.reports = new NightAuditReports(db);
  }

  // ---------- Pemeriksaan ----------
  async preview(propertyId: string) {
    const bdv = await getBusinessDate(this.db, propertyId);
    const bd = bdv.businessDate;
    const d = toDbDate(bd);
    const settings = {
      autoNoShow: await getSetting(this.db, propertyId, SETTINGS.autoNoShow),
      requireCashierClosed: await getSetting(this.db, propertyId, SETTINGS.requireCashierClosed),
      occupiedToDirty: await getSetting(this.db, propertyId, SETTINGS.occupiedToDirty),
      highBalanceLimit: await getSetting(this.db, propertyId, SETTINGS.highBalanceLimit),
    };
    const audit = await this.db.nightAudit.findUnique({ where: { propertyId_businessDate: { propertyId, businessDate: d } } });
    const checks: Check[] = [];
    const push = (code: CheckCode, severity: 'BLOCK' | 'WARN', items: Check['items']) => {
      if (items.length) checks.push({ code, severity, count: items.length, items: items.slice(0, MAX_ITEMS) });
    };

    if (audit?.status === 'RUNNING' && !isStale(audit)) push('AUDIT_RUNNING', 'BLOCK', [{ id: audit.id, label: bd, reservationId: null, folioId: null }]);

    const shifts = await this.db.cashierShift.findMany({ where: { propertyId, status: 'OPEN' }, include: { user: { select: { fullName: true } } }, orderBy: { openedAt: 'asc' } });
    if (settings.requireCashierClosed) push('OPEN_SHIFTS', 'BLOCK', shifts.map((s) => ({ id: s.id, label: `${s.number} · ${s.user.fullName}`, reservationId: null, folioId: null })));

    const dueOuts = await this.db.reservationRoom.findMany({
      where: { propertyId, status: 'CHECKED_IN', departureDate: { lte: d } },
      include: { room: { select: { number: true } }, reservation: { select: { number: true, guest: { select: { fullName: true } } } } },
      orderBy: { departureDate: 'asc' },
    });
    push(
      'DUE_OUTS',
      'BLOCK',
      dueOuts.map((l) => ({ id: l.id, label: `${l.room?.number ?? '—'} · ${l.guestName ?? l.reservation.guest.fullName} · ${l.reservation.number}`, reservationId: l.reservationId, folioId: null })),
    );

    const periodIssue = async (date: string) => {
      try {
        await assertPeriodOpen(this.db, propertyId, date);
        return null;
      } catch (e) {
        if (e instanceof AppError && e.code === 'PERIOD_NOT_OPEN') return [{ id: date.slice(0, 7), label: date.slice(0, 7), reservationId: null, folioId: null }];
        throw e;
      }
    };
    push('PERIOD_NOT_OPEN', 'BLOCK', (await periodIssue(bd)) ?? []);
    const next = addDays(bd, 1);
    if (next.slice(0, 7) !== bd.slice(0, 7)) push('NEXT_PERIOD_NOT_OPEN', 'WARN', (await periodIssue(next)) ?? []);

    const candidates = await this.noShowCandidates(propertyId, d);
    const candidateItems = candidates.map((l) => ({
      id: l.id,
      label: `${l.reservation.number} · ${l.guestName ?? l.reservation.guest.fullName} · ${l.roomType.code}${l.room ? ` ${l.room.number}` : ''}`,
      reservationId: l.reservationId,
      folioId: null,
    }));
    push(settings.autoNoShow ? 'NO_SHOWS' : 'PENDING_ARRIVALS', settings.autoNoShow ? 'WARN' : 'BLOCK', candidateItems);

    const zero = await this.db.reservationNight.findMany({
      where: { date: d, amount: 0, reservationRoom: { propertyId, status: 'CHECKED_IN' } },
      include: { reservationRoom: { select: { id: true, reservationId: true, guestName: true, room: { select: { number: true } }, reservation: { select: { guest: { select: { fullName: true } } } } } } },
    });
    push(
      'ZERO_RATE',
      'WARN',
      zero.map((n) => ({ id: n.reservationRoom.id, label: `${n.reservationRoom.room?.number ?? '—'} · ${n.reservationRoom.guestName ?? n.reservationRoom.reservation.guest.fullName}`, reservationId: n.reservationRoom.reservationId, folioId: null })),
    );

    if (settings.highBalanceLimit > 0) {
      const high = await this.db.$queryRaw<{ id: string; number: string; name: string; reservation_id: string | null; balance: Prisma.Decimal }[]>`
        SELECT f.id, f.number, f.name, f.reservation_id, b.balance
          FROM folios f
          JOIN (SELECT folio_id, sum(amount) AS balance FROM folio_lines WHERE property_id = ${propertyId}::uuid GROUP BY folio_id) b ON b.folio_id = f.id
         WHERE f.property_id = ${propertyId}::uuid AND f.status = 'OPEN' AND b.balance > ${settings.highBalanceLimit}
         ORDER BY b.balance DESC`;
      push('HIGH_BALANCE', 'WARN', high.map((f) => ({ id: f.id, label: `${f.number} · ${f.name} · ${fmt(f.balance)}`, reservationId: f.reservation_id, folioId: f.id })));
    }

    const discrepancies = await this.db.hkDiscrepancy.findMany({ where: { propertyId, status: 'OPEN' }, include: { room: { select: { number: true } } }, orderBy: { createdAt: 'asc' } });
    push('HK_DISCREPANCIES', 'WARN', discrepancies.map((x) => ({ id: x.id, label: `${x.room.number} · ${x.kind}${x.note ? ` · ${x.note}` : ''}`, reservationId: null, folioId: null })));

    const inHouse = await this.db.reservationRoom.count({ where: { propertyId, status: 'CHECKED_IN' } });
    const [pending] = await this.db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n
        FROM reservation_nights rn JOIN reservation_rooms rr ON rr.id = rn.reservation_room_id
       WHERE rr.property_id = ${propertyId}::uuid AND rr.status = 'CHECKED_IN' AND rn.date = ${d}::date AND rn.amount > 0
         AND NOT EXISTS (SELECT 1 FROM folio_lines fl WHERE fl.reservation_room_id = rr.id AND fl.night_date = rn.date)`;

    return {
      businessDate: bd,
      nextBusinessDate: next,
      lastNightAuditAt: bdv.lastNightAuditAt,
      canRun: !checks.some((c) => c.severity === 'BLOCK'),
      audit: audit ? await this.present(audit) : null,
      checks,
      counts: { inHouse, roomChargesPending: pending?.n ?? 0, noShowCandidates: candidates.length, dueOuts: dueOuts.length, openShifts: shifts.length },
      settings,
    };
  }

  /** Kamar yang seharusnya sudah datang (s/d business date) tetapi belum check-in. */
  private noShowCandidates(propertyId: string, d: Date) {
    return this.db.reservationRoom.findMany({
      where: { propertyId, status: { in: [...OPEN_STATUSES] }, arrivalDate: { lte: d } },
      include: {
        roomType: { select: { code: true } },
        room: { select: { number: true } },
        reservation: { select: { number: true, guest: { select: { fullName: true } } } },
      },
      orderBy: [{ arrivalDate: 'asc' }, { lineNo: 'asc' }],
    });
  }

  // ---------- Jalankan ----------
  async run(actor: ActorInfo, businessDate: string) {
    const { propertyId } = actor.property;
    const current = (await getBusinessDate(this.db, propertyId)).businessDate;
    if (businessDate !== current) throw new AppError(409, 'NIGHT_AUDIT_DATE_MISMATCH', undefined, { current }, { date: businessDate, current });
    const preview = await this.preview(propertyId);
    const blocking = preview.checks.filter((c) => c.severity === 'BLOCK');
    if (blocking.length) throw new AppError(409, 'NIGHT_AUDIT_BLOCKED', undefined, { checks: blocking }, { count: blocking.length });

    const audit = await this.claim(actor, current);
    const steps = (audit.steps ?? {}) as Steps;
    const save = (tx: Tx | Db, s: Steps) => tx.nightAudit.update({ where: { id: audit.id }, data: { steps: json(s) } });
    try {
      if (!steps.noShow) {
        steps.noShow = await this.noShows(actor, audit.id, current, steps);
        await save(this.db, steps);
      }
      if (!steps.roomCharges) {
        const r = await this.stays.postRoomCharges(actor);
        steps.roomCharges = { posted: r.posted, skipped: r.skipped, total: r.total };
        await save(this.db, steps);
      }
      if (!steps.housekeeping) {
        steps.housekeeping = { rooms: (await getSetting(this.db, propertyId, SETTINGS.occupiedToDirty)) ? await this.occupiedToDirty(actor) : 0 };
        await save(this.db, steps);
      }
      if (!steps.reports) {
        steps.reports = { created: await this.snapshot(audit.id, propertyId, current, steps.noShowItems ?? []) };
        await save(this.db, steps);
      }
      await this.db.$transaction(async (tx) => {
        const next = await advanceBusinessDate(tx, propertyId, current);
        const hk = await rollHousekeeping(tx, propertyId, next, actor.userId);
        await tx.nightAudit.update({ where: { id: audit.id }, data: { status: 'COMPLETED', completedAt: new Date(), steps: json(steps) } });
        await recordAudit(tx, {
          category: 'SYSTEM',
          action: 'night_audit.complete',
          propertyId,
          userId: actor.userId,
          deviceId: actor.deviceId,
          entity: 'night_audit',
          entityId: audit.id,
          after: json({ businessDate: current, next, ...summary(steps), roomBlocks: hk }),
          ...(actor.ip ? { ip: actor.ip } : {}),
        });
      });
    } catch (e) {
      const code = e instanceof AppError ? e.code : 'INTERNAL_ERROR';
      const message = (e instanceof AppError ? translate(e.code, 'id', e.params) : undefined) ?? (e instanceof Error ? e.message : String(e));
      await this.db.nightAudit.update({ where: { id: audit.id }, data: { status: 'FAILED', error: { code, message: message.slice(0, 500) }, steps: json(steps) } });
      throw e;
    }
    return this.view(propertyId, current);
  }

  /** Ambil hak menjalankan audit tanggal ini: buat baru, atau lanjutkan yang gagal / terhenti. */
  private async claim(actor: ActorInfo, bd: string) {
    const { propertyId } = actor.property;
    const where = { propertyId_businessDate: { propertyId, businessDate: toDbDate(bd) } };
    const existing = await this.db.nightAudit.findUnique({ where });
    if (!existing) {
      try {
        return await this.db.nightAudit.create({ data: { id: newId(), propertyId, businessDate: toDbDate(bd), startedBy: actor.userId } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new AppError(409, 'NIGHT_AUDIT_RUNNING', undefined, undefined, { date: bd });
        throw e;
      }
    }
    const r = await this.db.nightAudit.updateMany({
      where: { id: existing.id, OR: [{ status: 'FAILED' }, { status: 'RUNNING', updatedAt: { lt: new Date(Date.now() - STALE_MS) } }] },
      data: { status: 'RUNNING', attempts: { increment: 1 }, error: Prisma.DbNull, startedBy: actor.userId, startedAt: new Date() },
    });
    if (r.count === 0) throw new AppError(409, 'NIGHT_AUDIT_RUNNING', undefined, undefined, { date: bd });
    return this.db.nightAudit.findUniqueOrThrow({ where });
  }

  // ---------- Langkah 2: no-show ----------
  private async noShows(actor: ActorInfo, auditId: string, bd: string, steps: Steps) {
    const { propertyId } = actor.property;
    const items = (steps.noShowItems ??= []);
    const candidates = await this.noShowCandidates(propertyId, toDbDate(bd));
    const byReservation = new Map<string, string[]>();
    for (const l of candidates) byReservation.set(l.reservationId, [...(byReservation.get(l.reservationId) ?? []), l.id]);
    const calc = new TaxCalculator(this.db);

    for (const [reservationId, lineIds] of byReservation) {
      const r = await this.db.reservation.findUniqueOrThrow({
        where: { id: reservationId },
        include: { rooms: { include: { ratePlan: true, nights: { orderBy: { date: 'asc' } } }, orderBy: { lineNo: 'asc' } } },
      });
      const open = r.rooms.filter((l) => (OPEN_STATUSES as readonly string[]).includes(l.status));
      const started = r.rooms.some((l) => l.status === 'CHECKED_IN' || l.status === 'CHECKED_OUT');
      const whole = !started && open.every((l) => lineIds.includes(l.id));
      let item: NoShowItem;
      let penalty = ZERO;

      if (!whole) {
        item = { reservationId, status: 'PARTIAL_NO_SHOW', rooms: lineIds.length };
      } else if (r.status === 'TENTATIVE') {
        item = { reservationId, status: 'CANCELLED', rooms: open.length };
      } else {
        item = { reservationId, status: 'NO_SHOW', rooms: open.length };
        for (const l of open) {
          const totals = await calc.totals(
            l.ratePlan.transactionCodeId,
            l.nights.map((n) => ({ date: fromDbDate(n.date), amount: new Decimal(n.amount) })),
          );
          penalty = penalty.plus(noShowPenalty(l.ratePlan, totals));
        }
      }

      await this.db.$transaction(async (tx) => {
        if (item.status === 'PARTIAL_NO_SHOW') {
          await tx.reservationRoom.updateMany({ where: { id: { in: lineIds } }, data: { status: 'NO_SHOW' } });
          await tx.reservation.update({ where: { id: reservationId }, data: { version: { increment: 1 }, updatedBy: actor.userId } });
        } else if (item.status === 'CANCELLED') {
          await tx.reservationRoom.updateMany({ where: { id: { in: open.map((l) => l.id) } }, data: { status: 'CANCELLED' } });
          await tx.reservation.update({
            where: { id: reservationId },
            data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: 'Night audit: tentative tidak datang', cancelPenalty: ZERO, version: { increment: 1 }, updatedBy: actor.userId },
          });
        } else {
          await tx.reservationRoom.updateMany({ where: { id: { in: open.map((l) => l.id) } }, data: { status: 'NO_SHOW' } });
          await tx.reservation.update({
            where: { id: reservationId },
            data: { status: 'NO_SHOW', noShowAt: new Date(), noShowBy: actor.userId, cancelPenalty: penalty, version: { increment: 1 }, updatedBy: actor.userId },
          });
        }
        await recordAudit(tx, {
          category: 'DATA',
          action: item.status === 'CANCELLED' ? 'reservation.cancel' : 'reservation.no_show',
          propertyId,
          userId: actor.userId,
          deviceId: actor.deviceId,
          entity: 'reservation',
          entityId: reservationId,
          before: { status: r.status },
          after: json({ status: item.status, lines: item.status === 'PARTIAL_NO_SHOW' ? lineIds : open.map((l) => l.id), penalty: fmt(penalty), businessDate: bd, source: 'night_audit' }),
          ...(actor.ip ? { ip: actor.ip } : {}),
        });
        items.push(item);
        await tx.nightAudit.update({ where: { id: auditId }, data: { steps: json(steps) } });
      });
    }

    // folio denda no-show (aman diulang: hanya yang belum punya folio denda)
    let penaltyFolios = 0;
    let total = ZERO;
    for (const it of items.filter((i) => i.status === 'NO_SHOW')) {
      const r = await this.db.reservation.findUniqueOrThrow({ where: { id: it.reservationId }, select: { cancelPenalty: true } });
      const amount = new Decimal(r.cancelPenalty ?? 0);
      total = total.plus(amount);
      if (amount.lte(0)) continue;
      if (await this.db.folio.findFirst({ where: { reservationId: it.reservationId, type: 'NON_GUEST' }, select: { id: true } })) continue;
      await this.reservations.penaltyFolio(actor, it.reservationId);
      penaltyFolios++;
    }
    return {
      noShow: items.filter((i) => i.status === 'NO_SHOW').length,
      cancelled: items.filter((i) => i.status === 'CANCELLED').length,
      partial: items.filter((i) => i.status === 'PARTIAL_NO_SHOW').length,
      penaltyFolios,
      penalty: fmt(total),
    };
  }

  // ---------- Langkah 4: housekeeping ----------
  private async occupiedToDirty(actor: ActorInfo) {
    const { propertyId } = actor.property;
    const lines = await this.db.reservationRoom.findMany({ where: { propertyId, status: 'CHECKED_IN', roomId: { not: null } }, select: { roomId: true } });
    return this.db.$transaction(async (tx) => {
      await setHkSource(tx, 'NIGHT_AUDIT', 'Night audit');
      const r = await tx.room.updateMany({
        where: { propertyId, id: { in: lines.map((l) => l.roomId!) }, hkStatus: 'OCCUPIED_CLEAN' },
        data: { hkStatus: 'OCCUPIED_DIRTY', version: { increment: 1 }, updatedBy: actor.userId },
      });
      return r.count;
    });
  }

  // ---------- Langkah 5: laporan ----------
  private async snapshot(auditId: string, propertyId: string, bd: string, noShows: NoShowItem[]) {
    const existing = new Set((await this.db.nightAuditReport.findMany({ where: { nightAuditId: auditId }, select: { kind: true } })).map((r) => r.kind));
    if (REPORT_KINDS.every((k) => existing.has(k))) return 0;
    const bdv = await getBusinessDate(this.db, propertyId);
    // audit pertama: tanpa batas bawah (pembatalan sebelum go-live ikut sekali)
    const windowStart = bdv.lastNightAuditAt ?? new Date(0);
    const data = await this.reports.build({ propertyId, businessDate: bd, windowStart, noShows });
    const missing = REPORT_KINDS.filter((k) => !existing.has(k));
    await this.db.nightAuditReport.createMany({
      data: missing.map((kind) => ({ id: newId(), nightAuditId: auditId, propertyId, businessDate: toDbDate(bd), kind, data: json(data[kind]) })),
    });
    return missing.length;
  }

  // ---------- Baca ----------
  private async present(a: { id: string; businessDate: Date; status: string; attempts: number; steps: unknown; error: unknown; startedAt: Date; startedBy: string; completedAt: Date | null }) {
    const user = await this.db.user.findUnique({ where: { id: a.startedBy }, select: { id: true, fullName: true } });
    return {
      id: a.id,
      businessDate: fromDbDate(a.businessDate),
      status: a.status as 'RUNNING' | 'COMPLETED' | 'FAILED',
      attempts: a.attempts,
      steps: summary((a.steps ?? {}) as Steps),
      error: (a.error ?? null) as { code: string; message: string } | null,
      startedAt: a.startedAt,
      startedBy: user,
      completedAt: a.completedAt,
    };
  }

  async list(propertyId: string, q: { limit: number; before?: string | undefined }) {
    const rows = await this.db.nightAudit.findMany({
      where: { propertyId, ...(q.before ? { businessDate: { lt: toDbDate(q.before) } } : {}) },
      orderBy: { businessDate: 'desc' },
      take: q.limit,
    });
    const out = [];
    for (const r of rows) out.push(await this.present(r));
    return out;
  }

  async view(propertyId: string, date: string) {
    const a = await this.db.nightAudit.findUnique({ where: { propertyId_businessDate: { propertyId, businessDate: toDbDate(date) } } });
    if (!a) throw new AppError(404, 'NOT_FOUND');
    const reports = await this.db.nightAuditReport.findMany({ where: { nightAuditId: a.id }, select: { kind: true } });
    const kinds = new Set(reports.map((r) => r.kind));
    return { ...(await this.present(a)), reports: REPORT_KINDS.filter((k) => kinds.has(k)) };
  }

  async report(propertyId: string, date: string, kind: ReportKind) {
    const r = await this.db.nightAuditReport.findFirst({ where: { propertyId, businessDate: toDbDate(date), kind } });
    if (!r) throw new AppError(404, 'NOT_FOUND');
    return { kind: r.kind, businessDate: fromDbDate(r.businessDate), createdAt: r.createdAt, data: r.data };
  }
}

/** Ringkasan langkah untuk API (tanpa daftar internal). */
function summary(s: Steps) {
  return {
    ...(s.noShow ? { noShow: s.noShow } : {}),
    ...(s.roomCharges ? { roomCharges: s.roomCharges } : {}),
    ...(s.housekeeping ? { housekeeping: s.housekeeping } : {}),
    ...(s.reports ? { reports: s.reports } : {}),
  };
}
