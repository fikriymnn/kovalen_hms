import type { PropertyContext } from '../../core/auth/access.js';
import { ACTION_LABELS, APPROVAL_ACTIONS, FEATURE_LABELS, permissionKey } from '../../core/auth/permissions.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { RoleDetailRecord, RolesRepository } from './roles.repository.js';
import type { CreateRoleBody, RoleDetail, UpdateRoleBody } from './roles.schema.js';

type Tx = Prisma.TransactionClient;
type Permission = { feature: string; action: string };
type ApprovalLimitInput = { action: string; maxAmount: string | null };

export interface Actor {
  userId: string;
  deviceId: string | null;
  context: PropertyContext;
}

const OWNER_CODE = 'OWNER';

export class RolesService {
  constructor(
    private readonly db: Db,
    private readonly repo: RolesRepository,
  ) {}

  catalog() {
    return {
      features: Object.entries(FEATURE_LABELS).map(([key, label]) => ({ key, label })),
      actions: Object.entries(ACTION_LABELS).map(([key, label]) => ({ key, label })),
      approvalActions: Object.entries(APPROVAL_ACTIONS).map(([key, label]) => ({ key, label })),
    };
  }

  async list(actor: Actor) {
    const roles = await this.repo.list(actor.context.organizationId);
    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name as Record<string, string>,
      level: r.level,
      isSystem: r.isSystem,
      isActive: r.isActive,
      version: r.version,
      permissionCount: r._count.permissions,
      userCount: r._count.orgUsers + r._count.propertyUsers,
    }));
  }

  async get(actor: Actor, id: string): Promise<RoleDetail> {
    return toDetail(await this.findOrFail(actor, id));
  }

  async create(actor: Actor, body: CreateRoleBody, ip?: string): Promise<RoleDetail> {
    this.assertLevelBelowActor(actor, body.level);
    const permissions = dedupe(body.permissions);
    this.assertNoEscalation(actor, permissions);

    if (await this.repo.findByCode(actor.context.organizationId, body.code)) throw new AppError(409, 'ROLE_CODE_TAKEN');

    const id = newId();
    await this.db.$transaction(async (tx) => {
      await tx.role.create({
        data: { id, organizationId: actor.context.organizationId, code: body.code, name: body.name, level: body.level, isSystem: false },
      });
      await this.writePermissions(tx, id, permissions);
      await this.writeApprovalLimits(tx, id, body.approvalLimits);
      await recordAudit(tx, {
        category: 'DATA',
        action: 'role.create',
        propertyId: actor.context.propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'role',
        entityId: id,
        after: { code: body.code, level: body.level, permissions: permissions.map(key), approvalLimits: body.approvalLimits },
        ...(ip ? { ip } : {}),
      });
    });
    return this.get(actor, id);
  }

  async update(actor: Actor, id: string, body: UpdateRoleBody, ip?: string): Promise<RoleDetail> {
    const current = await this.findOrFail(actor, id);
    this.assertManageable(actor, current);
    if (body.level !== undefined) this.assertLevelBelowActor(actor, body.level);

    const permissions = body.permissions ? dedupe(body.permissions) : undefined;
    if (permissions) this.assertNoEscalation(actor, permissions);

    const before = toDetail(current);
    await this.db.$transaction(async (tx) => {
      const updated = await tx.role.updateMany({
        where: { id, version: body.version },
        data: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.level !== undefined ? { level: body.level } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw new AppError(409, 'VERSION_CONFLICT');

      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await this.writePermissions(tx, id, permissions);
      }
      if (body.approvalLimits) {
        await tx.approvalLimit.deleteMany({ where: { roleId: id } });
        await this.writeApprovalLimits(tx, id, body.approvalLimits);
      }

      await recordAudit(tx, {
        category: 'DATA',
        action: 'role.update',
        propertyId: actor.context.propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'role',
        entityId: id,
        before: auditView(before),
        after: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.level !== undefined ? { level: body.level } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(permissions ? { permissions: permissions.map(key) } : {}),
          ...(body.approvalLimits ? { approvalLimits: body.approvalLimits } : {}),
        },
        ...(ip ? { ip } : {}),
      });
    });
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string, ip?: string): Promise<void> {
    const current = await this.findOrFail(actor, id);
    this.assertManageable(actor, current);
    if (current.isSystem) throw new AppError(409, 'ROLE_SYSTEM_UNDELETABLE');

    const users = current._count.orgUsers + current._count.propertyUsers;
    if (users > 0) throw new AppError(409, 'ROLE_IN_USE', undefined, undefined, { count: users });

    await this.db.$transaction(async (tx) => {
      await tx.role.delete({ where: { id } }); // izin dan batas approval ikut terhapus (cascade)
      await recordAudit(tx, {
        category: 'DATA',
        action: 'role.delete',
        propertyId: actor.context.propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'role',
        entityId: id,
        before: auditView(toDetail(current)),
        ...(ip ? { ip } : {}),
      });
    });
  }

  private async findOrFail(actor: Actor, id: string): Promise<RoleDetailRecord> {
    const role = await this.repo.findDetail(actor.context.organizationId, id);
    if (!role) throw new AppError(404, 'ROLE_NOT_FOUND');
    return role;
  }

  /** Owner tidak bisa diubah siapa pun; role lain hanya oleh user dengan level lebih tinggi (angka lebih kecil). */
  private assertManageable(actor: Actor, role: { code: string; level: number; isSystem: boolean }): void {
    if (role.isSystem && role.code === OWNER_CODE) throw new AppError(403, 'ROLE_PROTECTED');
    if (role.level <= actor.context.role.level) {
      throw new AppError(403, 'ROLE_LEVEL_FORBIDDEN', undefined, undefined, { level: actor.context.role.level });
    }
  }

  private assertLevelBelowActor(actor: Actor, level: number): void {
    if (level <= actor.context.role.level) {
      throw new AppError(403, 'ROLE_LEVEL_FORBIDDEN', undefined, undefined, { level: actor.context.role.level });
    }
  }

  /** Mencegah eskalasi: hanya boleh memberi izin yang dimiliki sendiri di hotel aktif. */
  private assertNoEscalation(actor: Actor, permissions: Permission[]): void {
    const missing = permissions.map(key).filter((k) => !actor.context.permissions.has(k));
    if (missing.length > 0) throw new AppError(403, 'PERMISSION_ESCALATION', undefined, { notOwned: missing });
  }

  private async writePermissions(tx: Tx, roleId: string, permissions: Permission[]): Promise<void> {
    if (permissions.length === 0) return;
    await tx.rolePermission.createMany({ data: permissions.map((p) => ({ roleId, feature: p.feature, action: p.action })) });
  }

  private async writeApprovalLimits(tx: Tx, roleId: string, limits: ApprovalLimitInput[]): Promise<void> {
    const unique = new Map(limits.map((l) => [l.action, l]));
    if (unique.size === 0) return;
    await tx.approvalLimit.createMany({
      data: [...unique.values()].map((l) => ({
        id: newId(),
        roleId,
        action: l.action,
        maxAmount: l.maxAmount === null ? null : new Prisma.Decimal(l.maxAmount),
      })),
    });
  }
}

const key = (p: Permission) => permissionKey(p.feature, p.action);

function dedupe<T extends Permission>(permissions: T[]): T[] {
  return [...new Map(permissions.map((p) => [key(p), p])).values()];
}

function toDetail(role: RoleDetailRecord): RoleDetail {
  return {
    id: role.id,
    code: role.code,
    name: role.name as Record<string, string>,
    level: role.level,
    isSystem: role.isSystem,
    isActive: role.isActive,
    version: role.version,
    userCount: role._count.orgUsers + role._count.propertyUsers,
    permissions: role.permissions as RoleDetail['permissions'],
    approvalLimits: role.approvalLimits.map((l) => ({
      action: l.action as RoleDetail['approvalLimits'][number]['action'],
      maxAmount: l.maxAmount === null ? null : l.maxAmount.toFixed(2),
    })),
  };
}

function auditView(detail: RoleDetail): Prisma.InputJsonValue {
  return {
    code: detail.code,
    name: detail.name,
    level: detail.level,
    isActive: detail.isActive,
    permissions: detail.permissions.map(key),
    approvalLimits: detail.approvalLimits,
  };
}
