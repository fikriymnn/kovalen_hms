import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import type { AccessService, PropertyContext } from './access.js';
import { permissionKey, type Action, type Feature } from './permissions.js';
import { AppError } from '../errors/app-error.js';
import type { AccessClaims, TokenService } from './tokens.js';

export interface RequireAuthOptions {
  /** Izinkan user yang masih wajib ganti password (hanya untuk /auth/me, /auth/change-password, /auth/logout). */
  allowPasswordChangePending?: boolean;
}

/** Verifikasi header `Authorization: Bearer <access token>` dan isi req.auth. */
export function requireAuth(tokens: TokenService, options: RequireAuthOptions = {}): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'UNAUTHENTICATED');

    const claims = await tokens.verifyAccessToken(header.slice('Bearer '.length).trim());
    if (claims.mustChangePassword && !options.allowPasswordChangePending) {
      throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED');
    }

    req.auth = claims;
    next();
  };
}

/** Ambil klaim auth di handler yang sudah dilindungi requireAuth. */
export function authOf(req: Request): AccessClaims {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED');
  return req.auth;
}

export const PROPERTY_HEADER = 'x-property-id';
const uuidSchema = z.uuid();

/**
 * Wajibkan header X-Property-Id dan pastikan user punya role aktif di properti itu.
 * Pasang setelah requireAuth.
 */
export function requireProperty(access: AccessService): RequestHandler {
  return async (req, _res, next) => {
    const auth = authOf(req);
    const raw = req.header(PROPERTY_HEADER);
    if (!raw) throw new AppError(400, 'PROPERTY_REQUIRED');
    const parsed = uuidSchema.safeParse(raw.trim());
    if (!parsed.success) throw new AppError(400, 'PROPERTY_REQUIRED');

    const context = await access.resolve(auth.userId, auth.organizationId, parsed.data);
    if (!context) throw new AppError(403, 'PROPERTY_ACCESS_DENIED');

    req.property = context;
    next();
  };
}

/** Wajibkan izin tertentu di properti aktif. Pasang setelah requireProperty. */
export function requirePermission(feature: Feature, action: Action): RequestHandler {
  return (req, _res, next) => {
    const context = propertyOf(req);
    if (!context.permissions.has(permissionKey(feature, action))) {
      throw new AppError(403, 'FORBIDDEN', undefined, { required: permissionKey(feature, action) });
    }
    next();
  };
}

export function propertyOf(req: Request): PropertyContext {
  if (!req.property) throw new AppError(400, 'PROPERTY_REQUIRED');
  return req.property;
}
