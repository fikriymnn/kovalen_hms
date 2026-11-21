/**
 * Penegakan lisensi di satu tempat, sehingga modul lain tidak perlu tahu soal lisensi.
 *  - Semua respons /api/v1 membawa header X-License-Status dan X-License-Mode.
 *  - Mode READ_ONLY: permintaan yang mengubah data (POST/PUT/PATCH/DELETE) ditolak 403,
 *    kecuali login/logout/ganti password dan pemasangan lisensi. Baca, laporan, export tetap jalan.
 *  - Batas kamar: menambah atau mengaktifkan kamar melebihi lisensi ditolak.
 */
import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from '../db/prisma.js';
import { AppError } from '../errors/app-error.js';
import type { LicenseService } from './license.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Path (relatif terhadap /api/v1) yang tetap boleh ditulis saat read-only */
const ALWAYS_ALLOWED = [/^\/auth\//, /^\/license(\/|$)/];

const uuid = z.uuid();

export function licenseGuard(license: LicenseService): RequestHandler {
  return async (req, res, next) => {
    try {
      const header = req.header('x-property-id');
      const propertyId = header && uuid.safeParse(header).success ? header : undefined;
      const { mode, code, snapshot } = await license.modeFor(propertyId);
      res.setHeader('X-License-Status', snapshot.status);
      res.setHeader('X-License-Mode', mode);

      if (mode === 'READ_ONLY' && !SAFE_METHODS.has(req.method) && !ALWAYS_ALLOWED.some((p) => p.test(req.path))) {
        throw new AppError(403, 'LICENSE_READ_ONLY', undefined, { status: snapshot.status, reason: code });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

const bulkBody = z.object({ from: z.number().int(), to: z.number().int() });

/** Batas jumlah kamar aktif per hotel sesuai lisensi. */
export function roomLimitGuard(license: LicenseService, db: Db): RequestHandler {
  return async (req, res, next) => {
    try {
      const propertyId = req.header('x-property-id');
      if (!propertyId || !uuid.safeParse(propertyId).success) return next();

      let adding = 0;
      if (req.method === 'POST' && req.path === '/rooms') adding = 1;
      else if (req.method === 'POST' && req.path === '/rooms/bulk') {
        const b = bulkBody.safeParse(req.body);
        adding = b.success ? Math.max(0, b.data.to - b.data.from + 1) : 0;
      } else if (req.method === 'PATCH' && /^\/rooms\/[^/]+$/.test(req.path) && req.body?.isActive === true) {
        const id = req.path.split('/')[2]!;
        const room = uuid.safeParse(id).success ? await db.room.findFirst({ where: { id, propertyId }, select: { isActive: true } }) : null;
        adding = room && !room.isActive ? 1 : 0;
      }
      if (adding === 0) return next();

      const max = await license.maxRoomsFor(propertyId);
      if (max === null) return next(); // tidak tercakup: sudah ditangani licenseGuard
      const active = await db.room.count({ where: { propertyId, isActive: true } });
      if (active + adding > max) {
        throw new AppError(403, 'LICENSE_ROOM_LIMIT', undefined, { max, active, adding }, { max });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
