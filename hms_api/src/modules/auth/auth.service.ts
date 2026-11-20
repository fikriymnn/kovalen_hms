import { recordAudit } from '../../core/audit/audit.service.js';
import { burnPasswordCheck, checkPasswordPolicy, hashPassword, verifyPassword } from '../../core/auth/password.js';
import { hashRefreshToken, type AccessClaims, type TokenService } from '../../core/auth/tokens.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthRepository } from './auth.repository.js';
import type { DeviceInput, TokenPair, UserProfile } from './auth.schema.js';

type Tx = Prisma.TransactionClient;

export interface AuthPolicy {
  maxAttempts: number;
  lockMinutes: number;
}

export interface RequestMeta {
  ip?: string | undefined;
}

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuthRepository,
    private readonly tokens: TokenService,
    private readonly policy: AuthPolicy,
  ) {}

  async login(input: { username: string; password: string; device?: DeviceInput | undefined }, meta: RequestMeta) {
    const user = await this.repo.findUserByUsername(input.username);

    if (!user) {
      await burnPasswordCheck(input.password);
      await recordAudit(this.db, { category: 'AUTH', action: 'auth.login_failed', reason: 'unknown_user', after: { username: input.username }, ip: meta.ip });
      throw new AppError(401, 'INVALID_CREDENTIALS');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new AppError(423, 'ACCOUNT_LOCKED', undefined, undefined, { minutes });
    }

    const valid = await verifyPassword(user.passwordHash, input.password);
    if (!valid) {
      const attempts = user.failedLoginCount + 1;
      const lock = attempts >= this.policy.maxAttempts;
      await this.db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: lock
            ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + this.policy.lockMinutes * 60_000) }
            : { failedLoginCount: attempts },
        });
        await recordAudit(tx, {
          category: 'AUTH',
          action: lock ? 'auth.account_locked' : 'auth.login_failed',
          userId: user.id,
          reason: 'wrong_password',
          after: { attempts },
          ip: meta.ip,
        });
      });
      if (lock) throw new AppError(423, 'ACCOUNT_LOCKED', undefined, undefined, { minutes: this.policy.lockMinutes });
      throw new AppError(401, 'INVALID_CREDENTIALS');
    }

    if (!user.isActive || !user.organization.isActive) throw new AppError(403, 'ACCOUNT_INACTIVE');

    if (input.device) {
      const existing = await this.repo.findDevice(input.device.id);
      if (existing && !existing.isActive) throw new AppError(403, 'DEVICE_INACTIVE');
    }

    const deviceId = input.device?.id ?? null;
    const tokens = await this.db.$transaction(async (tx) => {
      if (input.device) await this.repo.upsertDevice(tx, input.device);
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const pair = await this.issueTokens(tx, {
        userId: user.id,
        organizationId: user.organizationId,
        deviceId,
        sessionId: newId(),
        mustChangePassword: user.mustChangePassword,
      });
      await recordAudit(tx, { category: 'AUTH', action: 'auth.login', userId: user.id, deviceId, ip: meta.ip });
      return pair;
    });

    return { ...stripId(tokens), user: await this.profile(user.id) };
  }

  /** Rotasi refresh token. Token lama yang dipakai ulang → seluruh sesi (family) dicabut. */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<TokenPair> {
    const stored = await this.repo.findRefreshToken(hashRefreshToken(refreshToken));
    if (!stored) throw new AppError(401, 'REFRESH_TOKEN_INVALID');

    if (stored.revokedAt) {
      await this.db.$transaction(async (tx) => {
        await this.revokeFamily(tx, stored.familyId);
        await recordAudit(tx, {
          category: 'AUTH',
          action: 'auth.refresh_reuse_detected',
          userId: stored.userId,
          deviceId: stored.deviceId,
          after: { sessionId: stored.familyId },
          ip: meta.ip,
        });
      });
      throw new AppError(401, 'REFRESH_TOKEN_REUSED');
    }

    if (stored.expiresAt <= new Date()) throw new AppError(401, 'REFRESH_TOKEN_INVALID');

    const user = await this.repo.findUserById(stored.userId);
    if (!user || !user.isActive || !user.organization.isActive) {
      await this.db.$transaction((tx) => this.revokeFamily(tx, stored.familyId));
      throw new AppError(401, 'REFRESH_TOKEN_INVALID');
    }

    return this.db.$transaction(async (tx) => {
      // Klaim token lama secara atomik: request paralel dengan token yang sama hanya satu yang menang.
      const claimed = await tx.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (claimed.count === 0) throw new AppError(401, 'REFRESH_TOKEN_INVALID');

      const pair = await this.issueTokens(tx, {
        userId: user.id,
        organizationId: user.organizationId,
        deviceId: stored.deviceId,
        sessionId: stored.familyId,
        mustChangePassword: user.mustChangePassword,
      });
      await tx.refreshToken.update({ where: { id: stored.id }, data: { replacedById: pair.refreshTokenId } });
      if (stored.deviceId) await tx.device.update({ where: { id: stored.deviceId }, data: { lastSeenAt: new Date() } });
      return pair;
    }).then(stripId);
  }

  /** Logout: cabut seluruh sesi milik refresh token ini. Token yang tidak dikenal diabaikan (idempoten). */
  async logout(refreshToken: string, auth: AccessClaims, meta: RequestMeta): Promise<void> {
    const stored = await this.repo.findRefreshToken(hashRefreshToken(refreshToken));
    if (!stored || stored.userId !== auth.userId) return;
    await this.db.$transaction(async (tx) => {
      await this.revokeFamily(tx, stored.familyId);
      await recordAudit(tx, { category: 'AUTH', action: 'auth.logout', userId: auth.userId, deviceId: auth.deviceId, ip: meta.ip });
    });
  }

  /** Ganti password: semua sesi lama dicabut, lalu sesi baru diterbitkan untuk perangkat ini. */
  async changePassword(auth: AccessClaims, input: { currentPassword: string; newPassword: string }, meta: RequestMeta): Promise<TokenPair> {
    const user = await this.repo.findUserById(auth.userId);
    if (!user || !user.isActive) throw new AppError(401, 'TOKEN_INVALID');

    if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
      await recordAudit(this.db, { category: 'AUTH', action: 'auth.change_password_failed', userId: user.id, ip: meta.ip });
      throw new AppError(400, 'CURRENT_PASSWORD_WRONG');
    }

    const violations = checkPasswordPolicy(input.newPassword, { username: user.username, currentPassword: input.currentPassword });
    if (violations.length > 0) throw new AppError(400, 'PASSWORD_POLICY', undefined, { violations });

    const passwordHash = await hashPassword(input.newPassword);
    return this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date(), version: { increment: 1 } },
      });
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      const pair = await this.issueTokens(tx, {
        userId: user.id,
        organizationId: user.organizationId,
        deviceId: auth.deviceId,
        sessionId: newId(),
        mustChangePassword: false,
      });
      await recordAudit(tx, { category: 'AUTH', action: 'auth.password_changed', userId: user.id, deviceId: auth.deviceId, ip: meta.ip });
      return pair;
    }).then(stripId);
  }

  async profile(userId: string): Promise<UserProfile> {
    const user = await this.repo.findUserById(userId);
    if (!user || !user.isActive) throw new AppError(401, 'TOKEN_INVALID');
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      language: user.language,
      mustChangePassword: user.mustChangePassword,
      organization: { id: user.organization.id, code: user.organization.code, name: user.organization.name },
      properties: await this.repo.findAccessibleProperties(user.id, user.organizationId),
    };
  }

  private async issueTokens(tx: Tx, claims: AccessClaims): Promise<TokenPair & { refreshTokenId: string }> {
    const refresh = this.tokens.generateRefreshToken();
    const refreshTokenId = newId();
    await tx.refreshToken.create({
      data: {
        id: refreshTokenId,
        userId: claims.userId,
        deviceId: claims.deviceId,
        familyId: claims.sessionId,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
      },
    });
    return {
      refreshTokenId,
      accessToken: await this.tokens.signAccessToken(claims),
      accessTokenExpiresIn: this.tokens.accessTtlSeconds,
      refreshToken: refresh.token,
      refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
    };
  }

  private async revokeFamily(tx: Tx, familyId: string): Promise<void> {
    await tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}

function stripId<T extends { refreshTokenId: string }>({ refreshTokenId: _, ...rest }: T): Omit<T, 'refreshTokenId'> {
  return rest;
}
