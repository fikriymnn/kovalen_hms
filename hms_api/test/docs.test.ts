import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from './helpers/app.js';

const app = (enabled: boolean) => buildTestApp({ env: { API_DOCS_ENABLED: enabled } });

describe('dokumentasi API', () => {
  it('/api/openapi.json berisi spesifikasi OpenAPI 3.1 dengan endpoint health', async () => {
    const res = await request(app(true)).get('/api/openapi.json');

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/api/v1/health'].get.responses['503']).toBeDefined();
    expect(res.body.components.schemas.HealthReport).toBeDefined();
    expect(res.body.paths['/api/v1/auth/login'].post.security).toEqual([]);
    expect(res.body.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
  });

  it('/api/docs menampilkan halaman Scalar', async () => {
    const res = await request(app(true)).get('/api/docs');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('/api/openapi.json');
  });

  it('/api/docs/swagger/ menampilkan Swagger UI', async () => {
    const res = await request(app(true)).get('/api/docs/swagger/');

    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('docs tidak tersedia jika API_DOCS_ENABLED=false', async () => {
    const res = await request(app(false)).get('/api/docs');
    expect(res.status).toBe(404);
  });
});
