import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/core/config/env.js';

describe('loadEnv', () => {
  it('memakai default dan memecah CORS_ORIGINS', () => {
    const env = loadEnv({ DATABASE_URL: 'postgresql://a', REDIS_URL: 'redis://b', CORS_ORIGINS: 'http://a, http://b' });

    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://a', 'http://b']);
  });

  it('gagal dengan pesan jelas jika DATABASE_URL kosong', () => {
    expect(() => loadEnv({ REDIS_URL: 'redis://b' })).toThrow(/DATABASE_URL/);
  });
});
