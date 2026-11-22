/** Tipe pajak (CRUD factory) dan tarif bertanggal. */
import { queueEvent } from '../../core/events/event-bus.js';
import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { requirePermission } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, assertNotInUse, CrudService, crudPaths, crudRoutes, type CrudResource, type CrudRow, type Tx } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { Decimal } from '../../core/money.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import { emptyQuerySchema, updateOf } from '../master-data/common.schema.js';
import { createTaxRateBodySchema, rateParamSchema, taxRateViewSchema, taxTypeShape, taxTypeViewSchema } from './tax.schema.js';

type RateRow = { id: string; rate: Decimal; base: string; rounding: string; scale: number; effectiveFrom: Date; effectiveTo: Date | null };

const presentRate = (r: RateRow) => ({
  id: r.id,
  rate: new Decimal(r.rate).toFixed(6),
  base: r.base,
  rounding: r.rounding,
  scale: r.scale,
  effectiveFrom: fromDbDate(r.effectiveFrom),
  effectiveTo: r.effectiveTo ? fromDbDate(r.effectiveTo) : null,
});

function presentTaxType(row: CrudRow) {
  return { ...row, rates: (row.rates as RateRow[]).map(presentRate) };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const taxTypeResource: CrudResource<any, any, any> = {
  /* eslint-enable @typescript-eslint/no-explicit-any */
  entity: 'tax_type',
  feature: 'tax',
  path: '/tax-types',
  tag: 'Tax & Posting',
  label: 'tipe pajak',
  delegate: (db: Db | Tx) => db.taxType,
  createSchema: z.object(taxTypeShape).meta({ id: 'CreateTaxTypeRequest' }),
  updateSchema: updateOf(taxTypeShape, 'UpdateTaxTypeRequest'),
  querySchema: emptyQuerySchema,
  viewSchema: taxTypeViewSchema,
  orderBy: [{ sequence: 'asc' }, { code: 'asc' }],
  include: { rates: { orderBy: { effectiveFrom: 'desc' } } },
  present: presentTaxType,
  validate: async ({ db, property }, data, current) => {
    await assertNotInUse(data, current, [
      {
        label: 'transaction_code',
        count: () =>
          db.transactionCodeTax.count({ where: { taxTypeId: current!.id as string, transactionCode: { propertyId: property.propertyId, isActive: true } } }),
      },
    ]);
  },
};

export function taxTypeRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new CrudService(db, taxTypeResource);
  return crudRoutes(taxTypeResource, service, {
    tokens,
    access,
    extend: (router) => {
      // Jadwalkan tarif baru. Tarif lama otomatis berakhir sehari sebelumnya.
      router.post('/:id/rates', requirePermission('tax', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = z.object({ id: z.uuid() }).parse(req.params);
        const body = createTaxRateBodySchema.parse(req.body);
        await service.get(actor.property, id);
        const bd = (await getBusinessDate(db, propertyId)).businessDate;
        if (body.effectiveFrom < bd) throw new AppError(400, 'TAX_RATE_RETROACTIVE', undefined, { businessDate: bd }, { businessDate: bd });

        await db.$transaction(async (tx) => {
          const latest = await tx.taxRate.findFirst({ where: { taxTypeId: id }, orderBy: { effectiveFrom: 'desc' } });
          if (latest && fromDbDate(latest.effectiveFrom) >= body.effectiveFrom) {
            throw new AppError(409, 'TAX_RATE_OVERLAP', undefined, { latestFrom: fromDbDate(latest.effectiveFrom) });
          }
          if (latest) await tx.taxRate.update({ where: { id: latest.id }, data: { effectiveTo: toDbDate(addDays(body.effectiveFrom, -1)) } });
          const rate = new Decimal(body.ratePercent).div(100);
          const rateId = newId();
          await tx.taxRate.create({
            data: {
              id: rateId,
              taxTypeId: id,
              rate,
              base: body.base,
              rounding: body.rounding,
              scale: body.scale,
              effectiveFrom: toDbDate(body.effectiveFrom),
              createdBy: actor.userId,
            },
          });
          await recordAudit(tx, {
            category: 'DATA',
            action: 'tax_rate.create',
            propertyId,
            userId: actor.userId,
            deviceId: actor.deviceId,
            entity: 'tax_type',
            entityId: id,
            after: { rateId, rate: rate.toFixed(6), base: body.base, effectiveFrom: body.effectiveFrom },
            ...(actor.ip ? { ip: actor.ip } : {}),
          });
        });
        queueEvent(res, { type: 'tax_type.updated', propertyId, feature: 'tax', payload: { id } });
        res.status(201).json(await service.view(actor.property, id));
      });

      // Batalkan tarif terjadwal yang belum berlaku
      router.delete('/:id/rates/:rateId', requirePermission('tax', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id, rateId } = rateParamSchema.parse(req.params);
        await service.get(actor.property, id);
        const bd = (await getBusinessDate(db, propertyId)).businessDate;
        await db.$transaction(async (tx) => {
          const rates = await tx.taxRate.findMany({ where: { taxTypeId: id }, orderBy: { effectiveFrom: 'desc' } });
          const [latest, previous] = rates;
          if (!latest || latest.id !== rateId) throw new AppError(409, 'TAX_RATE_NOT_LATEST');
          if (fromDbDate(latest.effectiveFrom) <= bd) throw new AppError(409, 'TAX_RATE_ALREADY_EFFECTIVE');
          await tx.taxRate.delete({ where: { id: rateId } });
          if (previous) await tx.taxRate.update({ where: { id: previous.id }, data: { effectiveTo: null } });
          await recordAudit(tx, {
            category: 'DATA',
            action: 'tax_rate.cancel',
            propertyId,
            userId: actor.userId,
            deviceId: actor.deviceId,
            entity: 'tax_type',
            entityId: id,
            before: presentRate(latest),
            ...(actor.ip ? { ip: actor.ip } : {}),
          });
        });
        queueEvent(res, { type: 'tax_type.updated', propertyId, feature: 'tax', payload: { id } });
        res.json(await service.view(actor.property, id));
      });
    },
  });
}

