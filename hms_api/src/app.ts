import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './core/config/env.js';
import { errorHandler, notFoundHandler } from './core/errors/error-handler.js';
import type { Dependencies } from './core/infra/dependencies.js';
import { apiRoutes } from './routes.js';

export interface AppOptions {
  env: Pick<Env, 'CORS_ORIGINS'>;
  logger: Logger;
  deps: Pick<Dependencies, 'probes'>;
}

export function createApp({ env, logger, deps }: AppOptions): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // di produksi API berada di belakang Caddy
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false }));
  app.use(express.json({ limit: '1mb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false } }));

  app.use('/api/v1', apiRoutes(deps));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}
