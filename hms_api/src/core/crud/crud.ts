/**
 * Factory CRUD untuk master data per hotel (gedung, lantai, kamar, ...).
 * Menjamin aturan yang sama untuk semua resource:
 *  - data selalu dibatasi ke hotel aktif (X-Property-Id)
 *  - izin <feature>:read / create / update
 *  - optimistic lock lewat `version`
 *  - tidak ada hapus: nonaktifkan dengan isActive = false
 *  - audit log untuk setiap create/update
 */
import { Router, type Request, type RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService, PropertyContext } from '../auth/access.js';
import { authOf, propertyOf, requireAuth, requirePermission, requireProperty } from '../auth/middleware.js';
import type { Feature } from '../auth/permissions.js';
import type { TokenService } from '../auth/tokens.js';
import { recordAudit } from '../audit/audit.service.js';
import { queueEvent } from '../events/event-bus.js';
import { newId } from '../db/id.js';
import type { Db } from '../db/prisma.js';
import { AppError } from '../errors/app-error.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../openapi/common.js';
import { jsonContent } from '../openapi/schemas.js';
import type { Prisma } from '../../generated/prisma/client.js';

export type Tx = Prisma.TransactionClient;

/** Bentuk minimal delegate Prisma yang dipakai factory (db.building, db.room, ...). */
export interface CrudDelegate {
  findMany(args: object): Promise<unknown[]>;
  findFirst(args: object): Promise<unknown>;
  create(args: object): Promise<unknown>;
  updateMany(args: object): Promise<{ count: number }>;
}

export interface CrudContext {
  db: Db | Tx;
  property: PropertyContext;
}

type Row = { id: string; version: number } & Record<string, unknown>;

export interface CrudResource<TCreate extends object, TUpdate extends { version: number }, TQuery extends object> {
  /** Nama entity untuk audit, misal "building" */
  entity: string;
  /** Kunci izin, misal "building" */
  feature: Feature;
  /** Path di bawah /api/v1, misal "/buildings" */
  path: string;
  tag: string;
  label: string;
  delegate: (db: Db | Tx) => CrudDelegate;
  createSchema: ZodType<TCreate>;
  updateSchema: ZodType<TUpdate>;
  /** Filter tambahan di query string (selain includeInactive) */
  querySchema: z.ZodObject;
  viewSchema: ZodType;
  orderBy: object;
  include?: object;
  where?: (query: TQuery) => object;
  /** Validasi referensi (misal floorId milik hotel aktif). `current` ada saat update. */
  validate?: (ctx: CrudContext, data: Partial<TCreate> & { isActive?: boolean }, current?: Row) => Promise<void>;
  /** Model punya kolom createdBy/updatedBy */
  stampUser?: boolean;
  /** Ubah baris database menjadi respons API (misal menambah field turunan) */
  present?: (row: Row) => unknown;
}

export const listBaseQuerySchema = z.object({
  includeInactive: z.stringbool().default(false).meta({ description: 'true = ikut tampilkan data nonaktif' }),
});

export const idParamSchema = z.object({ id: z.uuid() });

/**
 * Pastikan id rujukan milik hotel aktif dan masih aktif. Dipakai di validate().
 * Bila nilainya sama dengan data sekarang (update tanpa ganti rujukan), tidak dicek ulang.
 */
export async function assertReference(
  delegate: CrudDelegate,
  id: string | null | undefined,
  propertyId: string,
  field: string,
  currentValue?: unknown,
): Promise<void> {
  if (id === undefined || id === null || id === currentValue) return;
  const found = await delegate.findFirst({ where: { id, propertyId, isActive: true }, select: { id: true } });
  if (!found) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field });
}

/** Tolak nonaktifkan bila masih ada data aktif yang merujuk. */
export async function assertNotInUse(
  data: { isActive?: boolean },
  current: Record<string, unknown> | undefined,
  checks: { label: string; count: () => Promise<number> }[],
): Promise<void> {
  if (data.isActive !== false || !current || current.isActive === false) return;
  for (const check of checks) {
    const n = await check.count();
    if (n > 0) throw new AppError(409, 'IN_USE', undefined, { usedBy: check.label, count: n });
  }
}

