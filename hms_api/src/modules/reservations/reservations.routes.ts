/** Route reservasi dan ketersediaan kamar. */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import { permissionKey } from '../../core/auth/permissions.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { actorInfo, idParamSchema } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { bookedByNight, groupHolds, heldByNight, roomCapacity, stayNights } from './pricing.js';
import { oooByNight } from '../housekeeping/room-state.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import {
  assignRoomSchema,
  availabilityQuerySchema,
  availabilitySchema,
  cancelSchema,
  createReservationSchema,
  depositSchema,
  historySchema,
  quoteResultSchema,
  quoteSchema,
  reservationListQuerySchema,
  reservationListSchema,
  reservationViewSchema,
  updateReservationSchema,
  versionBodySchema,
} from './reservations.schema.js';
import { ReservationService } from './reservations.service.js';
import { checkInRoute } from '../front-desk/stays.js';
import { FolioService } from '../front-desk/folios.js';
import { folioViewSchema } from '../front-desk/front-desk.schema.js';

const MAX_AVAILABILITY_NIGHTS = 62;

const can = (req: Request, action: 'approve') => propertyOf(req).permissions.has(permissionKey('reservation', action));

function emit(res: Response, req: Request, type: string, row: { id: string; version: number; status?: string }) {
  queueEvent(res, {
    type,
    propertyId: propertyOf(req).propertyId,
    feature: 'reservation',
    payload: { id: row.id, version: row.version, ...(row.status ? { status: row.status } : {}) },
  });
}

export async function availability(db: Db, propertyId: string, from: string, to: string) {
  const nights = stayNights(from, to);
  const types = await db.roomType.findMany({
    where: { propertyId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    select: { id: true, code: true, name: true },
  });
  const capacity = await roomCapacity(db, propertyId);
  const booked = await bookedByNight(db, propertyId, from, to);
  const ooo = await oooByNight(db, propertyId, from, to);
  const bd = (await getBusinessDate(db, propertyId)).businessDate;
  const held = heldByNight(await groupHolds(db, propertyId, from, to, bd));
  const overbookingLimit = await getSetting(db, propertyId, SETTINGS.overbookingLimit);
  return {
    from,
    to,
    overbookingLimit,
    roomTypes: types.map((t) => {
      const cap = capacity.get(t.id) ?? 0;
      return {
        roomTypeId: t.id,
        code: t.code,
        name: t.name,
        capacity: cap,
        nights: nights.map((date) => {
          const b = booked.get(`${t.id}|${date}`) ?? 0;
          const h = held.get(`${t.id}|${date}`) ?? 0;
          const o = ooo.get(`${t.id}|${date}`) ?? 0;
          return { date, booked: b, held: h, ooo: o, available: cap - o - b - h };
        }),
      };
    }),
  };
}

export function availabilityRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/', requirePermission('reservation', 'read'), async (req, res) => {
    const q = availabilityQuerySchema.parse(req.query);
    if (q.to <= q.from || stayNights(q.from, q.to).length > MAX_AVAILABILITY_NIGHTS) {
      throw new AppError(400, 'DATE_RANGE_INVALID', undefined, undefined, { max: MAX_AVAILABILITY_NIGHTS });
    }
    res.json(await availability(db, propertyOf(req).propertyId, q.from, q.to));
  });
  return router;
}

