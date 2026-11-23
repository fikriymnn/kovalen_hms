/**
 * Rate plan: harga dasar per tipe kamar (hari kerja / akhir pekan, extra adult/child),
 * kalender harga khusus per tanggal (harga, stop sell, min stay), serta kebijakan
 * pembatalan dan deposit.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { requirePermission } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, CrudService, crudPaths, crudRoutes, idParamSchema, type ActorInfo, type CrudResource, type CrudRow, type Tx } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { fmt } from '../../core/money.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import { stayNights, weekdayOf } from './pricing.js';
import {
  createRatePlanSchema,
  daysQuerySchema,
  putDaysSchema,
  putPricesSchema,
  rateDaySchema,
  ratePlanViewSchema,
  updateRatePlanSchema,
} from './reservations.schema.js';

const MAX_CALENDAR_DAYS = 400;

type PriceRow = { roomTypeId: string; weekdayAmount: unknown; weekendAmount: unknown; extraAdultAmount: unknown; extraChildAmount: unknown };

function presentPlan(row: CrudRow) {
  const r = row as CrudRow & { prices: PriceRow[]; cancelPercent: unknown; noShowPercent: unknown; depositPercent: unknown };
  const dec = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return {
    ...r,
    cancelPercent: dec(r.cancelPercent),
    noShowPercent: dec(r.noShowPercent),
    depositPercent: dec(r.depositPercent),
    prices: r.prices.map((p) => ({
      roomTypeId: p.roomTypeId,
      weekdayAmount: fmt(p.weekdayAmount as string),
      weekendAmount: p.weekendAmount === null ? null : fmt(p.weekendAmount as string),
      extraAdultAmount: fmt(p.extraAdultAmount as string),
      extraChildAmount: fmt(p.extraChildAmount as string),
    })),
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ratePlanResource: CrudResource<any, any, any> = {
  /* eslint-enable @typescript-eslint/no-explicit-any */
  entity: 'rate_plan',
  feature: 'rate_plan',
  path: '/rate-plans',
  tag: 'Rates',
  label: 'rate plan',
  delegate: (db: Db | Tx) => db.ratePlan,
  createSchema: createRatePlanSchema,
  updateSchema: updateRatePlanSchema,
  querySchema: z.object({}),
  viewSchema: ratePlanViewSchema,
  orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  include: { prices: { orderBy: { roomTypeId: 'asc' } } },
  present: presentPlan,
  validate: async ({ db, property }, data, current) => {
    if (data.transactionCodeId && data.transactionCodeId !== current?.transactionCodeId) {
      const code = await db.transactionCode.findFirst({ where: { id: data.transactionCodeId, propertyId: property.propertyId, isActive: true } });
      if (!code) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'transactionCodeId' });
      if (code.group !== 'ROOM') throw new AppError(400, 'RATE_PLAN_CODE_GROUP', undefined, { group: code.group });
    }
    const merged = { ...current, ...data } as Record<string, unknown>;
    if ((merged.cancelPenalty === 'PERCENT' && !merged.cancelPercent) || (merged.deposit === 'PERCENT' && !merged.depositPercent)) {
      throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'cancelPercent', message: 'Persen wajib diisi bila kebijakan PERCENT' }]);
    }
    if (merged.noShowPenalty === 'PERCENT' && !merged.noShowPercent) {
      throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'noShowPercent', message: 'Persen wajib diisi bila kebijakan PERCENT' }]);
    }
  },
};

async function bumpVersion(tx: Tx, actor: ActorInfo, id: string, version: number) {
  const r = await tx.ratePlan.updateMany({ where: { id, propertyId: actor.property.propertyId, version }, data: { version: { increment: 1 } } });
  if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
}

const auditPlan = (tx: Tx, actor: ActorInfo, action: string, id: string, after: object) =>
  recordAudit(tx, {
    category: 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity: 'rate_plan',
    entityId: id,
    after: JSON.parse(JSON.stringify(after)),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

async function assertRoomTypes(db: Db, propertyId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await db.roomType.count({ where: { id: { in: unique }, propertyId } });
  if (found !== unique.length) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'roomTypeId' });
}

