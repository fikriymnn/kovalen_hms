import { Router } from 'express';
import { AccessService } from './core/auth/access.js';
import type { TokenService } from './core/auth/tokens.js';
import type { Env } from './core/config/env.js';
import type { Dependencies } from './core/infra/dependencies.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { mountMasterData } from './modules/master-data/master-data.routes.js';
import { businessDateRoutes, numberingRoutes, settingsRoutes } from './modules/settings/settings.routes.js';
import { mountAccounting } from './modules/accounting/accounting.routes.js';
import { taxTypeRoutes } from './modules/tax/tax-types.js';
import { transactionCodeRoutes } from './modules/tax/transaction-codes.js';
import { HealthController } from './modules/health/health.controller.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';
import { RolesController } from './modules/roles/roles.controller.js';
import { RolesRepository } from './modules/roles/roles.repository.js';
import { rolesRoutes } from './modules/roles/roles.routes.js';
import { RolesService } from './modules/roles/roles.service.js';
import { UsersController } from './modules/users/users.controller.js';
import { UsersRepository } from './modules/users/users.repository.js';
import { usersRoutes } from './modules/users/users.routes.js';
import { UsersService } from './modules/users/users.service.js';
import { APP_VERSION } from './version.js';

export type RouteEnv = Pick<Env, 'LOGIN_MAX_ATTEMPTS' | 'LOGIN_LOCK_MINUTES' | 'LOGIN_RATE_LIMIT_PER_MINUTE'>;

export function apiRoutes(deps: Pick<Dependencies, 'probes' | 'prisma'>, tokens: TokenService, env: RouteEnv): Router {
  const router = Router();

  const health = new HealthController(new HealthService(deps.probes, APP_VERSION));
  router.use('/health', healthRoutes(health));

  const authService = new AuthService(deps.prisma, new AuthRepository(deps.prisma), tokens, {
    maxAttempts: env.LOGIN_MAX_ATTEMPTS,
    lockMinutes: env.LOGIN_LOCK_MINUTES,
  });
  router.use('/auth', authRoutes(new AuthController(authService), tokens, env.LOGIN_RATE_LIMIT_PER_MINUTE));

  const access = new AccessService(deps.prisma);
  const rolesService = new RolesService(deps.prisma, new RolesRepository(deps.prisma));
  router.use('/roles', rolesRoutes(new RolesController(rolesService), tokens, access));

  const usersService = new UsersService(deps.prisma, new UsersRepository(deps.prisma));
  router.use('/users', usersRoutes(new UsersController(usersService), tokens, access));

  mountMasterData(router, deps.prisma, tokens, access);

  router.use('/settings', settingsRoutes(deps.prisma, tokens, access));
  router.use('/numbering', numberingRoutes(deps.prisma, tokens, access));
  router.use('/business-date', businessDateRoutes(deps.prisma, tokens, access));

  mountAccounting(router, deps.prisma, tokens, access);

  router.use('/tax-types', taxTypeRoutes(deps.prisma, tokens, access));
  router.use('/transaction-codes', transactionCodeRoutes(deps.prisma, tokens, access));

  return router;
}
