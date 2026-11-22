import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import type { Db } from '../../core/db/prisma.js';
import { outboxSummary } from '../../core/outbox/outbox.js';
import { propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';

export const syncStatusSchema = z
  .object({
    configured: z.boolean().meta({ description: 'false = CLOUD_HUB_URL belum diisi; antrean dicatat tapi belum dikirim' }),
    pending: z.number().int(),
    failing: z.number().int().meta({ description: 'Antrean yang sudah dicoba tapi gagal' }),
    oldestPendingAt: z.iso.datetime().nullable(),
    lastSentAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    nextAttemptAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'SyncStatus' });

export function syncRoutes(db: Db, tokens: TokenService, access: AccessService, configured: boolean): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/status', requirePermission('setting', 'read'), async (_req, res) => {
    res.json({ configured, ...(await outboxSummary(db)) });
  });
  return router;
}

export const syncPaths: ZodOpenApiPathsObject = {
  '/api/v1/sync/status': {
    get: {
      tags: ['Settings'],
      summary: 'Status sinkronisasi ke Cloud Hub',
      description: 'Isi antrean outbox server ini. Butuh izin `setting:read`.',
      requestParams: { header: propertyHeaderParams },
      responses: { '200': { description: 'Status', content: jsonContent(syncStatusSchema) }, ...protectedErrors },
    },
  },
};
