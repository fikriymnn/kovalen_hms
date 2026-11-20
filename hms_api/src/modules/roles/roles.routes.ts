import { Router } from 'express';
import type { AccessService } from '../../core/auth/access.js';
import { requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import type { RolesController } from './roles.controller.js';

export function rolesRoutes(controller: RolesController, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  router.get('/catalog', requirePermission('role', 'read'), controller.catalog);
  router.get('/', requirePermission('role', 'read'), controller.list);
  router.get('/:id', requirePermission('role', 'read'), controller.get);
  router.post('/', requirePermission('role', 'create'), controller.create);
  router.patch('/:id', requirePermission('role', 'update'), controller.update);
  router.delete('/:id', requirePermission('role', 'delete'), controller.remove);

  return router;
}
