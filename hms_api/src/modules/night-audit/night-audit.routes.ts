import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { actorInfo } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import {
  dateParamSchema,
  listQuerySchema,
  nightAuditSummarySchema,
  nightAuditViewSchema,
  previewSchema,
  reportParamSchema,
  reportSchema,
  runSchema,
} from './night-audit.schema.js';
import { NightAuditService } from './night-audit.service.js';

export function nightAuditRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new NightAuditService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/preview', requirePermission('night_audit', 'read'), async (req, res) => {
    res.json(await service.preview(propertyOf(req).propertyId));
  });
  router.post('/run', requirePermission('night_audit', 'create'), async (req, res) => {
    const propertyId = propertyOf(req).propertyId;
    const audit = await service.run(actorInfo(req), runSchema.parse(req.body).businessDate);
    queueEvent(res, { type: 'night_audit.updated', propertyId, feature: 'night_audit', payload: { id: audit.id } });
    queueEvent(res, { type: 'business_date.updated', propertyId, feature: 'business_date', payload: { businessDate: audit.businessDate } });
    queueEvent(res, { type: 'reservation.updated', propertyId, feature: 'reservation', payload: { nightAudit: audit.id } });
    queueEvent(res, { type: 'stay.updated', propertyId, feature: 'stay', payload: { nightAudit: audit.id } });
    queueEvent(res, { type: 'folio.updated', propertyId, feature: 'folio', payload: { nightAudit: audit.id } });
    queueEvent(res, { type: 'room.updated', propertyId, feature: 'room', payload: { nightAudit: audit.id } });
    res.json(audit);
  });
  router.get('/', requirePermission('night_audit', 'read'), async (req, res) => {
    res.json(await service.list(propertyOf(req).propertyId, listQuerySchema.parse(req.query)));
  });
  router.get('/:date', requirePermission('night_audit', 'read'), async (req, res) => {
    res.json(await service.view(propertyOf(req).propertyId, dateParamSchema.parse(req.params).date));
  });
  router.get('/:date/reports/:kind', requirePermission('night_audit', 'read'), async (req, res) => {
    const p = reportParamSchema.parse(req.params);
    res.json(await service.report(propertyOf(req).propertyId, p.date, p.kind));
  });
  return router;
}

const tags = ['Night Audit'];
const header = { header: propertyHeaderParams };
const view = { description: 'Night audit', content: jsonContent(nightAuditViewSchema) };

export const nightAuditPaths: ZodOpenApiPathsObject = {
  '/api/v1/night-audit/preview': {
    get: {
      tags,
      summary: 'Checklist sebelum night audit',
      description:
        'BLOCK harus diselesaikan dulu: audit lain sedang berjalan, shift kasir terbuka (setting `nightAudit.requireCashierShiftsClosed`), ' +
        'tamu yang seharusnya check-out, periode fiskal tidak OPEN, kedatangan tertunda bila no-show otomatis dimatikan. WARN hanya informasi. Butuh izin `night_audit:read`.',
      requestParams: header,
      responses: { '200': { description: 'Checklist', content: jsonContent(previewSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/night-audit/run': {
    post: {
      tags,
      summary: 'Jalankan night audit (tutup hari)',
      description:
        'Urutan: no-show (TENTATIVE dibatalkan tanpa denda; CONFIRMED/GUARANTEED menjadi NO_SHOW dengan denda no-show rate plan dan folio denda otomatis), ' +
        'room charge malam ini (routing berlaku), kamar terisi menjadi kotor, snapshot laporan, lalu business date maju satu hari. ' +
        'Audit yang gagal bisa dijalankan lagi dan melanjutkan dari langkah yang belum selesai. Butuh izin `night_audit:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(runSchema) },
      responses: {
        '200': view,
        ...protectedErrors,
        '409': errorResponse('NIGHT_AUDIT_BLOCKED (details.checks), NIGHT_AUDIT_RUNNING, NIGHT_AUDIT_DATE_MISMATCH, TRANSACTION_CODE_INVALID'),
      },
    },
  },
  '/api/v1/night-audit': {
    get: {
      tags,
      summary: 'Riwayat night audit',
      requestParams: { ...header, query: listQuerySchema },
      responses: { '200': { description: 'Riwayat (terbaru dulu)', content: jsonContent(z.array(nightAuditSummarySchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/night-audit/{date}': {
    get: {
      tags,
      summary: 'Detail night audit satu business date',
      requestParams: { ...header, path: dateParamSchema },
      responses: { '200': view, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
  },
  '/api/v1/night-audit/{date}/reports/{kind}': {
    get: {
      tags,
      summary: 'Snapshot laporan night audit',
      description: 'Manager Flash, Occupancy, Revenue per kode, Trial Balance harian, High Balance, Rate Variance, No-show & pembatalan. Isi tidak berubah setelah audit selesai.',
      requestParams: { ...header, path: reportParamSchema },
      responses: { '200': { description: 'Laporan', content: jsonContent(reportSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
  },
};
