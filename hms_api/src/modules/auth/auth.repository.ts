import { permissionKey } from '../../core/auth/permissions.js';
import type { Db } from '../../core/db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { SETTINGS, type ThemeId } from '../../core/settings/catalog.js';

type Tx = Prisma.TransactionClient;
type I18n = Record<string, string>;

export interface AccessibleProperty {
  id: string;
  code: string;
  name: string;
  role: { code: string; name: I18n };
  /** "feature:action", untuk menyembunyikan menu yang tidak boleh diakses di aplikasi */
  permissions: string[];
  /** Tema warna hotel (setting appearance.theme) */
  theme: ThemeId;
}

const roleInclude = { role: { include: { permissions: { select: { feature: true, action: true } } } } } as const;
type RoleRecord = { code: string; name: unknown; isActive: boolean; permissions: { feature: string; action: string }[] };
const roleView = (role: RoleRecord) => ({
  role: { code: role.code, name: role.name as I18n },
  permissions: role.permissions.map((p) => permissionKey(p.feature, p.action)).sort(),
});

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
      this.db.userOrgRole.findMany({ where: { userId, organizationId }, include: roleInclude }),
      this.db.userPropertyRole.findMany({
        where: { userId, property: { isActive: true, organizationId } },
        include: { ...roleInclude, property: true },
      }),
    ]);

    const result = new Map<string, AccessibleProperty>();
    const orgRole = orgRoles.find((r) => r.role.isActive)?.role;
    if (orgRole) {
      const properties = await this.db.property.findMany({ where: { organizationId, isActive: true }, orderBy: { code: 'asc' } });
      for (const p of properties) {
        result.set(p.id, { id: p.id, code: p.code, name: p.name, theme: SETTINGS.theme.default, ...roleView(orgRole) });
      }
    }
    for (const pr of propertyRoles) {
      if (!pr.role.isActive) continue;
      result.set(pr.property.id, { id: pr.property.id, code: pr.property.code, name: pr.property.name, theme: SETTINGS.theme.default, ...roleView(pr.role) });
    }
    // Tema tiap hotel (setting appearance.theme) ikut dikirim agar semua user mendapat tema hotelnya
    const themes = await this.db.settingValue.findMany({ where: { propertyId: { in: [...result.keys()] }, key: SETTINGS.theme.key } });
    for (const t of themes) {
      const parsed = SETTINGS.theme.schema.safeParse(t.value);
      const p = result.get(t.propertyId);
      if (p && parsed.success) p.theme = parsed.data;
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
