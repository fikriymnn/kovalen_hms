/**
 * Periode fiskal bulanan.
 *  OPEN → CLOSED (tutup buku; berurutan, bulan harus sudah lewat)
 *  CLOSED → OPEN (buka lagi; hanya periode tertutup terakhir, wajib alasan, butuh approve)
 *  CLOSED → LOCKED (kunci permanen setelah audit; berurutan, butuh approve)
 */
import { Router } from 'express';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { periodLabel } from '../../core/accounting/fiscal-period.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, idParamSchema, type ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { openYearBodySchema, periodActionBodySchema, periodListQuerySchema, reopenBodySchema } from './accounting.schema.js';

type Status = 'OPEN' | 'CLOSED' | 'LOCKED';
const ym = (p: { year: number; month: number }) => p.year * 100 + p.month;

export function fiscalPeriodRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  const load = async (propertyId: string, id: string) => {
    const p = await db.fiscalPeriod.findFirst({ where: { id, propertyId } });
    if (!p) throw new AppError(404, 'NOT_FOUND');
    return p;
  };

  const transition = async (
    actor: ActorInfo,
    id: string,
    version: number,
    to: Status,
    check: (p: Awaited<ReturnType<typeof load>>, others: { year: number; month: number; status: Status }[]) => void | Promise<void>,
    extra: { reason?: string } = {},
  ) => {
    const propertyId = actor.property.propertyId;
    const period = await load(propertyId, id);
    const others = await db.fiscalPeriod.findMany({ where: { propertyId }, select: { year: true, month: true, status: true } });
    await check(period, others);

    const now = new Date();
    const data: Prisma.FiscalPeriodUpdateManyMutationInput = { status: to, version: { increment: 1 } };
    if (to === 'CLOSED') Object.assign(data, { closedAt: now, closedBy: actor.userId });
    if (to === 'LOCKED') Object.assign(data, { lockedAt: now, lockedBy: actor.userId });
    if (to === 'OPEN') Object.assign(data, { closedAt: null, closedBy: null });

    await db.$transaction(async (tx) => {
      const r = await tx.fiscalPeriod.updateMany({ where: { id, propertyId, version }, data });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      await recordAudit(tx, {
        category: to === 'CLOSED' ? 'DATA' : 'APPROVAL',
        action: `fiscal_period.${to === 'CLOSED' ? 'close' : to === 'LOCKED' ? 'lock' : 'reopen'}`,
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'fiscal_period',
        entityId: id,
        before: { status: period.status },
        after: { status: to, period: periodLabel(period.year, period.month) },
        ...(extra.reason ? { reason: extra.reason } : {}),
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return load(propertyId, id);
  };

  // Event untuk setiap perubahan status periode (hanya terkirim bila respons sukses)
  router.use((req, res, next) => {
    if (req.method === 'POST' && /^\/[^/]+\/(close|reopen|lock)$/.test(req.path)) {
      queueEvent(res, { type: 'fiscal_period.updated', propertyId: req.header('x-property-id') ?? null, feature: 'fiscal_period', payload: { id: req.path.split('/')[1] } });
    }
    next();
  });

  router.get('/', requirePermission('fiscal_period', 'read'), async (req, res) => {
    const { year } = periodListQuerySchema.parse(req.query);
    res.json(
      await db.fiscalPeriod.findMany({
        where: { propertyId: propertyOf(req).propertyId, ...(year ? { year } : {}) },
        orderBy: [{ year: 'asc' }, { month: 'asc' }],
      }),
    );
  });

  // Buka tahun buku: membuat 12 periode OPEN
  router.post('/years', requirePermission('fiscal_period', 'update'), async (req, res) => {
    const actor = actorInfo(req);
    const propertyId = actor.property.propertyId;
    const { year } = openYearBodySchema.parse(req.body);
    const bdYear = Number((await getBusinessDate(db, propertyId)).businessDate.slice(0, 4));
    if (year > bdYear + 1 || year < bdYear - 10) throw new AppError(400, 'PERIOD_YEAR_OUT_OF_RANGE', undefined, { min: bdYear - 10, max: bdYear + 1 });
    if (await db.fiscalPeriod.count({ where: { propertyId, year } })) throw new AppError(409, 'PERIOD_EXISTS', undefined, { year }, { year });

    await db.$transaction(async (tx) => {
      await tx.fiscalPeriod.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId, year, month: i + 1 })) });
      await recordAudit(tx, {
        category: 'DATA',
        action: 'fiscal_period.open_year',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'fiscal_period',
        after: { year },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    queueEvent(res, { type: 'fiscal_period.updated', propertyId, feature: 'fiscal_period', payload: { year } });
    res.status(201).json(await db.fiscalPeriod.findMany({ where: { propertyId, year }, orderBy: { month: 'asc' } }));
  });

  router.post('/:id/close', requirePermission('fiscal_period', 'update'), async (req, res) => {
    const actor = actorInfo(req);
    const { version } = periodActionBodySchema.parse(req.body);
    const bd = (await getBusinessDate(db, actor.property.propertyId)).businessDate;
    res.json(
      await transition(actor, idParamSchema.parse(req.params).id, version, 'CLOSED', (p, others) => {
        if (p.status !== 'OPEN') throw new AppError(409, 'PERIOD_STATUS_INVALID', undefined, { status: p.status });
        // bulan harus sudah lewat menurut business date
        if (Number(bd.slice(0, 4)) * 100 + Number(bd.slice(5, 7)) <= ym(p)) throw new AppError(409, 'PERIOD_NOT_ENDED');
        const earlierOpen = others.filter((o) => ym(o) < ym(p) && o.status === 'OPEN');
        if (earlierOpen.length) throw new AppError(409, 'PERIOD_ORDER', undefined, { open: earlierOpen.map((o) => periodLabel(o.year, o.month)) });
      }),
    );
  });

  router.post('/:id/reopen', requirePermission('fiscal_period', 'approve'), async (req, res) => {
    const actor = actorInfo(req);
    const { version, reason } = reopenBodySchema.parse(req.body);
    res.json(
      await transition(
        actor,
        idParamSchema.parse(req.params).id,
        version,
        'OPEN',
        (p, others) => {
          if (p.status !== 'CLOSED') throw new AppError(409, 'PERIOD_STATUS_INVALID', undefined, { status: p.status });
          const laterClosed = others.filter((o) => ym(o) > ym(p) && o.status !== 'OPEN');
          if (laterClosed.length) throw new AppError(409, 'PERIOD_ORDER', undefined, { closed: laterClosed.map((o) => periodLabel(o.year, o.month)) });
        },
        { reason },
      ),
    );
  });

  router.post('/:id/lock', requirePermission('fiscal_period', 'approve'), async (req, res) => {
    const actor = actorInfo(req);
    const { version } = periodActionBodySchema.parse(req.body);
    res.json(
      await transition(actor, idParamSchema.parse(req.params).id, version, 'LOCKED', (p, others) => {
        if (p.status !== 'CLOSED') throw new AppError(409, 'PERIOD_STATUS_INVALID', undefined, { status: p.status });
        const earlierUnlocked = others.filter((o) => ym(o) < ym(p) && o.status !== 'LOCKED');
        if (earlierUnlocked.length) {
          throw new AppError(409, 'PERIOD_ORDER', undefined, { unlocked: earlierUnlocked.map((o) => periodLabel(o.year, o.month)) });
        }
      }),
    );
  });

  return router;
}
