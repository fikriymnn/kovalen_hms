import type { KeyObject } from 'node:crypto';
import { recordAudit } from '../audit/audit.service.js';
import { enqueueOutbox } from '../outbox/outbox.js';
import type { Db } from '../db/prisma.js';
import { AppError } from '../errors/app-error.js';
import { todayIn } from '../time/date.js';
import { evaluateLicense, type LicenseEvaluation, type LicenseMode } from './license-evaluate.js';
import { publicKeyFrom, verifyLicense } from './license-format.js';

const CACHE_MS = 30_000;

export interface LicenseSnapshot extends LicenseEvaluation {
  /** Kode properti → id, untuk properti di database */
  propertyIds: Map<string, string>;
  installedAt: Date | null;
}

export class LicenseService {
  private readonly key: KeyObject;
  private cache: { at: number; value: LicenseSnapshot } | null = null;

  constructor(
    private readonly db: Db,
    publicKey: string,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.key = publicKeyFrom(publicKey);
  }

  invalidate(): void {
    this.cache = null;
  }

  async snapshot(): Promise<LicenseSnapshot> {
    const now = this.clock();
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS && now.getTime() >= this.cache.at) return this.cache.value;

    const [state, orgs, properties] = await Promise.all([
      this.db.licenseState.findUnique({ where: { id: 1 } }),
      this.db.organization.findMany({ select: { code: true } }),
      this.db.property.findMany({ select: { id: true, code: true, timezone: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const timezone = properties[0]?.timezone ?? 'Asia/Jakarta';
    const evaluation = evaluateLicense({
      verified: state?.licenseRaw ? verifyLicense(state.licenseRaw, this.key) : null,
      organizationCodes: orgs.map((o) => o.code),
      now,
      today: todayIn(timezone, now),
      lastSeenAt: state?.lastSeenAt ?? null,
    });

    // Catat waktu terbesar yang pernah terlihat (hanya maju), untuk deteksi jam dimundurkan
    if (evaluation.status !== 'CLOCK_TAMPERED' && (!state?.lastSeenAt || now > state.lastSeenAt)) {
      await this.db.licenseState.upsert({
        where: { id: 1 },
        create: { id: 1, lastSeenAt: now, lastCheckAt: now },
        update: { lastSeenAt: now, lastCheckAt: now },
      });
    }

    const value: LicenseSnapshot = {
      ...evaluation,
      propertyIds: new Map(properties.map((p) => [p.code, p.id])),
      installedAt: state?.installedAt ?? null,
    };
    this.cache = { at: now.getTime(), value };
    return value;
  }

  /** Mode untuk satu properti: READ_ONLY juga bila properti tidak tercakup lisensi. */
  async modeFor(propertyId: string | undefined): Promise<{ mode: LicenseMode; code: string; snapshot: LicenseSnapshot }> {
    const s = await this.snapshot();
    if (s.mode === 'READ_ONLY') return { mode: 'READ_ONLY', code: `LICENSE_${s.status}`, snapshot: s };
    if (propertyId && s.payload) {
      const covered = new Set(s.payload.properties.map((p) => s.propertyIds.get(p.code)).filter(Boolean));
      if (!covered.has(propertyId)) return { mode: 'READ_ONLY', code: 'LICENSE_PROPERTY_NOT_COVERED', snapshot: s };
    }
    return { mode: 'FULL', code: `LICENSE_${s.status}`, snapshot: s };
  }

  async maxRoomsFor(propertyId: string): Promise<number | null> {
    const s = await this.snapshot();
    const entry = s.payload?.properties.find((p) => s.propertyIds.get(p.code) === propertyId);
    return entry?.maxRooms ?? null;
  }

  /**
   * Pasang lisensi baru. Lisensi harus sah, untuk organisasi di server ini, dan tidak lebih lama
   * dari lisensi terpasang. Lisensi baru dari Kovalen juga memulihkan deteksi jam
   * (lastSeenAt diatur ulang), sebagai jalur support bila jam server pernah salah set ke masa depan.
   */
  async install(raw: string, actor: { userId: string; deviceId: string | null; ip?: string | undefined }): Promise<LicenseSnapshot> {
    const verified = verifyLicense(raw, this.key);
    if (!verified.ok) throw new AppError(400, 'LICENSE_INVALID', undefined, { reason: verified.reason });
    const payload = verified.payload;
    const org = await this.db.organization.findUnique({ where: { code: payload.organizationCode } });
    if (!org) throw new AppError(400, 'LICENSE_ORGANIZATION_MISMATCH', undefined, { organizationCode: payload.organizationCode });

    const state = await this.db.licenseState.findUnique({ where: { id: 1 } });
    const current = state?.licenseRaw ? verifyLicense(state.licenseRaw, this.key) : null;
    if (current?.ok && Date.parse(payload.issuedAt) < Date.parse(current.payload.issuedAt)) {
      throw new AppError(409, 'LICENSE_OLDER', undefined, { installedIssuedAt: current.payload.issuedAt });
    }

    const now = this.clock();
    const issuedAt = new Date(payload.issuedAt);
    const lastSeenAt = issuedAt > now ? issuedAt : now;
    await this.db.$transaction(async (tx) => {
      await tx.licenseState.upsert({
        where: { id: 1 },
        create: { id: 1, licenseRaw: raw.trim(), installedAt: now, installedBy: actor.userId, lastSeenAt, lastCheckAt: now },
        update: { licenseRaw: raw.trim(), installedAt: now, installedBy: actor.userId, lastSeenAt, lastCheckAt: now },
      });
      // Cloud Hub dikabari lisensi mana yang aktif di server ini
      await enqueueOutbox(tx, {
        propertyId: null,
        entity: 'license',
        entityId: payload.id,
        operation: 'UPSERT',
        payload: { licenseId: payload.id, installedAt: now.toISOString(), expiresAt: payload.expiresAt },
      });
      await recordAudit(tx, {
        category: 'SYSTEM',
        action: 'license.install',
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'license',
        entityId: payload.id,
        ...(current?.ok ? { before: { id: current.payload.id, expiresAt: current.payload.expiresAt } } : {}),
        after: { id: payload.id, model: payload.model, expiresAt: payload.expiresAt, properties: payload.properties },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    this.invalidate();
    return this.snapshot();
  }
}
