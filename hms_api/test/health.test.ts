import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { HealthProbe } from '../src/core/infra/dependencies.js';

const logger = pino({ level: 'silent' });
const up: HealthProbe = async () => {};
const down: HealthProbe = async () => {
  throw new Error('connection refused');
};

function appWith(probes: Record<string, HealthProbe>) {
  return createApp({ env: { CORS_ORIGINS: [] }, logger, deps: { probes } });
}

describe('GET /api/v1/health', () => {
  it('200 dan status ok jika database dan redis hidup', async () => {
    const res = await request(appWith({ database: up, redis: up })).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.components.database.status).toBe('up');
    expect(res.body.components.redis.status).toBe('up');
    expect(res.body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('503 dan status degraded jika salah satu komponen mati', async () => {
    const res = await request(appWith({ database: down, redis: up })).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.components.database).toMatchObject({ status: 'down', error: 'connection refused' });
  });

  it('liveness selalu 200 tanpa cek dependency', async () => {
    const res = await request(appWith({ database: down })).get('/api/v1/health/live');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('error handling', () => {
  it('404 dengan format error standar untuk endpoint tidak dikenal', async () => {
    const res = await request(appWith({})).get('/api/v1/tidak-ada');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('header keamanan dari helmet terpasang', async () => {
    const res = await request(appWith({})).get('/api/v1/health/live');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