export const taxTypePaths: ZodOpenApiPathsObject = {
  ...crudPaths(taxTypeResource),
  '/api/v1/tax-types/{id}/rates': {
    post: {
      tags: ['Tax & Posting'],
      summary: 'Jadwalkan tarif pajak baru',
      description:
        'Tarif tidak pernah diubah: tarif baru dijadwalkan dengan tanggal mulai, tarif lama otomatis berakhir sehari sebelumnya. ' +
        'Tidak boleh berlaku surut. Transaksi memakai tarif yang berlaku pada tanggalnya. Butuh izin `tax:update`.',
      requestParams: { header: propertyHeaderParams, path: z.object({ id: z.uuid() }) },
      requestBody: { content: jsonContent(createTaxRateBodySchema) },
      responses: {
        '201': { description: 'Tipe pajak beserta riwayat tarif', content: jsonContent(taxTypeViewSchema) },
        ...protectedErrors,
        '409': errorResponse('TAX_RATE_OVERLAP'),
      },
    },
  },
  '/api/v1/tax-types/{id}/rates/{rateId}': {
    delete: {
      tags: ['Tax & Posting'],
      summary: 'Batalkan tarif terjadwal',
      description: 'Hanya tarif terakhir yang belum berlaku. Tarif sebelumnya kembali berlaku tanpa batas. Butuh izin `tax:update`.',
      requestParams: { header: propertyHeaderParams, path: rateParamSchema },
      responses: {
        '200': { description: 'Tipe pajak', content: jsonContent(taxTypeViewSchema) },
        ...protectedErrors,
        '409': errorResponse('TAX_RATE_NOT_LATEST atau TAX_RATE_ALREADY_EFFECTIVE'),
      },
    },
  },
};

export { taxRateViewSchema };
