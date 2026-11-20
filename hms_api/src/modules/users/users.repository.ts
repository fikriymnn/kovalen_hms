import type { Db } from '../../core/db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';

const roleSelect = { id: true, code: true, name: true, level: true, isActive: true, organizationId: true } as const;

export const userDetailInclude = {
  orgRoles: { include: { role: { select: roleSelect } } },
  propertyRoles: {
    include: { role: { select: roleSelect }, property: { select: { id: true, code: true, name: true } } },
    orderBy: { property: { code: 'asc' } },
  },
} satisfies Prisma.UserInclude;

export class UsersRepository {
  constructor(private readonly db: Db) {}

  /** User yang punya akses ke hotel ini: lewat role organisasi atau role khusus hotel ini. */
  listForProperty(organizationId: string, propertyId: string) {
    return this.db.user.findMany({
      where: {
        organizationId,
        OR: [{ orgRoles: { some: { organizationId } } }, { propertyRoles: { some: { propertyId } } }],
      },
      include: {
        orgRoles: { where: { organizationId }, include: { role: { select: roleSelect } } },
        propertyRoles: { where: { propertyId }, include: { role: { select: roleSelect } } },
      },
      orderBy: { username: 'asc' },
    });
  }

  findDetail(organizationId: string, id: string) {
    return this.db.user.findFirst({ where: { id, organizationId }, include: userDetailInclude });
  }

  findByUsername(username: string) {
    return this.db.user.findUnique({ where: { username } });
  }

  findRoleWithPermissions(organizationId: string, roleId: string) {
    return this.db.role.findFirst({
      where: { id: roleId, organizationId },
      include: { permissions: { select: { feature: true, action: true } } },
    });
  }
}

export type UserDetailRecord = NonNullable<Awaited<ReturnType<UsersRepository['findDetail']>>>;