export function ratePlanRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new CrudService(db, ratePlanResource);
  return crudRoutes(ratePlanResource, service, {
    tokens,
    access,
    extend: (router) => {
      // Ganti seluruh harga dasar
      router.put('/:id/prices', requirePermission('rate_plan', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = idParamSchema.parse(req.params);
        const body = putPricesSchema.parse(req.body);
        await service.get(actor.property, id);
        const typeIds = body.prices.map((p) => p.roomTypeId);
        if (new Set(typeIds).size !== typeIds.length) throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'prices', message: 'Tipe kamar duplikat' }]);
        await assertRoomTypes(db, propertyId, typeIds);

        await db.$transaction(async (tx) => {
          await bumpVersion(tx, actor, id, body.version);
          await tx.ratePlanPrice.deleteMany({ where: { ratePlanId: id } });
          if (body.prices.length) {
            await tx.ratePlanPrice.createMany({
              data: body.prices.map((p) => ({
                ratePlanId: id,
                roomTypeId: p.roomTypeId,
                weekdayAmount: p.weekdayAmount,
                weekendAmount: p.weekendAmount ?? null,
                extraAdultAmount: p.extraAdultAmount,
                extraChildAmount: p.extraChildAmount,
              })),
            });
          }
          await auditPlan(tx, actor, 'rate_plan.set_prices', id, { prices: body.prices });
        });
        queueEvent(res, { type: 'rate_plan.updated', propertyId, feature: 'rate_plan', payload: { id } });
        res.json(await service.view(actor.property, id));
      });

      // Kalender harga khusus / stop sell / min stay
      router.get('/:id/days', requirePermission('rate_plan', 'read'), async (req, res) => {
        const actor = actorInfo(req);
        const { id } = idParamSchema.parse(req.params);
        const q = daysQuerySchema.parse(req.query);
        if (q.to < q.from || stayNights(q.from, addDays(q.to, 1)).length > MAX_CALENDAR_DAYS) {
          throw new AppError(400, 'DATE_RANGE_INVALID', undefined, undefined, { max: MAX_CALENDAR_DAYS });
        }
        await service.get(actor.property, id);
        const rows = await db.rateDay.findMany({
          where: { ratePlanId: id, date: { gte: toDbDate(q.from), lte: toDbDate(q.to) }, ...(q.roomTypeId ? { roomTypeId: q.roomTypeId } : {}) },
          orderBy: [{ date: 'asc' }, { roomTypeId: 'asc' }],
        });
        res.json(
          rows.map((d) => ({
            roomTypeId: d.roomTypeId,
            date: fromDbDate(d.date),
            amount: d.amount === null ? null : fmt(d.amount),
            closed: d.closed,
            minStay: d.minStay,
          })),
        );
      });

      router.put('/:id/days', requirePermission('rate_plan', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = idParamSchema.parse(req.params);
        const body = putDaysSchema.parse(req.body);
        if (body.to < body.from) throw new AppError(400, 'DATE_RANGE_INVALID', undefined, undefined, { max: MAX_CALENDAR_DAYS });
        const bd = (await getBusinessDate(db, propertyId)).businessDate;
        if (body.from < bd) throw new AppError(400, 'DATE_BEFORE_BUSINESS_DATE', undefined, undefined, { businessDate: bd });
        const dates = stayNights(body.from, addDays(body.to, 1)).filter((d) => !body.weekdays?.length || body.weekdays.includes(weekdayOf(d)));
        if (dates.length > MAX_CALENDAR_DAYS) throw new AppError(400, 'DATE_RANGE_INVALID', undefined, undefined, { max: MAX_CALENDAR_DAYS });
        await service.get(actor.property, id);
        await assertRoomTypes(db, propertyId, body.roomTypeIds);

        const patch = {
          ...(body.amount !== undefined ? { amount: body.amount } : {}),
          ...(body.closed !== undefined ? { closed: body.closed } : {}),
          ...(body.minStay !== undefined ? { minStay: body.minStay } : {}),
        };
        const typeIds = [...new Set(body.roomTypeIds)];
        const setAmount = body.amount !== undefined;
        const setClosed = body.closed !== undefined;
        const setMinStay = body.minStay !== undefined;
        await db.$transaction(async (tx) => {
          await bumpVersion(tx, actor, id, body.version);
          // satu query untuk semua tipe × tanggal; kolom yang tidak dikirim tidak diubah
          await tx.$executeRaw`
            INSERT INTO rate_days (rate_plan_id, room_type_id, date, amount, closed, min_stay, updated_at)
            SELECT ${id}::uuid, t, d, ${setAmount ? (body.amount ?? null) : null}::numeric, ${body.closed ?? false}, ${setMinStay ? (body.minStay ?? null) : null}::int, now()
              FROM unnest(${typeIds}::uuid[]) AS t CROSS JOIN unnest(${dates}::date[]) AS d
            ON CONFLICT (rate_plan_id, room_type_id, date) DO UPDATE SET
              amount = CASE WHEN ${setAmount} THEN EXCLUDED.amount ELSE rate_days.amount END,
              closed = CASE WHEN ${setClosed} THEN EXCLUDED.closed ELSE rate_days.closed END,
              min_stay = CASE WHEN ${setMinStay} THEN EXCLUDED.min_stay ELSE rate_days.min_stay END,
              updated_at = now()`;
          // baris yang kembali ke default dihapus agar tabel tetap ringkas
          await tx.rateDay.deleteMany({ where: { ratePlanId: id, amount: null, closed: false, minStay: null } });
          await auditPlan(tx, actor, 'rate_plan.set_days', id, { from: body.from, to: body.to, weekdays: body.weekdays ?? null, roomTypeIds: body.roomTypeIds, ...patch });
        });
        queueEvent(res, { type: 'rate_plan.updated', propertyId, feature: 'rate_plan', payload: { id } });
        res.json({ updated: dates.length * typeIds.length });
      });
    },
  });
}

