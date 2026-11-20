import { createDocument, type ZodOpenApiPathsObject } from 'zod-openapi';
import { authPaths } from '../../modules/auth/auth.openapi.js';
import { healthPaths } from '../../modules/health/health.openapi.js';
import { rolesPaths } from '../../modules/roles/roles.openapi.js';
import { APP_VERSION } from '../../version.js';

/** Daftar path per modul. Modul baru menambahkan path-nya di sini. */
const modulePaths: ZodOpenApiPathsObject[] = [healthPaths, authPaths, rolesPaths];

export function buildOpenApiDocument() {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Kovalen HMS API',
      version: APP_VERSION,
      description:
        'API server lokal Kovalen HMS. Semua endpoint di bawah `/api/v1`. ' +
        'Uang dikirim sebagai string desimal. Bahasa pesan mengikuti header `Accept-Language` (id/en).\n\n' +
        '**Cara uji:** panggil `POST /api/v1/auth/login`, salin `accessToken`, lalu isi di bagian Authentication (Bearer). ' +
        'Endpoint per hotel juga butuh header `X-Property-Id` berisi `user.properties[].id` dari respons login.',
    },
    servers: [{ url: '/', description: 'Server ini' }],
    tags: [
      { name: 'Health', description: 'Status server dan dependency' },
      { name: 'Auth', description: 'Login, token, ganti password' },
      { name: 'Roles', description: 'Role, izin per fitur, batas approval' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token dari /auth/login' },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: Object.assign({}, ...modulePaths),
  });
}
