import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/core/config/env.js';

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
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).API_DOCS_ENABLED).toBe(false);
  });

  it('bisa dipaksa aktif di production', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'production', API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED).toBe(true);
  });
});
