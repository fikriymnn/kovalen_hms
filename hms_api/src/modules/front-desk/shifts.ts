/**
 * Shift kasir: buka dengan modal awal, semua pembayaran & deposit tercatat di shift,
 * tutup dengan uang tunai hasil hitung. Selisih (lebih/kurang) tercatat.
 */
import { Router, type Request } from 'express';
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
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import { closeShiftSchema, openShiftSchema, shiftQuerySchema, shiftViewSchema } from './front-desk.schema.js';

const canSeeAll = (req: Request) => propertyOf(req).permissions.has(permissionKey('cashier_shift', 'approve'));

export class ShiftService {
  constructor(private readonly db: Db) {}

  /** Uang diterima per transaction code dalam shift (pembayaran folio + deposit reservasi + pelunasan city ledger tunai). */
  async summary(shiftId: string) {
    const lines = await this.db.folioLine.groupBy({ by: ['transactionCodeId'], where: { shiftId, kind: 'PAYMENT' }, _sum: { amount: true }, _count: { _all: true } });
    const deposits = await this.db.reservationDeposit.groupBy({ by: ['transactionCodeId'], where: { shiftId }, _sum: { amount: true }, _count: { _all: true } });
    // pembayaran AR yang di-void tidak lagi dihitung sebagai uang diterima
    const arPayments = await this.db.arPayment.groupBy({ by: ['transactionCodeId'], where: { shiftId, voidedAt: null }, _sum: { amount: true }, _count: { _all: true } });
    const byCode = new Map<string, { count: number; amount: Decimal }>();
    for (const l of lines) {
      if (!l.transactionCodeId) continue;
      const cur = byCode.get(l.transactionCodeId) ?? { count: 0, amount: ZERO };
      // pembayaran tersimpan negatif (mengurangi saldo folio) → uang diterima = kebalikannya; refund/void ikut mengurangi
      byCode.set(l.transactionCodeId, { count: cur.count + l._count._all, amount: cur.amount.minus(new Decimal(l._sum.amount ?? 0)) });
    }
    for (const d of [...deposits, ...arPayments]) {
      const cur = byCode.get(d.transactionCodeId) ?? { count: 0, amount: ZERO };
      byCode.set(d.transactionCodeId, { count: cur.count + d._count._all, amount: cur.amount.plus(new Decimal(d._sum.amount ?? 0)) });
    }
    const codes = await this.db.transactionCode.findMany({ where: { id: { in: [...byCode.keys()] } }, select: { id: true, code: true, isCash: true } });
    return codes
      .map((c) => ({ code: c.code, isCash: c.isCash, count: byCode.get(c.id)!.count, amount: byCode.get(c.id)!.amount }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  async view(propertyId: string, id: string) {
    const s = await this.db.cashierShift.findFirst({ where: { id, propertyId }, include: { user: { select: { id: true, fullName: true } } } });
    if (!s) throw new AppError(404, 'NOT_FOUND');
    const summary = await this.summary(id);
    const expected = s.expectedCash ?? summary.filter((x) => x.isCash).reduce((sum, x) => sum.plus(x.amount), new Decimal(s.openingCash));
    return {
      id: s.id,
      number: s.number,
      user: s.user,
      businessDate: fromDbDate(s.businessDate),
      status: s.status,
      openingCash: fmt(s.openingCash),
      expectedCash: fmt(expected),
      countedCash: s.countedCash === null ? null : fmt(s.countedCash),
      difference: s.countedCash === null ? null : fmt(new Decimal(s.countedCash).minus(expected)),
      note: s.note,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      summary: summary.map((x) => ({ ...x, amount: fmt(x.amount) })),
    };
  }

  async current(propertyId: string, userId: string) {
    const s = await this.db.cashierShift.findFirst({ where: { propertyId, userId, status: 'OPEN' }, select: { id: true } });
    return s ? this.view(propertyId, s.id) : null;
  }

  async list(propertyId: string, q: z.infer<typeof shiftQuerySchema>, userId: string | null) {
    const bd = q.businessDate ?? (await getBusinessDate(this.db, propertyId)).businessDate;
    const rows = await this.db.cashierShift.findMany({
      where: { propertyId, ...(userId ? { userId } : {}), OR: [{ businessDate: toDbDate(bd) }, { status: 'OPEN' }] },
      orderBy: { openedAt: 'desc' },
      select: { id: true },
    });
    const out = [];
    for (const r of rows) out.push(await this.view(propertyId, r.id));
    return out;
  }

  async open(actor: ActorInfo, openingCash: string) {
    const propertyId = actor.property.propertyId;
    if (await this.db.cashierShift.findFirst({ where: { propertyId, userId: actor.userId, status: 'OPEN' }, select: { id: true } })) {
      throw new AppError(409, 'SHIFT_ALREADY_OPEN');
    }
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const id = newId();
    await this.db.$transaction(async (tx) => {
      const n = await tx.cashierShift.count({ where: { propertyId, businessDate: toDbDate(bd) } });
      const property = await tx.property.findUniqueOrThrow({ where: { id: propertyId }, select: { code: true } });
      const number = `SH/${property.code}/${bd.replaceAll('-', '').slice(2)}/${String(n + 1).padStart(2, '0')}`;
      await tx.cashierShift.create({ data: { id, propertyId, number, userId: actor.userId, businessDate: toDbDate(bd), openingCash } });
      await recordAudit(tx, {
        category: 'DATA',
        action: 'cashier_shift.open',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'cashier_shift',
        entityId: id,
        after: { number, openingCash },
      });
    });
    return this.view(propertyId, id);
  }

  async close(actor: ActorInfo, id: string, body: z.infer<typeof closeShiftSchema>, canCloseOthers: boolean) {
    const propertyId = actor.property.propertyId;
    const s = await this.db.cashierShift.findFirst({ where: { id, propertyId } });
    if (!s) throw new AppError(404, 'NOT_FOUND');
    if (s.userId !== actor.userId && !canCloseOthers) throw new AppError(403, 'FORBIDDEN');
    if (s.status !== 'OPEN') throw new AppError(409, 'SHIFT_CLOSED');
    const current = await this.view(propertyId, id);
    await this.db.$transaction(async (tx) => {
      const r = await tx.cashierShift.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'CLOSED', closedAt: new Date(), closedBy: actor.userId, countedCash: body.countedCash, expectedCash: current.expectedCash, note: body.note ?? null },
      });
      if (r.count === 0) throw new AppError(409, 'SHIFT_CLOSED');
      await recordAudit(tx, {
        category: 'DATA',
        action: 'cashier_shift.close',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'cashier_shift',
        entityId: id,
        after: { expectedCash: current.expectedCash, countedCash: body.countedCash, difference: fmt(new Decimal(body.countedCash).minus(current.expectedCash)) },
        ...(body.note ? { reason: body.note } : {}),
      });
    });
    return this.view(propertyId, id);
  }
}

