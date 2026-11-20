import { apiReference } from '@scalar/express-api-reference';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApiDocument } from './document.js';

/**
 * Dokumentasi API interaktif:
 *  - /api/docs          Scalar (utama, aset lokal — jalan tanpa internet)
 *  - /api/docs/swagger  Swagger UI (alternatif, aset lokal — jalan tanpa internet)
 *  - /api/openapi.json  spesifikasi OpenAPI 3.1
 */
/** Bundle Scalar dari node_modules, supaya docs tetap jalan tanpa internet (hotel offline). */
const scalarBrowserDir = path.join(
  path.dirname(fileURLToPath(import.meta.resolve('@scalar/api-reference'))), // .../dist
  'browser',
);

export function docsRoutes(): Router {
  const router = Router();
  const document = buildOpenApiDocument();

  // CSP khusus halaman docs: semua aset dari server sendiri, plus script inline dari Scalar/Swagger.
  router.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          fontSrc: ["'self'", 'data:'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
        },
      },
    }),
  );

  router.use('/docs/assets', express.static(scalarBrowserDir, { maxAge: '7d', index: false }));

  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });

  router.use('/docs/swagger', swaggerUi.serve, swaggerUi.setup(document, { customSiteTitle: 'Kovalen HMS API' }));

  router.get(
    '/docs',
    apiReference({
      url: '/api/openapi.json',
      cdn: '/api/docs/assets/standalone.js', // bundle UMD (opsi cdn kustom memakai <script src>)
      pageTitle: 'Kovalen HMS API',
      theme: 'default',
      withDefaultFonts: false, // pakai font sistem; tidak memuat font dari internet
      hideClientButton: true, // tombol ini membuka aplikasi Scalar eksternal
      showDeveloperTools: 'never', // sembunyikan toolbar promosi Scalar
      agent: { disabled: true }, // matikan chat AI Scalar (butuh internet, kirim spec ke pihak luar)
      defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
    }),
  );

  return router;
}
