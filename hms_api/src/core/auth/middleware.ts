import type { Request, RequestHandler } from 'express';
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
