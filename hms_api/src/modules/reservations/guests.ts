/**
 * Profil tamu (guest profile). Berlaku untuk seluruh organisasi: tamu yang pernah menginap
 * di hotel lain dalam grup yang sama langsung dikenali. Izin tetap dicek per hotel aktif.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { actorInfo, idParamSchema } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { fromDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  createGuestSchema,
  guestDuplicateQuerySchema,
  guestDuplicateSchema,
  guestQuerySchema,
  guestViewSchema,
  updateGuestSchema,
} from './reservations.schema.js';
import { guestData } from './reservations.service.js';

type GuestRow = Prisma.GuestGetPayload<object>;

const presentGuest = (g: GuestRow) => {
  const { createdBy: _c, updatedBy: _u, ...rest } = g;
  return { ...rest, birthDate: g.birthDate ? fromDbDate(g.birthDate) : null };
};

export class GuestService {
  constructor(private readonly db: Db) {}

  async list(organizationId: string, q: z.infer<typeof guestQuerySchema>) {
    const term = q.q;
    const rows = await this.db.guest.findMany({
      where: {
        organizationId,
        ...(q.includeInactive ? {} : { isActive: true }),
        ...(term
          ? {
              OR: [
                { fullName: { contains: term, mode: 'insensitive' } },
                { email: { contains: term.toLowerCase() } },
                { phone: { contains: term.replace(/[\s()-]/g, '') } },
                { idNumber: { contains: term, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ fullName: 'asc' }],
      take: q.limit,
    });
    return rows.map(presentGuest);
  }

  async get(organizationId: string, id: string) {
    const row = await this.db.guest.findFirst({ where: { id, organizationId } });
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  /** Profil lain dengan telepon, email atau nomor identitas yang sama (cegah profil ganda). */
  async duplicates(organizationId: string, q: z.infer<typeof guestDuplicateQuerySchema>) {
    const or: Prisma.GuestWhereInput[] = [];
    if (q.phone) or.push({ phone: q.phone });
    if (q.email) or.push({ email: q.email });
    if (q.idNumber) or.push({ idNumber: { equals: q.idNumber, mode: 'insensitive' } });
    if (!or.length) return [];
    const rows = await this.db.guest.findMany({
      where: { organizationId, isActive: true, OR: or, ...(q.excludeId ? { id: { not: q.excludeId } } : {}) },
      take: 10,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((g) => ({
      id: g.id,
      fullName: g.fullName,
      phone: g.phone,
      email: g.email,
      idNumber: g.idNumber,
      matchedOn: [
        ...(q.phone && g.phone === q.phone ? (['phone'] as const) : []),
        ...(q.email && g.email === q.email ? (['email'] as const) : []),
        ...(q.idNumber && g.idNumber?.toLowerCase() === q.idNumber.toLowerCase() ? (['idNumber'] as const) : []),
      ],
    }));
  }

  async create(actor: ReturnType<typeof actorInfo>, body: z.infer<typeof createGuestSchema>) {
    const id = newId();
    const organizationId = actor.property.organizationId;
    await this.db.$transaction(async (tx) => {
      await tx.guest.create({ data: { id, organizationId, ...guestData(body), createdBy: actor.userId, updatedBy: actor.userId } });
      await this.audit(tx, actor, 'guest.create', id, undefined, body);
    });
    return presentGuest(await this.get(organizationId, id));
  }

  async update(actor: ReturnType<typeof actorInfo>, id: string, body: z.infer<typeof updateGuestSchema>) {
    const organizationId = actor.property.organizationId;
    const current = await this.get(organizationId, id);
    const { version, ...changes } = body;
    await this.db.$transaction(async (tx) => {
      const r = await tx.guest.updateMany({
        where: { id, organizationId, version },
        data: { ...guestData(changes), version: { increment: 1 }, updatedBy: actor.userId },
      });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, (current as Record<string, unknown>)[k]]));
      await this.audit(tx, actor, 'guest.update', id, before, changes);
    });
    return presentGuest(await this.get(organizationId, id));
  }

  private audit(tx: Prisma.TransactionClient, actor: ReturnType<typeof actorInfo>, action: string, id: string, before: object | undefined, after: object) {
    return recordAudit(tx, {
      category: 'DATA',
      action,
      propertyId: actor.property.propertyId,
      userId: actor.userId,
      deviceId: actor.deviceId,
      entity: 'guest',
      entityId: id,
      ...(before ? { before: JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue } : {}),
      after: after as Prisma.InputJsonValue,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }
}

export function guestRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new GuestService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const org = (req: Parameters<typeof propertyOf>[0]) => propertyOf(req).organizationId;
  const event = (res: Parameters<typeof queueEvent>[0], req: Parameters<typeof propertyOf>[0], type: string, row: { id: string; version: number }) =>
    queueEvent(res, { type, propertyId: propertyOf(req).propertyId, feature: 'guest', payload: { id: row.id, version: row.version } });

  router.get('/', requirePermission('guest', 'read'), async (req, res) => {
    res.json(await service.list(org(req), guestQuerySchema.parse(req.query)));
  });
  router.get('/duplicates', requirePermission('guest', 'read'), async (req, res) => {
    res.json(await service.duplicates(org(req), guestDuplicateQuerySchema.parse(req.query)));
  });
  router.get('/:id', requirePermission('guest', 'read'), async (req, res) => {
    res.json(presentGuest(await service.get(org(req), idParamSchema.parse(req.params).id)));
  });
  router.post('/', requirePermission('guest', 'create'), async (req, res) => {
    const row = await service.create(actorInfo(req), createGuestSchema.parse(req.body));
    event(res, req, 'guest.created', row);
    res.status(201).json(row);
  });
  router.patch('/:id', requirePermission('guest', 'update'), async (req, res) => {
    const row = await service.update(actorInfo(req), idParamSchema.parse(req.params).id, updateGuestSchema.parse(req.body));
    event(res, req, 'guest.updated', row);
    res.json(row);
  });
  return router;
}

const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };

export const guestPaths: ZodOpenApiPathsObject = {
  '/api/v1/guests': {
    get: {
      tags: ['Guests'],
      summary: 'Cari profil tamu',
      description: 'Profil tamu berlaku untuk seluruh organisasi (semua hotel dalam grup). Butuh izin `guest:read`.',
      requestParams: { ...header, query: guestQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(z.array(guestViewSchema)) }, ...protectedErrors },
    },
    post: {
      tags: ['Guests'],
      summary: 'Tambah profil tamu',
      description: 'Cek dulu `GET /guests/duplicates` agar tidak ada profil ganda. Butuh izin `guest:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createGuestSchema) },
      responses: { '201': { description: 'Dibuat', content: jsonContent(guestViewSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/guests/duplicates': {
    get: {
      tags: ['Guests'],
      summary: 'Cek profil ganda',
      description: 'Profil aktif dengan telepon, email atau nomor identitas yang sama.',
      requestParams: { ...header, query: guestDuplicateQuerySchema },
      responses: { '200': { description: 'Kemungkinan duplikat', content: jsonContent(z.array(guestDuplicateSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/guests/{id}': {
    get: {
      tags: ['Guests'],
      summary: 'Detail profil tamu',
      requestParams: withId,
      responses: { '200': { description: 'Detail', content: jsonContent(guestViewSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
    patch: {
      tags: ['Guests'],
      summary: 'Ubah / nonaktifkan profil tamu',
      description: 'Butuh izin `guest:update` dan `version` terakhir.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateGuestSchema) },
      responses: { '200': { description: 'Diubah', content: jsonContent(guestViewSchema) }, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT') },
    },
  },
};
