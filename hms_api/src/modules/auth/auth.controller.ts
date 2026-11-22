import type { Request, RequestHandler, Response } from 'express';
import { authOf } from '../../core/auth/middleware.js';
import { AppError } from '../../core/errors/app-error.js';
import { changePasswordBodySchema, loginBodySchema, refreshBodySchema } from './auth.schema.js';
import type { AuthService } from './auth.service.js';

const meta = (req: Request) => ({ ip: req.ip });

/**
 * Mode cookie untuk klien web: header `X-Auth-Mode: cookie`.
 * Refresh token disimpan di cookie httpOnly (tidak bisa dibaca JavaScript) dan tidak dikirim di body.
 * Header custom hanya bisa dikirim dari origin yang sama (tanpa izin CORS), sehingga cookie ini
 * tidak bisa disalahgunakan situs lain (CSRF). Klien mobile tetap memakai body seperti biasa.
 */
export const REFRESH_COOKIE = 'hms_rt';
const COOKIE_PATH = '/api/v1/auth';

const cookieMode = (req: Request) => req.header('x-auth-mode')?.toLowerCase() === 'cookie';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

function setRefreshCookie(req: Request, res: Response, token: string, expiresAt: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure, // server hotel di LAN bisa http; di https cookie otomatis Secure
    path: COOKIE_PATH,
    expires: new Date(expiresAt),
  });
}

function clearRefreshCookie(req: Request, res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: COOKIE_PATH });
}

/** Kirim pasangan token: di mode cookie refresh token pindah ke cookie. */
function sendTokens<T extends { refreshToken?: string | undefined; refreshTokenExpiresAt: string }>(req: Request, res: Response, result: T): void {
  if (!cookieMode(req) || !result.refreshToken) {
    res.json(result);
    return;
  }
  setRefreshCookie(req, res, result.refreshToken, result.refreshTokenExpiresAt);
  const { refreshToken: _omit, ...rest } = result;
  res.json(rest);
}

function refreshTokenFrom(req: Request): string {
  const { refreshToken } = refreshBodySchema.parse(req.body ?? {});
  const token = refreshToken ?? (cookieMode(req) ? readCookie(req, REFRESH_COOKIE) : undefined);
  if (!token) throw new AppError(401, 'UNAUTHENTICATED');
  return token;
}

export class AuthController {
  constructor(private readonly service: AuthService) {}

  login: RequestHandler = async (req, res) => {
    const body = loginBodySchema.parse(req.body);
    sendTokens(req, res, await this.service.login(body, meta(req)));
  };

  refresh: RequestHandler = async (req, res) => {
    try {
      sendTokens(req, res, await this.service.refresh(refreshTokenFrom(req), meta(req)));
    } catch (err) {
      if (cookieMode(req)) clearRefreshCookie(req, res);
      throw err;
    }
  };

  logout: RequestHandler = async (req, res) => {
    const token = refreshTokenFrom(req);
    await this.service.logout(token, authOf(req), meta(req));
    if (cookieMode(req)) clearRefreshCookie(req, res);
    res.status(204).end();
  };

  changePassword: RequestHandler = async (req, res) => {
    const body = changePasswordBodySchema.parse(req.body);
    sendTokens(req, res, await this.service.changePassword(authOf(req), body, meta(req)));
  };

  me: RequestHandler = async (req, res) => {
    res.json(await this.service.profile(authOf(req).userId));
  };
}
