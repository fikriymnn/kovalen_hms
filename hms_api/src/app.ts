import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './core/config/env.js';
import { errorHandler, notFoundHandler } from './core/errors/error-handler.js';
import { docsRoutes } from './core/openapi/docs.routes.js';
import type { Dependencies } from './core/infra/dependencies.js';
import { TokenService } from './core/auth/tokens.js';
import { apiRoutes, type RouteEnv, type RouteOptions } from './routes.js';

export type AppEnv = Pick<
  Env,
  'CORS_ORIGINS' | 'API_DOCS_ENABLED' | 'JWT_SECRET' | 'JWT_ACCESS_TTL_SECONDS' | 'REFRESH_TOKEN_TTL_DAYS'
> &
  RouteEnv;

export interface AppOptions {
  env: AppEnv;
  logger: Logger;
  deps: Pick<Dependencies, 'probes' | 'prisma'>;
  routes?: RouteOptions;
}

export function createApp({ env, logger, deps, routes }: AppOptions): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // di produksi API berada di belakang Caddy

  // Docs dipasang sebelum helmet global karena butuh CSP sendiri.
  if (env.API_DOCS_ENABLED) app.use('/api', docsRoutes());

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false }));
  app.use(express.json({ limit: '1mb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false } }));

  const tokens = new TokenService(env.JWT_SECRET, env.JWT_ACCESS_TTL_SECONDS, env.REFRESH_TOKEN_TTL_DAYS);
  app.use('/api/v1', apiRoutes(deps, tokens, env, routes));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}