export class CrudService<TCreate extends object, TUpdate extends { version: number }, TQuery extends object> {
  constructor(
    private readonly db: Db,
    private readonly r: CrudResource<TCreate, TUpdate, TQuery>,
  ) {}

  async list(property: PropertyContext, query: TQuery & { includeInactive: boolean }) {
    const { includeInactive, ...filters } = query;
    const rows = (await this.r.delegate(this.db).findMany({
      where: { propertyId: property.propertyId, ...(includeInactive ? {} : { isActive: true }), ...(this.r.where?.(filters as TQuery) ?? {}) },
      orderBy: this.r.orderBy,
      ...(this.r.include ? { include: this.r.include } : {}),
    })) as Row[];
    return this.r.present ? rows.map(this.r.present) : rows;
  }

  /** Detail untuk respons API (memakai present bila ada). */
  async view(property: PropertyContext, id: string): Promise<unknown> {
    const row = await this.get(property, id);
    return this.r.present ? this.r.present(row) : row;
  }

  async get(property: PropertyContext, id: string): Promise<Row> {
    const row = (await this.r.delegate(this.db).findFirst({
      where: { id, propertyId: property.propertyId },
      ...(this.r.include ? { include: this.r.include } : {}),
    })) as Row | null;
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  async create(actor: ActorInfo, body: TCreate): Promise<unknown> {
    await this.r.validate?.({ db: this.db, property: actor.property }, body);
    const id = newId();
    await this.db.$transaction(async (tx) => {
      await this.r.delegate(tx).create({
        data: { id, propertyId: actor.property.propertyId, ...body, ...(this.r.stampUser ? { createdBy: actor.userId, updatedBy: actor.userId } : {}) },
      });
      await this.audit(tx, actor, `${this.r.entity}.create`, id, undefined, body);
    });
    return this.view(actor.property, id);
  }

  async update(actor: ActorInfo, id: string, body: TUpdate): Promise<unknown> {
    const current = await this.get(actor.property, id);
    const { version, ...changes } = body;
    await this.r.validate?.({ db: this.db, property: actor.property }, changes as unknown as Partial<TCreate>, current);

    await this.db.$transaction(async (tx) => {
      const updated = await this.r.delegate(tx).updateMany({
        where: { id, propertyId: actor.property.propertyId, version },
        data: { ...changes, version: { increment: 1 }, ...(this.r.stampUser ? { updatedBy: actor.userId } : {}) },
      });
      if (updated.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, current[k]]));
      await this.audit(tx, actor, `${this.r.entity}.update`, id, before, changes);
    });
    return this.view(actor.property, id);
  }

  private audit(tx: Tx, actor: ActorInfo, action: string, entityId: string, before: object | undefined, after: object): Promise<void> {
    return recordAudit(tx, {
      category: 'DATA',
      action,
      propertyId: actor.property.propertyId,
      userId: actor.userId,
      deviceId: actor.deviceId,
      entity: this.r.entity,
      entityId,
      ...(before ? { before: before as Prisma.InputJsonValue } : {}),
      after: after as Prisma.InputJsonValue,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }
}

export type { Row as CrudRow };

export interface ActorInfo {
  userId: string;
  deviceId: string | null;
  property: PropertyContext;
  ip?: string | undefined;
}

export const actorInfo = (req: Request): ActorInfo => {
  const auth = authOf(req);
  return { userId: auth.userId, deviceId: auth.deviceId, property: propertyOf(req), ip: req.ip };
};

export interface CrudRouteOptions {
  tokens: TokenService;
  access: AccessService;
  /** Route tambahan sebelum route standar (misal POST /rooms/bulk) */
  extend?: (router: Router) => void;
}

export function crudRoutes<TCreate extends object, TUpdate extends { version: number }, TQuery extends object>(
  r: CrudResource<TCreate, TUpdate, TQuery>,
  service: CrudService<TCreate, TUpdate, TQuery>,
  options: CrudRouteOptions,
): Router {
  const router = Router();
  router.use(requireAuth(options.tokens), requireProperty(options.access));
  options.extend?.(router);

  const listQuery = listBaseQuerySchema.extend(r.querySchema.shape);

  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(propertyOf(req), listQuery.parse(req.query) as TQuery & { includeInactive: boolean }));
  };
  const get: RequestHandler = async (req, res) => {
    res.json(await service.view(propertyOf(req), idParamSchema.parse(req.params).id));
  };
  const event = (res: Parameters<RequestHandler>[1], req: Parameters<RequestHandler>[0], action: 'created' | 'updated', row: unknown) => {
    const { id, version } = row as { id: string; version: number };
    queueEvent(res, { type: `${r.entity}.${action}`, propertyId: propertyOf(req).propertyId, feature: r.feature, payload: { id, version } });
  };
  const create: RequestHandler = async (req, res) => {
    const row = await service.create(actorInfo(req), r.createSchema.parse(req.body));
    event(res, req, 'created', row);
    res.status(201).json(row);
  };
  const update: RequestHandler = async (req, res) => {
    const row = await service.update(actorInfo(req), idParamSchema.parse(req.params).id, r.updateSchema.parse(req.body));
    event(res, req, 'updated', row);
    res.json(row);
  };

  router.get('/', requirePermission(r.feature, 'read'), list);
  router.get('/:id', requirePermission(r.feature, 'read'), get);
  router.post('/', requirePermission(r.feature, 'create'), create);
  router.patch('/:id', requirePermission(r.feature, 'update'), update);
  return router;
}

