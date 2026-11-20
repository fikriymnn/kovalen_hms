import type { Db } from '../../core/db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';

const detailInclude = {
  permissions: { select: { feature: true, action: true }, orderBy: [{ feature: 'asc' }, { action: 'asc' }] },
  approvalLimits: { select: { action: true, maxAmount: true }, orderBy: { action: 'asc' } },
  _count: { select: { orgUsers: true, propertyUsers: true } },
} satisfies Prisma.RoleInclude;

export class RolesRepository {
  constructor(private readonly db: Db) {}

  list(organizationId: string) {
    return this.db.role.findMany({
      where: { organizationId },
      orderBy: [{ level: 'asc' }, { code: 'asc' }],
      include: { _count: { select: { permissions: true, orgUsers: true, propertyUsers: true } } },
    });
  }

  findDetail(organizationId: string, id: string) {
    return this.db.role.findFirst({ where: { id, organizationId }, include: detailInclude });
  }

  findByCode(organizationId: string, code: string) {
    return this.db.role.findUnique({ where: { organizationId_code: { organizationId, code } } });
  }
}

export type RoleDetailRecord = NonNullable<Awaited<ReturnType<RolesRepository['findDetail']>>>;
