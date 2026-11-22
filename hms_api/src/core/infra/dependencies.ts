import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import { createPrismaClient, type Db } from '../db/prisma.js';
import { EventBus } from '../events/event-bus.js';

/** Pemeriksaan kesehatan satu komponen infrastruktur. */
export type HealthProbe = () => Promise<void>;

export interface Dependencies {
  prisma: Db;
  redis: Redis;
  events: EventBus;
  probes: Record<string, HealthProbe>;
  close: () => Promise<void>;
}

export function createDependencies(env: Env, logger: Logger): Dependencies {
  const prisma = createPrismaClient(env.DATABASE_URL);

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

  const events = new EventBus(redis, logger);

  return {
    prisma,
    redis,
    events,
    probes: {
      database: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
      redis: async () => {
        if (redis.status === 'wait') await redis.connect();
        await redis.ping();
      },
    },
    close: async () => {
      await events.close();
      await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    },
  };
}
