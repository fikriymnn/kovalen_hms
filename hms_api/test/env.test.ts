import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/core/config/env.js';
import { DEV_LICENSE_PUBLIC_KEY } from '../src/core/license/license-format.js';

/** Public key contoh untuk production (bukan key dev) */
const PROD_KEY = 'A'.repeat(43);

describe('loadEnv', () => {
  it('memakai default dan memecah CORS_ORIGINS', () => {
    const env = loadEnv({ DATABASE_URL: 'postgresql://a', REDIS_URL: 'redis://b', JWT_SECRET: 'x'.repeat(32), CORS_ORIGINS: 'http://a, http://b' });

    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://a', 'http://b']);
  });

  it('gagal dengan pesan jelas jika DATABASE_URL kosong', () => {
    expect(() => loadEnv({ REDIS_URL: 'redis://b', JWT_SECRET: 'x'.repeat(32) })).toThrow(/DATABASE_URL/);
  });

  it('menolak JWT_SECRET yang terlalu pendek', () => {
    expect(() => loadEnv({ DATABASE_URL: 'postgresql://a', REDIS_URL: 'redis://b', JWT_SECRET: 'pendek' })).toThrow(/JWT_SECRET/);
  });
});

describe('API_DOCS_ENABLED', () => {
  const base = { DATABASE_URL: 'postgresql://a', REDIS_URL: 'redis://b', JWT_SECRET: 'x'.repeat(32) };

  it('aktif default di development, mati default di production', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).API_DOCS_ENABLED).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'production', LICENSE_PUBLIC_KEY: PROD_KEY }).API_DOCS_ENABLED).toBe(false);
  });

  it('bisa dipaksa aktif di production', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'production', LICENSE_PUBLIC_KEY: PROD_KEY, API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED).toBe(true);
  });
});

describe('lisensi', () => {
  const base = { DATABASE_URL: 'postgresql://a', REDIS_URL: 'redis://b', JWT_SECRET: 'x'.repeat(32) };

  it('development memakai key dev bila tidak diisi', () => {
    const env = loadEnv(base);
    expect(env.LICENSE_PUBLIC_KEY).toBe(DEV_LICENSE_PUBLIC_KEY);
    expect(env.LICENSE_ENFORCED).toBe(true);
  });

  it('production wajib key Kovalen, menolak key dev, tidak boleh mematikan lisensi', () => {
    const prod = { ...base, NODE_ENV: 'production' };
    expect(() => loadEnv(prod)).toThrow(/LICENSE_PUBLIC_KEY wajib/);
    expect(() => loadEnv({ ...prod, LICENSE_PUBLIC_KEY: DEV_LICENSE_PUBLIC_KEY })).toThrow(/development tidak boleh/);
    expect(() => loadEnv({ ...prod, LICENSE_PUBLIC_KEY: PROD_KEY, LICENSE_ENFORCED: 'false' })).toThrow(/LICENSE_ENFORCED/);
    expect(() => loadEnv({ ...base, LICENSE_PUBLIC_KEY: 'pendek' })).toThrow(/32 byte/);
  });
});
