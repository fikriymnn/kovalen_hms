import { createServer } from 'node:http';
import { createApp } from './app.js';
import { AccessService } from './core/auth/access.js';
import { TokenService } from './core/auth/tokens.js';
import { loadEnv } from './core/config/env.js';
import { createDependencies } from './core/infra/dependencies.js';
import { LicenseService } from './core/license/license.service.js';
import { createLogger } from './core/logger.js';
import { HttpCloudSender } from './core/outbox/cloud-sender.js';
import { startOutboxWorker } from './core/outbox/outbox.worker.js';
import { createRealtime, REALTIME_PATH } from './core/realtime/gateway.js';
import { APP_VERSION } from './version.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL, env.NODE_ENV === 'development');
const deps = createDependencies(env, logger);
const license = new LicenseService(deps.prisma, env.LICENSE_PUBLIC_KEY);
const app = createApp({ env, logger, deps, routes: { events: deps.events, license } });
const server = createServer(app);

// Realtime di LAN hotel
const io = createRealtime(server, {
  tokens: new TokenService(env.JWT_SECRET, env.JWT_ACCESS_TTL_SECONDS, env.REFRESH_TOKEN_TTL_DAYS),
  access: new AccessService(deps.prisma),
  bus: deps.events,
  logger,
  corsOrigins: env.CORS_ORIGINS,
});
deps.events.connectRedis().catch((err: Error) => logger.warn({ err: err.message }, 'Event antar proses (Redis) belum aktif'));

// Sinkronisasi ke Cloud Hub, hanya bila dikonfigurasi
let outbox: Awaited<ReturnType<typeof startOutboxWorker>> | null = null;
if (env.CLOUD_HUB_URL) {
  const sender = new HttpCloudSender(env.CLOUD_HUB_URL, async () => (await license.snapshot()).payload?.id ?? null);
  startOutboxWorker({ redisUrl: env.REDIS_URL, db: deps.prisma, sender, intervalSeconds: env.OUTBOX_INTERVAL_SECONDS, logger })
    .then((w) => {
      outbox = w;
      logger.info({ url: env.CLOUD_HUB_URL }, 'Sinkronisasi Cloud Hub aktif');
    })
    .catch((err: Error) => logger.warn({ err: err.message }, 'Worker outbox gagal dimulai; antrean tetap dicatat'));
}

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, version: APP_VERSION, env: env.NODE_ENV }, 'Kovalen HMS API berjalan');
  logger.info(`Realtime: ws://localhost:${env.PORT}${REALTIME_PATH}`);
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

  await io.close(); // memutus socket lalu menutup HTTP server
  await outbox?.close().catch(() => undefined);
  await deps.close();
  logger.info('Server berhenti');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
