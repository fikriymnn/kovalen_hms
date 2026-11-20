import type { Db } from '../db/prisma.js';
import { permissionKey } from './permissions.js';

/** Konteks hotel aktif untuk satu request (diisi middleware requireProperty). */
export interface PropertyContext {
  propertyId: string;
  organizationId: string;
  role: { id: string; code: string; level: number };
  /** Asal role: tingkat organisasi (berlaku di semua hotel) atau khusus hotel ini */
  roleSource: 'organization' | 'property';
  /** Set "feature:action" */
  permissions: Set<string>;
}

type RoleWithPermissions = {
  id: string;
  code: string;
  level: number;
  isActive: boolean;
  permissions: { feature: string; action: string }[];
};

/**
 * Menentukan role user di satu properti.
 * Role per properti (UserPropertyRole) menimpa role tingkat organisasi (UserOrgRole).
 */
export class AccessService {
  constructor(private readonly db: Db) {}

  async resolve(userId: string, organizationId: string, propertyId: string): Promise<PropertyContext | null> {
    const [property, user] = await Promise.all([
      this.db.property.findFirst({ where: { id: propertyId, organizationId, isActive: true }, select: { id: true } }),
      // User yang dinonaktifkan langsung kehilangan akses, walau access token-nya belum kedaluwarsa
      this.db.user.findFirst({ where: { id: userId, organizationId, isActive: true }, select: { id: true } }),
    ]);
    if (!property || !user) return null;

    const include = { role: { include: { permissions: { select: { feature: true, action: true } } } } } as const;
    const [propertyRole, orgRole] = await Promise.all([
      this.db.userPropertyRole.findUnique({ where: { userId_propertyId: { userId, propertyId } }, include }),
      this.db.userOrgRole.findUnique({ where: { userId_organizationId: { userId, organizationId } }, include }),
    ]);

    const role: RoleWithPermissions | undefined = [propertyRole?.role, orgRole?.role].find((r) => r?.isActive);
    if (!role) return null;
    const roleSource = propertyRole?.role.isActive ? 'property' : 'organization';

    return {
      propertyId,
      organizationId,
      role: { id: role.id, code: role.code, level: role.level },
      roleSource,
      permissions: new Set(role.permissions.map((p) => permissionKey(p.feature, p.action))),
    };
  }
}