export function reservationRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new ReservationService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  router.get('/', requirePermission('reservation', 'read'), async (req, res) => {
    res.json(await service.list(propertyOf(req), reservationListQuerySchema.parse(req.query)));
  });
  router.post('/quote', requirePermission('reservation', 'read'), async (req, res) => {
    const body = quoteSchema.parse(req.body);
    res.json(await service.quote(propertyOf(req), body.rooms, can(req, 'approve'), body.groupId, body.companyId));
  });
  router.get('/:id', requirePermission('reservation', 'read'), async (req, res) => {
    res.json(await service.view(propertyOf(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.get('/:id/history', requirePermission('reservation', 'read'), async (req, res) => {
    res.json(await service.history(propertyOf(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.post('/', requirePermission('reservation', 'create'), async (req, res) => {
    const row = await service.create(actorInfo(req), createReservationSchema.parse(req.body), can(req, 'approve'));
    emit(res, req, 'reservation.created', row);
    res.status(201).json(row);
  });
  router.patch('/:id', requirePermission('reservation', 'update'), async (req, res) => {
    const row = await service.update(actorInfo(req), idParamSchema.parse(req.params).id, updateReservationSchema.parse(req.body), can(req, 'approve'));
    emit(res, req, 'reservation.updated', row);
    res.json(row);
  });
  router.post('/:id/confirm', requirePermission('reservation', 'update'), async (req, res) => {
    const row = await service.confirm(actorInfo(req), idParamSchema.parse(req.params).id, versionBodySchema.parse(req.body).version);
    emit(res, req, 'reservation.updated', row);
    res.json(row);
  });
  router.get('/:id/cancel-preview', requirePermission('reservation', 'read'), async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const propertyId = propertyOf(req).propertyId;
    const row = await service.view(propertyId, id);
    res.json({ penalty: (await service.penaltyOf(propertyId, id)).toFixed(2), deposit: row.totals.deposit });
  });
  router.post('/:id/cancel', requirePermission('reservation', 'update'), async (req, res) => {
    const row = await service.cancel(actorInfo(req), idParamSchema.parse(req.params).id, cancelSchema.parse(req.body), can(req, 'approve'));
    emit(res, req, 'reservation.updated', row);
    res.json(row);
  });
  router.put('/:id/rooms/:lineId/room', requirePermission('reservation', 'update'), async (req, res) => {
    const { id, lineId } = z.object({ id: z.uuid(), lineId: z.uuid() }).parse(req.params);
    const row = await service.assignRoom(actorInfo(req), id, lineId, assignRoomSchema.parse(req.body));
    emit(res, req, 'reservation.updated', row);
    res.json(row);
  });
  router.use(checkInRoute(db));
  router.post('/:id/deposits', requirePermission('reservation', 'update'), async (req, res) => {
    const row = await service.addDeposit(actorInfo(req), idParamSchema.parse(req.params).id, depositSchema.parse(req.body));
    emit(res, req, 'reservation.updated', row);
    res.status(201).json(row);
  });
  router.post('/:id/penalty-folio', requirePermission('folio', 'create'), async (req, res) => {
    const id = idParamSchema.parse(req.params).id;
    const folioId = await service.penaltyFolio(actorInfo(req), id);
    const folio = await new FolioService(db).view(propertyOf(req).propertyId, folioId);
    queueEvent(res, { type: 'folio.updated', propertyId: propertyOf(req).propertyId, feature: 'folio', payload: { id: folioId, reservationId: id } });
    queueEvent(res, { type: 'reservation.updated', propertyId: propertyOf(req).propertyId, feature: 'reservation', payload: { id } });
    res.status(201).json(folio);
  });
  return router;
}

// ---------- OpenAPI ----------
const tags = ['Reservations'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const view = { description: 'Reservasi', content: jsonContent(reservationViewSchema) };
const ruleErrors =
  'STAY_DATES_INVALID, ARRIVAL_BEFORE_BUSINESS_DATE, STAY_TOO_LONG, OCCUPANCY_EXCEEDED, ROOM_TYPE_MISMATCH, RATE_OVERRIDE_NIGHTS, INVALID_REFERENCE';
const conflictErrors = 'NO_AVAILABILITY, ROOM_ALREADY_BOOKED, ROOM_OUT_OF_ORDER, RATE_CLOSED, MIN_STAY_NOT_MET, RATE_NOT_AVAILABLE, DUPLICATE_VALUE, VERSION_CONFLICT';

export const reservationPaths: ZodOpenApiPathsObject = {
  '/api/v1/availability': {
    get: {
      tags,
      summary: 'Ketersediaan kamar per tipe per malam',
      description:
        '`available` = kamar aktif − kamar terpesan (TENTATIVE, CONFIRMED, GUARANTEED, CHECKED_IN) − `held` (sisa block grup yang belum di-pick-up, sampai cut-off). ' +
        'Maksimal 62 malam. Butuh izin `reservation:read`.',
      requestParams: { ...header, query: availabilityQuerySchema },
      responses: { '200': { description: 'Ketersediaan', content: jsonContent(availabilitySchema) }, ...protectedErrors },
    },
  },
  '/api/v1/reservations': {
    get: {
      tags,
      summary: 'Daftar reservasi',
      requestParams: { ...header, query: reservationListQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(reservationListSchema) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Buat reservasi',
      description:
        'Satu reservasi bisa berisi beberapa kamar. Harga per malam dikunci saat disimpan. ' +
        'Ketersediaan dicek per malam dengan kunci per tipe kamar, sehingga dua staf yang menyimpan bersamaan tidak bisa overbooking. ' +
        'Harga manual (`rooms[].nights`) butuh izin `reservation:approve`. Butuh izin `reservation:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createReservationSchema) },
      responses: { '201': view, ...protectedErrors, '400': errorResponse(ruleErrors), '409': errorResponse(conflictErrors) },
    },
  },
  '/api/v1/reservations/quote': {
    post: {
      tags,
      summary: 'Hitung harga (tanpa menyimpan)',
      description: 'Harga per malam, service & pajak, total dan deposit yang diminta. Tidak mengecek ketersediaan.',
      requestParams: header,
      requestBody: { content: jsonContent(quoteSchema) },
      responses: { '200': { description: 'Rincian harga', content: jsonContent(quoteResultSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/reservations/{id}': {
    get: { tags, summary: 'Detail reservasi', requestParams: withId, responses: { '200': view, ...protectedErrors, '404': errorResponse('NOT_FOUND') } },
    patch: {
      tags,
      summary: 'Ubah reservasi',
      description: 'Hanya status TENTATIVE, CONFIRMED atau GUARANTEED. Bila `rooms` dikirim, seluruh kamar diganti dan harga dihitung ulang.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateReservationSchema) },
      responses: { '200': view, ...protectedErrors, '400': errorResponse(ruleErrors), '409': errorResponse(`RESERVATION_STATUS_INVALID, ${conflictErrors}`) },
    },
  },
  '/api/v1/reservations/{id}/history': {
    get: {
      tags,
      summary: 'Riwayat perubahan',
      requestParams: withId,
      responses: { '200': { description: 'Riwayat', content: jsonContent(historySchema) }, ...protectedErrors },
    },
  },
  '/api/v1/reservations/{id}/confirm': {
    post: {
      tags,
      summary: 'Konfirmasi reservasi tentative',
      requestParams: withId,
      requestBody: { content: jsonContent(versionBodySchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('RESERVATION_STATUS_INVALID, VERSION_CONFLICT') },
    },
  },
  '/api/v1/reservations/{id}/cancel-preview': {
    get: {
      tags,
      summary: 'Denda pembatalan bila dibatalkan sekarang',
      requestParams: withId,
      responses: {
        '200': { description: 'Denda', content: jsonContent(z.object({ penalty: z.string(), deposit: z.string() })) },
        ...protectedErrors,
      },
    },
  },
  '/api/v1/reservations/{id}/cancel': {
    post: {
      tags,
      summary: 'Batalkan reservasi',
      description:
        'Denda dihitung dari kebijakan rate plan dan business date, lalu dicatat di reservasi (ditagihkan lewat folio di modul kasir). ' +
        '`waivePenalty` butuh izin `reservation:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(cancelSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('RESERVATION_STATUS_INVALID, VERSION_CONFLICT') },
    },
  },
  '/api/v1/reservations/{id}/rooms/{lineId}/room': {
    put: {
      tags,
      summary: 'Assign / lepas kamar',
      description: 'Kamar harus satu tipe, aktif, dan tidak dipakai reservasi lain pada malam yang sama (dijaga database).',
      requestParams: { header: propertyHeaderParams, path: z.object({ id: z.uuid(), lineId: z.uuid() }) },
      requestBody: { content: jsonContent(assignRoomSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('ROOM_ALREADY_BOOKED, ROOM_OUT_OF_ORDER, VERSION_CONFLICT') },
    },
  },
  '/api/v1/reservations/{id}/deposits': {
    post: {
      tags,
      summary: 'Terima deposit',
      description:
        'Jurnal otomatis lewat posting rule transaction code grup DEPOSIT (misal Dr Bank / Cr Deposit Tamu). ' +
        'Reservasi menjadi GUARANTEED. Deposit tidak bisa diubah atau dihapus.',
      requestParams: withId,
      requestBody: { content: jsonContent(depositSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('RESERVATION_STATUS_INVALID, SHIFT_REQUIRED, PERIOD_NOT_OPEN, VERSION_CONFLICT') },
    },
  },
  '/api/v1/reservations/{id}/penalty-folio': {
    post: {
      tags,
      summary: 'Tagih denda batal / no-show',
      description:
        'Membuat folio non-tamu berisi denda yang tercatat di reservasi (kode dari setting `frontOffice.cancellationChargeCode`, default RMNS) ' +
        'dan memakai semua deposit yang belum dipakai. Sisa tagihan dilunasi / di-CL lewat endpoint folio; kelebihan deposit di-refund. ' +
        'Satu folio denda per reservasi. Butuh izin `folio:create`.',
      requestParams: withId,
      responses: {
        '201': { description: 'Folio denda', content: jsonContent(folioViewSchema) },
        ...protectedErrors,
        '409': errorResponse('RESERVATION_STATUS_INVALID, PENALTY_NONE, PENALTY_FOLIO_EXISTS, TRANSACTION_CODE_INVALID, PERIOD_NOT_OPEN'),
      },
    },
  },
};
