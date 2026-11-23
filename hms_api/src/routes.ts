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
import { guestRoutes } from './modules/reservations/guests.js';
import { ratePlanRoutes } from './modules/reservations/rate-plans.js';
import { availabilityRoutes, reservationRoutes } from './modules/reservations/reservations.routes.js';
import { folioLineRoutes, folioRoutes } from './modules/front-desk/folios.js';
import { shiftRoutes } from './modules/front-desk/shifts.js';
import { companyRoutes } from './modules/companies/companies.js';
import { cityLedgerRoutes } from './modules/city-ledger/city-ledger.routes.js';
import { groupRoutes } from './modules/groups/groups.js';
import { stayRoutes } from './modules/front-desk/stays.js';
import { nightAuditRoutes } from './modules/night-audit/night-audit.routes.js';
import { housekeepingRoutes, roomBlockRoutes } from './modules/housekeeping/housekeeping.routes.js';
import { licenseGuard, roomLimitGuard } from './core/license/license.middleware.js';
import { LicenseService } from './core/license/license.service.js';
import { licenseRoutes } from './modules/license/license.routes.js';
import { EventBus, eventFlusher } from './core/events/event-bus.js';
import { syncRoutes } from './modules/sync/sync.routes.js';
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

export type RouteEnv = Pick<
  Env,
  'LOGIN_MAX_ATTEMPTS' | 'LOGIN_LOCK_MINUTES' | 'LOGIN_RATE_LIMIT_PER_MINUTE' | 'LICENSE_PUBLIC_KEY' | 'LICENSE_ENFORCED' | 'CLOUD_HUB_URL'
>;

export interface RouteOptions {
  /** Jam untuk lisensi; bisa diganti di test */
  clock?: () => Date;
  /** Event bus realtime; default bus lokal */
  events?: EventBus;
  /** Layanan lisensi bersama (server memakai satu instance untuk API dan worker) */
  license?: LicenseService;
}

export function apiRoutes(deps: Pick<Dependencies, 'probes' | 'prisma'>, tokens: TokenService, env: RouteEnv, options: RouteOptions = {}): Router {
  const router = Router();

  // Lisensi ditegakkan sebelum semua route lain
  const license = options.license ?? new LicenseService(deps.prisma, env.LICENSE_PUBLIC_KEY, options.clock);
  // Event yang diantrekan handler dikirim setelah respons sukses
  router.use(eventFlusher(options.events ?? new EventBus()));
  if (env.LICENSE_ENFORCED) {
    router.use(licenseGuard(license));
    router.use(roomLimitGuard(license, deps.prisma));
  }

  const health = new HealthController(new HealthService(deps.probes, APP_VERSION));
  router.use('/health', healthRoutes(health));

  const authService = new AuthService(deps.prisma, new AuthRepository(deps.prisma), tokens, {
    maxAttempts: env.LOGIN_MAX_ATTEMPTS,
    lockMinutes: env.LOGIN_LOCK_MINUTES,
  });
  router.use('/auth', authRoutes(new AuthController(authService), tokens, env.LOGIN_RATE_LIMIT_PER_MINUTE));

  const access = new AccessService(deps.prisma);
  router.use('/license', licenseRoutes(deps.prisma, license, tokens, access));
  router.use('/sync', syncRoutes(deps.prisma, tokens, access, Boolean(env.CLOUD_HUB_URL)));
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

  router.use('/guests', guestRoutes(deps.prisma, tokens, access));
  router.use('/rate-plans', ratePlanRoutes(deps.prisma, tokens, access));
  router.use('/availability', availabilityRoutes(deps.prisma, tokens, access));
  router.use('/reservations', reservationRoutes(deps.prisma, tokens, access));
  router.use('/stays', stayRoutes(deps.prisma, tokens, access));
  router.use('/folios', folioRoutes(deps.prisma, tokens, access));
  router.use('/folio-lines', folioLineRoutes(deps.prisma, tokens, access));
  router.use('/cashier-shifts', shiftRoutes(deps.prisma, tokens, access));
  router.use('/companies', companyRoutes(deps.prisma, tokens, access));
  router.use('/groups', groupRoutes(deps.prisma, tokens, access));
  router.use('/ar', cityLedgerRoutes(deps.prisma, tokens, access));
  router.use('/night-audit', nightAuditRoutes(deps.prisma, tokens, access));
  router.use('/housekeeping', housekeepingRoutes(deps.prisma, tokens, access));
  router.use('/room-blocks', roomBlockRoutes(deps.prisma, tokens, access));

  return router;
}