/** Dokumentasi OpenAPI standar untuk satu resource CRUD. */
export function crudPaths(r: CrudResource<object, { version: number }, object>): ZodOpenApiPathsObject {
  const base = `/api/v1${r.path}`;
  const header = { header: propertyHeaderParams };
  const withId = { header: propertyHeaderParams, path: idParamSchema };
  const notFound = { '404': errorResponse('NOT_FOUND') };
  const invalid = { '400': errorResponse('VALIDATION_FAILED, INVALID_REFERENCE atau PROPERTY_REQUIRED') };
  return {
    [base]: {
      get: {
        tags: [r.tag],
        summary: `Daftar ${r.label}`,
        description: `Hanya data hotel aktif. Butuh izin \`${r.feature}:read\`.`,
        requestParams: { ...header, query: listBaseQuerySchema.extend(r.querySchema.shape) },
        responses: { '200': { description: 'Daftar', content: jsonContent(z.array(r.viewSchema)) }, ...protectedErrors },
      },
      post: {
        tags: [r.tag],
        summary: `Tambah ${r.label}`,
        description: `Butuh izin \`${r.feature}:create\`.`,
        requestParams: header,
        requestBody: { content: jsonContent(r.createSchema) },
        responses: {
          '201': { description: 'Dibuat', content: jsonContent(r.viewSchema) },
          ...protectedErrors,
          ...invalid,
          '409': errorResponse('DUPLICATE_VALUE'),
        },
      },
    },
    [`${base}/{id}`]: {
      get: {
        tags: [r.tag],
        summary: `Detail ${r.label}`,
        requestParams: withId,
        responses: { '200': { description: 'Detail', content: jsonContent(r.viewSchema) }, ...protectedErrors, ...notFound },
      },
      patch: {
        tags: [r.tag],
        summary: `Ubah / nonaktifkan ${r.label}`,
        description: `Butuh izin \`${r.feature}:update\` dan \`version\` terakhir. Tidak ada hapus: kirim \`isActive: false\`.`,
        requestParams: withId,
        requestBody: { content: jsonContent(r.updateSchema) },
        responses: {
          '200': { description: 'Diubah', content: jsonContent(r.viewSchema) },
          ...protectedErrors,
          ...invalid,
          ...notFound,
          '409': errorResponse('VERSION_CONFLICT atau DUPLICATE_VALUE'),
        },
      },
    },
  };
}
