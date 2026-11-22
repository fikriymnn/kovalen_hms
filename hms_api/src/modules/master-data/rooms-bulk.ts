/** POST /rooms/bulk: buat banyak kamar sekaligus, misal 101–120 di lantai 1. */
import type { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { recordAudit } from '../../core/audit/audit.service.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { requirePermission } from '../../core/auth/middleware.js';
import { actorInfo, assertReference } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { roomNumberSchema, roomResource } from './resources.js';

export const BULK_MAX = 200;

export const bulkRoomsBodySchema = z
  .object({
    roomTypeId: z.uuid(),
    floorId: z.uuid().nullable().optional(),
    from: z.number().int().min(0).max(99999).meta({ example: 101 }),
    to: z.number().int().min(0).max(99999).meta({ example: 120 }),
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{0,4}$/).default('').meta({ example: '' }),
    padding: z.number().int().min(0).max(5).default(0).meta({ description: 'Panjang angka dengan nol di depan, misal 3 → 001' }),
  })
  .refine((v) => v.to >= v.from, { message: '`to` harus ≥ `from`', path: ['to'] })
  .meta({ id: 'BulkCreateRoomsRequest' });

export function roomNumbers(body: { from: number; to: number; prefix: string; padding: number }): string[] {
  const out: string[] = [];
  for (let n = body.from; n <= body.to; n++) out.push(roomNumberSchema.parse(body.prefix + String(n).padStart(body.padding, '0')));
  return out;
}

export function extendRoomsBulk(db: Db) {
  return (router: Router) => {
    router.post('/bulk', requirePermission('room', 'create'), async (req, res) => {
      const actor = actorInfo(req);
      const body = bulkRoomsBodySchema.parse(req.body);
      const propertyId = actor.property.propertyId;
      const count = body.to - body.from + 1;
      if (count > BULK_MAX) throw new AppError(400, 'BULK_LIMIT', undefined, undefined, { max: BULK_MAX });

      await assertReference(db.roomType, body.roomTypeId, propertyId, 'roomTypeId');
      await assertReference(db.floor, body.floorId, propertyId, 'floorId');

      const numbers = roomNumbers(body);
      const existing = await db.room.findMany({ where: { propertyId, number: { in: numbers } }, select: { number: true } });
      if (existing.length > 0) {
        throw new AppError(409, 'DUPLICATE_VALUE', undefined, { numbers: existing.map((r) => r.number) });
      }

      const rows = numbers.map((number) => ({
        id: newId(),
        propertyId,
        roomTypeId: body.roomTypeId,
        floorId: body.floorId ?? null,
        number,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      }));
      await db.$transaction(async (tx) => {
        await tx.room.createMany({ data: rows });
        await recordAudit(tx, {
          category: 'DATA',
          action: 'room.bulk_create',
          propertyId,
          userId: actor.userId,
          deviceId: actor.deviceId,
          entity: 'room',
          after: { roomTypeId: body.roomTypeId, floorId: body.floorId ?? null, numbers },
          ...(actor.ip ? { ip: actor.ip } : {}),
        });
      });

      const created = await db.room.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        orderBy: { number: 'asc' },
        include: roomResource.include!,
      });
      queueEvent(res, { type: 'room.bulk_created', propertyId, feature: 'room', payload: { count: created.length } });
      res.status(201).json(created);
    });
  };
}

export const roomsBulkPaths: ZodOpenApiPathsObject = {
  '/api/v1/rooms/bulk': {
    post: {
      tags: ['Master Data'],
      summary: 'Tambah banyak kamar sekaligus',
      description:
        `Nomor = prefix + angka (from..to), maksimal ${BULK_MAX} kamar. Semua atau tidak sama sekali: ` +
        'bila ada nomor yang sudah dipakai, tidak ada yang dibuat. Butuh izin `room:create`.',
      requestParams: { header: propertyHeaderParams },
      requestBody: { content: jsonContent(bulkRoomsBodySchema) },
      responses: {
        '201': { description: 'Kamar yang dibuat', content: jsonContent(z.array(roomResource.viewSchema)) },
        ...protectedErrors,
        '400': errorResponse('VALIDATION_FAILED, BULK_LIMIT atau INVALID_REFERENCE'),
        '409': errorResponse('DUPLICATE_VALUE (details.numbers berisi nomor yang bentrok)'),
      },
    },
  },
};
