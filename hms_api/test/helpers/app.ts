import { pino } from 'pino';
import { createApp, type AppEnv } from '../../src/app.js';
import { DEV_LICENSE_PUBLIC_KEY } from '../../src/core/license/license-format.js';
import type { EventBus } from '../../src/core/events/event-bus.js';
import type { Db } from '../../src/core/db/prisma.js';
import type { HealthProbe } from '../../src/core/infra/dependencies.js';

export const testEnv: AppEnv = {
  CORS_ORIGINS: [],
  API_DOCS_ENABLED: true,
  JWT_SECRET: 'test-secret-yang-panjangnya-minimal-32-karakter',
  JWT_ACCESS_TTL_SECONDS: 900,
  REFRESH_TOKEN_TTL_DAYS: 30,
  LOGIN_MAX_ATTEMPTS: 5,
  LOGIN_LOCK_MINUTES: 15,
  LOGIN_RATE_LIMIT_PER_MINUTE: 1000,
  LICENSE_PUBLIC_KEY: DEV_LICENSE_PUBLIC_KEY,
  // Test modul lain tidak bergantung pada lisensi; test lisensi menyalakannya sendiri.
  LICENSE_ENFORCED: false,
  CLOUD_HUB_URL: undefined,
};

export function buildTestApp(
  options: { prisma?: Db; probes?: Record<string, HealthProbe>; env?: Partial<AppEnv>; clock?: () => Date; events?: EventBus } = {},
) {
  return createApp({
    env: { ...testEnv, ...options.env },
    logger: pino({ level: 'silent' }),
    // Test tanpa database cukup memberi objek kosong; endpoint yang memakai prisma tidak dipanggil.
    deps: { prisma: options.prisma ?? ({} as Db), probes: options.probes ?? {} },
    routes: { ...(options.clock ? { clock: options.clock } : {}), ...(options.events ? { events: options.events } : {}) },
  });
}
