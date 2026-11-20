import type { Db } from '../../core/db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type I18n = Record<string, string>;

export interface AccessibleProperty {
  id: string;
  code: string;
  name: string;
  role: { code: string; name: I18n };
}

export class AuthRepository {
  constructor(private readonly db: Db) {}

  findUserByUsername(username: string) {
    return this.db.user.findUnique({ where: { username }, include: { organization: true } });
  }

  findUserById(id: string) {
    return this.db.user.findUnique({ where: { id }, include: { organization: true } });
  }

  /**
   * Properti yang bisa diakses user.
   * Role tingkat organisasi berlaku untuk semua properti; role per properti menimpanya untuk properti itu.
   */
  async findAccessibleProperties(userId: string, organizationId: string): Promise<AccessibleProperty[]> {
    const [orgRoles, propertyRoles] = await Promise.all([
      this.db.userOrgRole.findMany({ where: { userId, organizationId }, include: { role: true } }),
      this.db.userPropertyRole.findMany({ where: { userId, property: { isActive: true } }, include: { role: true, property: true } }),
    ]);

    const result = new Map<string, AccessibleProperty>();
    const orgRole = orgRoles.find((r) => r.role.isActive)?.role;
    if (orgRole) {
      const properties = await this.db.property.findMany({ where: { organizationId, isActive: true }, orderBy: { code: 'asc' } });
      for (const p of properties) {
        result.set(p.id, { id: p.id, code: p.code, name: p.name, role: { code: orgRole.code, name: orgRole.name as I18n } });
      }
    }
    for (const pr of propertyRoles) {
      if (!pr.role.isActive) continue;
      result.set(pr.property.id, {
        id: pr.property.id,
        code: pr.property.code,
        name: pr.property.name,
        role: { code: pr.role.code, name: pr.role.name as I18n },
      });
    }
    return [...result.values()].sort((a, b) => a.code.localeCompare(b.code));
  }

  findDevice(id: string) {
    return this.db.device.findUnique({ where: { id } });
  }

  upsertDevice(tx: Tx, device: { id: string; name: string; platform: string; appVersion?: string | undefined }) {
    const now = new Date();
    return tx.device.upsert({
      where: { id: device.id },
      create: { id: device.id, name: device.name, platform: device.platform, appVersion: device.appVersion ?? null, lastSeenAt: now },
      update: { name: device.name, platform: device.platform, appVersion: device.appVersion ?? null, lastSeenAt: now },
    });
  }

  findRefreshToken(tokenHash: string) {
    return this.db.refreshToken.findUnique({ where: { tokenHash } });
  }
}
