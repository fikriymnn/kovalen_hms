import { createHash, randomBytes } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import { AppError } from '../errors/app-error.js';

const ISSUER = 'kovalen-hms';
const AUDIENCE = 'kovalen-hms-app';

/** Isi access token. Nama klaim pendek agar token ringkas. */
export interface AccessClaims {
  userId: string;
  organizationId: string;
  deviceId: string | null;
  /** Family refresh token (sesi) */
  sessionId: string;
  mustChangePassword: boolean;
}

export class TokenService {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    readonly accessTtlSeconds: number,
    readonly refreshTtlDays: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  async signAccessToken(claims: AccessClaims): Promise<string> {
    return new SignJWT({ org: claims.organizationId, dev: claims.deviceId, sid: claims.sessionId, pwc: claims.mustChangePassword })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtlSeconds}s`)
      .sign(this.key);
  }

  async verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
      if (typeof payload.sub !== 'string' || typeof payload.org !== 'string' || typeof payload.sid !== 'string') {
        throw new AppError(401, 'TOKEN_INVALID');
      }
      return {
        userId: payload.sub,
        organizationId: payload.org,
        deviceId: typeof payload.dev === 'string' ? payload.dev : null,
        sessionId: payload.sid,
        mustChangePassword: payload.pwc === true,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof errors.JOSEError) throw new AppError(401, 'TOKEN_INVALID');
      throw error;
    }
  }

  /** Refresh token acak 256-bit. Yang disimpan di database hanya hash SHA-256-nya. */
  generateRefreshToken(): { token: string; tokenHash: string; expiresAt: Date } {
    const token = randomBytes(32).toString('base64url');
    return {
      token,
      tokenHash: hashRefreshToken(token),
      expiresAt: new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000),
    };
  }
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