export function shiftRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new ShiftService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const emit = (res: Parameters<typeof queueEvent>[0], req: Request, id: string) =>
    queueEvent(res, { type: 'cashier_shift.updated', propertyId: propertyOf(req).propertyId, feature: 'cashier_shift', payload: { id } });

  router.get('/current', requirePermission('cashier_shift', 'read'), async (req, res) => {
    res.json({ shift: await service.current(propertyOf(req).propertyId, actorInfo(req).userId) });
  });
  router.get('/', requirePermission('cashier_shift', 'read'), async (req, res) => {
    const q = shiftQuerySchema.parse(req.query);
    res.json(await service.list(propertyOf(req).propertyId, q, q.mine || !canSeeAll(req) ? actorInfo(req).userId : null));
  });
  router.get('/:id', requirePermission('cashier_shift', 'read'), async (req, res) => {
    const s = await service.view(propertyOf(req).propertyId, idParamSchema.parse(req.params).id);
    if (s.user.id !== actorInfo(req).userId && !canSeeAll(req)) throw new AppError(403, 'FORBIDDEN');
    res.json(s);
  });
  router.post('/', requirePermission('cashier_shift', 'create'), async (req, res) => {
    const s = await service.open(actorInfo(req), openShiftSchema.parse(req.body).openingCash);
    emit(res, req, s.id);
    res.status(201).json(s);
  });
  router.post('/:id/close', requirePermission('cashier_shift', 'update'), async (req, res) => {
    const s = await service.close(actorInfo(req), idParamSchema.parse(req.params).id, closeShiftSchema.parse(req.body), canSeeAll(req));
    emit(res, req, s.id);
    res.json(s);
  });
  return router;
}

const tags = ['Cashier'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const view = { description: 'Shift', content: jsonContent(shiftViewSchema) };

export const shiftPaths: ZodOpenApiPathsObject = {
  '/api/v1/cashier-shifts': {
    get: {
      tags,
      summary: 'Daftar shift kasir',
      description: 'Shift pada business date (default hari ini) dan semua shift yang masih terbuka. Tanpa `cashier_shift:approve` hanya shift sendiri.',
      requestParams: { ...header, query: shiftQuerySchema },
      responses: { '200': { description: 'Shift', content: jsonContent(z.array(shiftViewSchema)) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Buka shift',
      requestParams: header,
      requestBody: { content: jsonContent(openShiftSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('SHIFT_ALREADY_OPEN') },
    },
  },
  '/api/v1/cashier-shifts/current': {
    get: {
      tags,
      summary: 'Shift saya yang sedang terbuka',
      requestParams: header,
      responses: { '200': { description: 'Shift atau null', content: jsonContent(z.object({ shift: shiftViewSchema.nullable() })) }, ...protectedErrors },
    },
  },
  '/api/v1/cashier-shifts/{id}': {
    get: { tags, summary: 'Detail & rekap shift', requestParams: withId, responses: { '200': view, ...protectedErrors } },
  },
  '/api/v1/cashier-shifts/{id}/close': {
    post: {
      tags,
      summary: 'Tutup shift',
      description: 'Isi uang tunai hasil hitung; selisih dengan uang tunai seharusnya dicatat. Menutup shift orang lain butuh `cashier_shift:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(closeShiftSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('SHIFT_CLOSED') },
    },
  },
};
