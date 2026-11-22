/**
 * Profil perusahaan dan travel agent. Berlaku untuk seluruh organisasi (seperti profil tamu);
 * akun city ledger (piutang) dibuat per hotel di modul city-ledger.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { actorInfo, idParamSchema, type ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { fmt } from '../../core/money.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { companyQuerySchema, companyViewSchema, contractViewSchema, createCompanySchema, putContractsSchema, updateCompanySchema } from './companies.schema.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';

type CompanyRow = Prisma.CompanyGetPayload<{ include: { arAccounts: true } }>;

const present = (c: CompanyRow) => {
  const { createdBy: _c, updatedBy: _u, arAccounts, ...rest } = c;
  const a = arAccounts[0];
  return {
    ...rest,
    arAccount: a ? { id: a.id, code: a.code, creditLimit: a.creditLimit === null ? null : fmt(a.creditLimit), termDays: a.termDays, creditHold: a.creditHold, isActive: a.isActive } : null,
  };
};

export class CompanyService {
  constructor(private readonly db: Db) {}

  private include(propertyId: string) {
    return { arAccounts: { where: { propertyId } } } as const;
  }

  async list(organizationId: string, propertyId: string, q: z.infer<typeof companyQuerySchema>) {
    const rows = await this.db.company.findMany({
      where: {
        organizationId,
        ...(q.includeInactive ? {} : { isActive: true }),
        ...(q.type ? { type: q.type } : {}),
        ...(q.q
          ? {
              OR: [
                { code: { contains: q.q, mode: 'insensitive' } },
                { name: { contains: q.q, mode: 'insensitive' } },
                { city: { contains: q.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: this.include(propertyId),
      orderBy: [{ name: 'asc' }],
      take: q.limit,
    });
    return rows.map(present);
  }

  async get(organizationId: string, propertyId: string, id: string) {
    const row = await this.db.company.findFirst({ where: { id, organizationId }, include: this.include(propertyId) });
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return present(row);
  }

  async create(actor: ActorInfo, body: z.infer<typeof createCompanySchema>) {
    const { organizationId, propertyId } = actor.property;
    const id = newId();
    await this.db.$transaction(async (tx) => {
      await tx.company.create({ data: { id, organizationId, ...body, createdBy: actor.userId, updatedBy: actor.userId } });
      await this.audit(tx, actor, 'company.create', id, undefined, body);
    });
    return this.get(organizationId, propertyId, id);
  }

  async update(actor: ActorInfo, id: string, body: z.infer<typeof updateCompanySchema>) {
    const { organizationId, propertyId } = actor.property;
    const current = await this.get(organizationId, propertyId, id);
    const { version, ...changes } = body;
    await this.db.$transaction(async (tx) => {
      const r = await tx.company.updateMany({ where: { id, organizationId, version }, data: { ...changes, version: { increment: 1 }, updatedBy: actor.userId } });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, (current as Record<string, unknown>)[k]]));
      await this.audit(tx, actor, 'company.update', id, before, changes);
    });
    return this.get(organizationId, propertyId, id);
  }

  // ---------- Rate kontrak ----------
  async contracts(organizationId: string, propertyId: string, id: string) {
    await this.get(organizationId, propertyId, id);
    const rows = await this.db.companyRatePlan.findMany({
      where: { companyId: id, ratePlan: { propertyId } },
      include: { ratePlan: { select: { code: true, name: true, restricted: true, sortOrder: true } } },
    });
    rows.sort((a, b) => a.ratePlan.sortOrder - b.ratePlan.sortOrder || a.ratePlan.code.localeCompare(b.ratePlan.code));
    return rows.map((r) => ({
      ratePlanId: r.ratePlanId,
      code: r.ratePlan.code,
      name: r.ratePlan.name as { id: string; en?: string },
      restricted: r.ratePlan.restricted,
      validFrom: r.validFrom ? fromDbDate(r.validFrom) : null,
      validTo: r.validTo ? fromDbDate(r.validTo) : null,
    }));
  }

  async putContracts(actor: ActorInfo, id: string, body: z.infer<typeof putContractsSchema>) {
    const { organizationId, propertyId } = actor.property;
    await this.get(organizationId, propertyId, id);
    const ids = body.ratePlans.map((r) => r.ratePlanId);
    if (new Set(ids).size !== ids.length) throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'ratePlans', message: 'Rate plan ganda' }]);
    const plans = await this.db.ratePlan.count({ where: { id: { in: ids }, propertyId } });
    if (plans !== ids.length) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'ratePlanId' });
    for (const r of body.ratePlans) if (r.validFrom && r.validTo && r.validTo < r.validFrom) throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'validTo', message: 'Sebelum validFrom' }]);
    const before = await this.contracts(organizationId, propertyId, id);
    await this.db.$transaction(async (tx) => {
      const r = await tx.company.updateMany({ where: { id, organizationId, version: body.version }, data: { version: { increment: 1 }, updatedBy: actor.userId } });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      await tx.companyRatePlan.deleteMany({ where: { companyId: id, ratePlan: { propertyId } } });
      if (body.ratePlans.length) {
        await tx.companyRatePlan.createMany({
          data: body.ratePlans.map((p) => ({ companyId: id, ratePlanId: p.ratePlanId, validFrom: p.validFrom ? toDbDate(p.validFrom) : null, validTo: p.validTo ? toDbDate(p.validTo) : null })),
        });
      }
      await this.audit(tx, actor, 'company.rate_plans', id, { ratePlans: before.map((b) => ({ code: b.code, validFrom: b.validFrom, validTo: b.validTo })) }, body.ratePlans);
    });
    return this.contracts(organizationId, propertyId, id);
  }

  private audit(tx: Prisma.TransactionClient, actor: ActorInfo, action: string, id: string, before: object | undefined, after: object) {
    return recordAudit(tx, {
      category: 'DATA',
      action,
      propertyId: actor.property.propertyId,
      userId: actor.userId,
      deviceId: actor.deviceId,
      entity: 'company',
      entityId: id,
      ...(before ? { before: JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue } : {}),
      after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }
}

export function companyRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new CompanyService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const ctx = (req: Request) => propertyOf(req);
  const emit = (res: Response, req: Request, type: string, row: { id: string; version: number }) =>
    queueEvent(res, { type, propertyId: ctx(req).propertyId, feature: 'company', payload: { id: row.id, version: row.version } });

  router.get('/', requirePermission('company', 'read'), async (req, res) => {
    res.json(await service.list(ctx(req).organizationId, ctx(req).propertyId, companyQuerySchema.parse(req.query)));
  });
  router.get('/:id', requirePermission('company', 'read'), async (req, res) => {
    res.json(await service.get(ctx(req).organizationId, ctx(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.post('/', requirePermission('company', 'create'), async (req, res) => {
    const row = await service.create(actorInfo(req), createCompanySchema.parse(req.body));
    emit(res, req, 'company.created', row);
    res.status(201).json(row);
  });
  router.get('/:id/rate-plans', requirePermission('company', 'read'), async (req, res) => {
    res.json(await service.contracts(ctx(req).organizationId, ctx(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.put('/:id/rate-plans', requirePermission('company', 'update'), async (req, res) => {
    const id = idParamSchema.parse(req.params).id;
    const rows = await service.putContracts(actorInfo(req), id, putContractsSchema.parse(req.body));
    queueEvent(res, { type: 'company.updated', propertyId: ctx(req).propertyId, feature: 'company', payload: { id } });
    res.json(rows);
  });
  router.patch('/:id', requirePermission('company', 'update'), async (req, res) => {
    const row = await service.update(actorInfo(req), idParamSchema.parse(req.params).id, updateCompanySchema.parse(req.body));
    emit(res, req, 'company.updated', row);
    res.json(row);
  });
  return router;
}

const tags = ['Companies'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };

export const companyPaths: ZodOpenApiPathsObject = {
  '/api/v1/companies': {
    get: {
      tags,
      summary: 'Daftar perusahaan & travel agent',
      description: 'Profil berlaku untuk seluruh organisasi. `arAccount` = akun city ledger di hotel aktif. Butuh izin `company:read`.',
      requestParams: { ...header, query: companyQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(z.array(companyViewSchema)) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Tambah perusahaan / travel agent',
      description: 'Kode unik dalam organisasi. Butuh izin `company:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createCompanySchema) },
      responses: { '201': { description: 'Dibuat', content: jsonContent(companyViewSchema) }, ...protectedErrors, '409': errorResponse('DUPLICATE_VALUE') },
    },
  },
  '/api/v1/companies/{id}/rate-plans': {
    get: {
      tags,
      summary: 'Rate kontrak perusahaan di hotel aktif',
      requestParams: withId,
      responses: { '200': { description: 'Kontrak', content: jsonContent(z.array(contractViewSchema)) }, ...protectedErrors },
    },
    put: {
      tags,
      summary: 'Ganti rate kontrak perusahaan',
      description:
        'Rate plan restricted hanya bisa dipakai reservasi/grup perusahaan yang kontraknya mencakup semua malam menginap. ' +
        'Masa berlaku kosong = tanpa batas. Butuh izin `company:update` dan `version` perusahaan.',
      requestParams: withId,
      requestBody: { content: jsonContent(putContractsSchema) },
      responses: { '200': { description: 'Kontrak', content: jsonContent(z.array(contractViewSchema)) }, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT') },
    },
  },
  '/api/v1/companies/{id}': {
    get: {
      tags,
      summary: 'Detail perusahaan',
      requestParams: withId,
      responses: { '200': { description: 'Detail', content: jsonContent(companyViewSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
    patch: {
      tags,
      summary: 'Ubah / nonaktifkan perusahaan',
      description: 'Butuh izin `company:update` dan `version` terakhir.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateCompanySchema) },
      responses: { '200': { description: 'Diubah', content: jsonContent(companyViewSchema) }, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT, DUPLICATE_VALUE') },
    },
  },
};
