import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './core/config/env.js';
import { createDependencies } from './core/infra/dependencies.js';
import { createLogger } from './core/logger.js';
import { APP_VERSION } from './version.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, env.NODE_ENV === 'development');
const deps = createDependencies(env, logger);
const app = createApp({ env, logger, deps });
const server = createServer(app);

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, version: APP_VERSION, env: env.NODE_ENV }, 'Kovalen HMS API berjalan');
  if (env.API_DOCS_ENABLED) logger.info(`Dokumentasi API: http://localhost:${env.PORT}/api/docs`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Mematikan server...');

  const forceExit = setTimeout(() => {
    logger.error('Shutdown melebihi 10 detik, keluar paksa');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close(async () => {
    await deps.close();
    logger.info('Server berhenti');
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
