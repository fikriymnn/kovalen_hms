import { z } from 'zod';
import { DEV_LICENSE_PUBLIC_KEY } from '../license/license-format.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL wajib diisi'),
  REDIS_URL: z.string().min(1, 'REDIS_URL wajib diisi'),
  API_DOCS_ENABLED: z.stringbool().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET minimal 32 karakter (pakai string acak)'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  /** Public key Ed25519 (base64url) untuk verifikasi lisensi. Wajib di production. */
  LICENSE_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/, 'LICENSE_PUBLIC_KEY harus 32 byte base64url')
    .optional(),
  /** false = lisensi tidak ditegakkan (hanya untuk test otomatis) */
  LICENSE_ENFORCED: z.stringbool().default(true),
  /** URL Kovalen Cloud Hub; kosong = sinkronisasi tidak aktif (antrean tetap dicatat) */
  CLOUD_HUB_URL: z.url().optional(),
  OUTBOX_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(30),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
});

export type Env = Omit<z.infer<typeof envSchema>, 'API_DOCS_ENABLED' | 'LICENSE_PUBLIC_KEY'> & {
  API_DOCS_ENABLED: boolean;
  LICENSE_PUBLIC_KEY: string;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Konfigurasi environment tidak valid:\n${issues}`);
  }
  const data = parsed.data;
  const production = data.NODE_ENV === 'production';
  // Key dev tertanam di kode; production wajib memakai public key Kovalen dan tidak boleh mematikan lisensi.
  if (production && !data.LICENSE_PUBLIC_KEY) throw new Error('Konfigurasi environment tidak valid:\nLICENSE_PUBLIC_KEY wajib diisi di production');
  if (production && data.LICENSE_PUBLIC_KEY === DEV_LICENSE_PUBLIC_KEY) {
    throw new Error('Konfigurasi environment tidak valid:\nLICENSE_PUBLIC_KEY development tidak boleh dipakai di production');
  }
  if (production && !data.LICENSE_ENFORCED) throw new Error('Konfigurasi environment tidak valid:\nLICENSE_ENFORCED tidak boleh false di production');
  return {
    ...data,
    LICENSE_PUBLIC_KEY: data.LICENSE_PUBLIC_KEY ?? DEV_LICENSE_PUBLIC_KEY,
    // Docs aktif default di development/test, mati di production kecuali diaktifkan eksplisit.
    API_DOCS_ENABLED: data.API_DOCS_ENABLED ?? !production,
  };
}