const withId = { header: propertyHeaderParams, path: idParamSchema };

export const ratePlanPaths: ZodOpenApiPathsObject = {
  ...crudPaths(ratePlanResource),
  '/api/v1/rate-plans/{id}/prices': {
    put: {
      tags: ['Rates'],
      summary: 'Atur harga dasar per tipe kamar',
      description: 'Ganti seluruh harga. Tipe kamar tanpa harga tidak bisa dijual dengan rate plan ini. Butuh izin `rate_plan:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(putPricesSchema) },
      responses: { '200': { description: 'Rate plan', content: jsonContent(ratePlanViewSchema) }, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT') },
    },
  },
  '/api/v1/rate-plans/{id}/days': {
    get: {
      tags: ['Rates'],
      summary: 'Kalender harga khusus',
      description: 'Hanya tanggal yang berbeda dari harga dasar. Maksimal 400 hari.',
      requestParams: { ...withId, query: daysQuerySchema },
      responses: { '200': { description: 'Hari khusus', content: jsonContent(z.array(rateDaySchema)) }, ...protectedErrors },
    },
    put: {
      tags: ['Rates'],
      summary: 'Ubah harga / stop sell / min stay untuk rentang tanggal',
      description:
        'Berlaku untuk tipe kamar terpilih pada rentang `from`–`to` (inklusif), bisa dibatasi ke hari tertentu (`weekdays`). ' +
        'Kirim `amount: null` untuk kembali ke harga dasar. Tidak boleh sebelum business date. Butuh izin `rate_plan:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(putDaysSchema) },
      responses: {
        '200': { description: 'Jumlah hari diubah', content: jsonContent(z.object({ updated: z.number().int() })) },
        ...protectedErrors,
        '409': errorResponse('VERSION_CONFLICT'),
      },
    },
  },
};
