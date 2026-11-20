import { Router } from 'express';
import type { AccessService } from '../../core/auth/access.js';
import { requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import type { UsersController } from './users.controller.js';

export function usersRoutes(controller: UsersController, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  router.get('/', requirePermission('user', 'read'), controller.list);
  router.get('/:id', requirePermission('user', 'read'), controller.get);
  router.post('/', requirePermission('user', 'create'), controller.create);
  router.patch('/:id', requirePermission('user', 'update'), controller.update);
  router.put('/:id/property-role', requirePermission('user', 'update'), controller.setPropertyRole);
  router.put('/:id/organization-role', requirePermission('user', 'update'), controller.setOrgRole);
  router.post('/:id/reset-password', requirePermission('user', 'update'), controller.resetPassword);

  return router;
}
