import { Redis } from 'ioredis';
import pg from 'pg';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';

/** Pemeriksaan kesehatan satu komponen infrastruktur. */
export type HealthProbe = () => Promise<void>;

export interface Dependencies {
  probes: Record<string, HealthProbe>;
  close: () => Promise<void>;
}

export function createDependencies(env: Env, logger: Logger): Dependencies {
  const pgPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
  pgPool.on('error', (err) => logger.warn({ err: err.message }, 'PostgreSQL: koneksi idle error'));

  const redis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  let redisDown = false;
  redis.on('error', (err) => {
    if (!redisDown) logger.warn({ err: err.message }, 'Redis tidak bisa dihubungi, mencoba ulang');
    redisDown = true; // log sekali per gangguan, bukan setiap retry
  });
  redis.on('ready', () => {
    if (redisDown) logger.info('Redis tersambung kembali');
    redisDown = false;
  });

  return {
    probes: {
      database: async () => {
        await pgPool.query('SELECT 1');
      },
      redis: async () => {
        if (redis.status === 'wait') await redis.connect();
        await redis.ping();
      },
    },
    close: async () => {
      await Promise.allSettled([pgPool.end(), redis.quit()]);
    },
  };
}
