import { Router, type RequestHandler } from 'express';
import { queueEvent } from '../../core/events/event-bus.js';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { authOf, requireAuth } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import type { AccessService } from '../../core/auth/access.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { LICENSE_MODELS, LICENSE_MODULES } from '../../core/license/license-format.js';
import type { LicenseService, LicenseSnapshot } from '../../core/license/license.service.js';
import { errorResponse, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';

const STATUSES = ['VALID', 'EXPIRING', 'GRACE', 'EXPIRED', 'MAINTENANCE_EXPIRED', 'NOT_YET_VALID', 'NONE', 'INVALID', 'CLOCK_TAMPERED'] as const;

export const licenseStatusSchema = z
  .object({
    status: z.enum(STATUSES),
    mode: z.enum(['FULL', 'READ_ONLY']).meta({ description: 'READ_ONLY = data bisa dibaca, transaksi baru ditolak' }),
    daysLeft: z.number().int().nullable().meta({ description: 'Sisa hari sampai berakhir; negatif bila lewat' }),
    expiresAt: z.iso.date().nullable(),
    model: z.enum(LICENSE_MODELS).nullable(),
  })
  .meta({ id: 'LicenseStatus' });

export const licenseDetailSchema = licenseStatusSchema
  .extend({
    reason: z.string().nullable(),
    licenseId: z.string().nullable(),
    customer: z.string().nullable(),
    organizationCode: z.string().nullable(),
    validFrom: z.iso.date().nullable(),
    graceDays: z.number().int().nullable(),
    graceUntil: z.iso.date().nullable(),
    issuedAt: z.iso.datetime().nullable(),
    installedAt: z.iso.datetime().nullable(),
    modules: z.array(z.enum(LICENSE_MODULES)),
    properties: z.array(
      z.object({
        code: z.string(),
        maxRooms: z.number().int(),
        activeRooms: z.number().int().nullable().meta({ description: 'null bila properti belum ada di server ini' }),
      }),
    ),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'LicenseDetail' });

export const installLicenseBodySchema = z
  .object({ license: z.string().trim().min(20).max(20_000).meta({ description: 'Isi file lisensi (KHMS1....)' }) })
  .meta({ id: 'InstallLicenseRequest' });

function brief(s: LicenseSnapshot) {
  return {
    status: s.status,
    mode: s.mode,
    daysLeft: s.daysLeft ?? null,
    expiresAt: s.payload?.expiresAt ?? null,
    model: s.payload?.model ?? null,
  };
}

async function detail(db: Db, s: LicenseSnapshot) {
  const p = s.payload;
  const properties = await Promise.all(
    (p?.properties ?? []).map(async (lp) => {
      const id = s.propertyIds.get(lp.code);
      return { code: lp.code, maxRooms: lp.maxRooms, activeRooms: id ? await db.room.count({ where: { propertyId: id, isActive: true } }) : null };
    }),
  );
  const warnings: string[] = [];
  if (s.status === 'EXPIRING') warnings.push(`Lisensi berakhir dalam ${s.daysLeft} hari`);
  if (s.status === 'GRACE') warnings.push(`Lisensi sudah berakhir; masa tenggang sampai ${s.graceUntil}`);
  if (s.status === 'MAINTENANCE_EXPIRED') warnings.push('Masa maintenance berakhir: sistem tetap berjalan, update dan support berhenti');
  for (const code of s.propertyIds.keys()) if (p && !p.properties.some((x) => x.code === code)) warnings.push(`Hotel ${code} tidak tercakup lisensi (read-only)`);
  for (const x of properties) if (x.activeRooms !== null && x.activeRooms > x.maxRooms) warnings.push(`Hotel ${x.code}: ${x.activeRooms} kamar aktif melebihi lisensi (${x.maxRooms})`);

  return {
    ...brief(s),
    reason: s.reason ?? null,
    licenseId: p?.id ?? null,
    customer: p?.customer ?? null,
    organizationCode: p?.organizationCode ?? null,
    validFrom: p?.validFrom ?? null,
    graceDays: p?.graceDays ?? null,
    graceUntil: s.graceUntil ?? null,
    issuedAt: p?.issuedAt ?? null,
    installedAt: s.installedAt,
    modules: p?.modules ?? [],
    properties,
    warnings,
  };
}

/**
 * Izin lisensi berlaku di tingkat organisasi (bukan per hotel), jadi dicek dari role
 * organisasi user: dibutuhkan izin license:read / license:update.
 */
function requireOrgPermission(db: Db, action: 'read' | 'update'): RequestHandler {
  return async (req, _res, next) => {
    try {
      const auth = authOf(req);
      const grant = await db.userOrgRole.findFirst({
        where: { userId: auth.userId, organizationId: auth.organizationId, role: { isActive: true, permissions: { some: { feature: 'license', action } } } },
        select: { userId: true },
      });
      if (!grant) throw new AppError(403, 'FORBIDDEN', undefined, { required: `license:${action}` });
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function licenseRoutes(db: Db, license: LicenseService, tokens: TokenService, _access: AccessService): Router {
  const router = Router();

  // Ringkas, tanpa login: untuk banner di layar login
  router.get('/status', async (_req, res) => {
    res.json(brief(await license.snapshot()));
  });

  router.get('/', requireAuth(tokens), requireOrgPermission(db, 'read'), async (_req, res) => {
    res.json(await detail(db, await license.snapshot()));
  });

  router.post('/', requireAuth(tokens), requireOrgPermission(db, 'update'), async (req, res) => {
    const auth = authOf(req);
    const { license: raw } = installLicenseBodySchema.parse(req.body);
    const s = await license.install(raw, { userId: auth.userId, deviceId: auth.deviceId, ip: req.ip });
    queueEvent(res, { type: 'license.updated', propertyId: null, feature: null, payload: { status: s.status, mode: s.mode } });
    res.json(await detail(db, s));
  });

  return router;
}

export const licensePaths: ZodOpenApiPathsObject = {
  '/api/v1/license/status': {
    get: {
      tags: ['License'],
      summary: 'Status lisensi ringkas (tanpa login)',
      security: [],
      responses: { '200': { description: 'Status', content: jsonContent(licenseStatusSchema) } },
    },
  },
  '/api/v1/license': {
    get: {
      tags: ['License'],
      summary: 'Detail lisensi',
      description: 'Butuh izin `license:read` di role tingkat organisasi.',
      responses: { '200': { description: 'Detail', content: jsonContent(licenseDetailSchema) }, ...protectedErrors },
    },
    post: {
      tags: ['License'],
      summary: 'Pasang / perbarui lisensi',
      description:
        'Tempel isi file lisensi dari Kovalen. Diverifikasi dengan tanda tangan digital tanpa internet. ' +
        'Lisensi harus untuk organisasi di server ini dan tidak lebih lama dari yang terpasang. Butuh izin `license:update` tingkat organisasi.',
      requestBody: { content: jsonContent(installLicenseBodySchema) },
      responses: {
        '200': { description: 'Lisensi terpasang', content: jsonContent(licenseDetailSchema) },
        ...protectedErrors,
        '400': errorResponse('LICENSE_INVALID atau LICENSE_ORGANIZATION_MISMATCH'),
        '409': errorResponse('LICENSE_OLDER'),
      },
    },
  },
};
