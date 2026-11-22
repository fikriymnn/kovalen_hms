/** Profil hotel aktif: GET/PATCH /property */
import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { enqueueOutbox } from '../../core/outbox/outbox.js';
import { actorInfo } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { versionSchema } from './common.schema.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format HH:mm');
const timezone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Zona waktu IANA tidak dikenal' },
);
const opt = z.string().trim().max(200).nullable().optional();

export const propertyViewSchema = z
  .object({
    id: z.uuid(),
    organizationId: z.uuid(),
    code: z.string(),
    name: z.string(),
    legalName: z.string().nullable(),
    npwp: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    timezone: z.string(),
    baseCurrency: z.string(),
    defaultLanguage: z.string(),
    checkInTime: z.string(),
    checkOutTime: z.string(),
    isActive: z.boolean(),
    version: z.number().int(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'PropertyProfile' });

export const updatePropertyBodySchema = z
  .object({
    version: versionSchema,
    name: z.string().trim().min(1).max(150).optional(),
    legalName: opt,
    npwp: z.string().trim().regex(/^[0-9.-]{15,20}$/, 'NPWP 15/16 digit').nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    city: opt,
    phone: z.string().trim().max(30).nullable().optional(),
    email: z.email().max(200).nullable().optional(),
    timezone: timezone.optional().meta({ example: 'Asia/Jakarta' }),
    defaultLanguage: z.enum(['id', 'en']).optional(),
    checkInTime: time.optional().meta({ example: '14:00' }),
    checkOutTime: time.optional().meta({ example: '12:00' }),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdatePropertyRequest', description: 'Kode hotel dan mata uang dasar tidak bisa diubah di sini' });

export function propertyRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  const load = async (id: string) => {
    const p = await db.property.findUnique({ where: { id } });
    if (!p) throw new AppError(404, 'NOT_FOUND');
    return p;
  };

  router.get('/', requirePermission('property', 'read'), async (req, res) => {
    res.json(await load(propertyOf(req).propertyId));
  });

  router.patch('/', requirePermission('property', 'update'), async (req, res) => {
    const actor = actorInfo(req);
    const { version, ...changes } = updatePropertyBodySchema.parse(req.body);
    const id = actor.property.propertyId;
    const current = await load(id);
    await db.$transaction(async (tx) => {
      const r = await tx.property.updateMany({
        where: { id, version },
        data: { ...changes, version: { increment: 1 }, updatedBy: actor.userId },
      });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const fresh = await tx.property.findUniqueOrThrow({ where: { id } });
      // Profil hotel untuk direktori Cloud Hub (tanpa data tamu/transaksi)
      await enqueueOutbox(tx, {
        propertyId: id,
        entity: 'property',
        entityId: id,
        operation: 'UPSERT',
        payload: { code: fresh.code, name: fresh.name, city: fresh.city, timezone: fresh.timezone, version: fresh.version },
      });
      await recordAudit(tx, {
        category: 'DATA',
        action: 'property.update',
        propertyId: id,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'property',
        entityId: id,
        before: Object.fromEntries(Object.keys(changes).map((k) => [k, current[k as keyof typeof current] as string | null])),
        after: changes,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    const updated = await load(id);
    queueEvent(res, { type: 'property.updated', propertyId: id, feature: 'property', payload: { id, version: updated.version } });
    res.json(updated);
  });

  return router;
}

export const propertyPaths: ZodOpenApiPathsObject = {
  '/api/v1/property': {
    get: {
      tags: ['Master Data'],
      summary: 'Profil hotel aktif',
      description: 'Hotel ditentukan oleh header `X-Property-Id`. Butuh izin `property:read`.',
      requestParams: { header: propertyHeaderParams },
      responses: { '200': { description: 'Profil', content: jsonContent(propertyViewSchema) }, ...protectedErrors },
    },
    patch: {
      tags: ['Master Data'],
      summary: 'Ubah profil hotel aktif',
      description: 'Butuh izin `property:update` dan `version` terakhir.',
      requestParams: { header: propertyHeaderParams },
      requestBody: { content: jsonContent(updatePropertyBodySchema) },
      responses: {
        '200': { description: 'Diubah', content: jsonContent(propertyViewSchema) },
        ...protectedErrors,
        '409': errorResponse('VERSION_CONFLICT'),
      },
    },
  },
};
