import type { Router } from 'express';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { CrudService, crudPaths, crudRoutes } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { propertyPaths, propertyRoutes } from './property.js';
import { MASTER_RESOURCES, roomResource } from './resources.js';
import { extendRoomsBulk, roomsBulkPaths } from './rooms-bulk.js';

/** Pasang semua route master data ke router /api/v1. */
export function mountMasterData(router: Router, db: Db, tokens: TokenService, access: AccessService): void {
  router.use('/property', propertyRoutes(db, tokens, access));
  for (const resource of MASTER_RESOURCES) {
    const extend = resource === roomResource ? extendRoomsBulk(db) : undefined;
    router.use(resource.path, crudRoutes(resource, new CrudService(db, resource), { tokens, access, ...(extend ? { extend } : {}) }));
  }
}

export const masterDataPaths: ZodOpenApiPathsObject = Object.assign(
  {},
  propertyPaths,
  roomsBulkPaths,
  ...MASTER_RESOURCES.map((r) => crudPaths(r)),
);
