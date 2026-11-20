import { Router } from 'express';
import type { Dependencies } from './core/infra/dependencies.js';
import { HealthController } from './modules/health/health.controller.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';
import { APP_VERSION } from './version.js';

export function apiRoutes(deps: Pick<Dependencies, 'probes'>): Router {
  const router = Router();

  const health = new HealthController(new HealthService(deps.probes, APP_VERSION));
  router.use('/health', healthRoutes(health));

  return router;
}
