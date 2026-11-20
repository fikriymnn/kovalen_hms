import { randomBytes } from 'node:crypto';
import type { PropertyContext } from '../../core/auth/access.js';
import { checkPasswordPolicy, hashPassword } from '../../core/auth/password.js';
import { permissionKey } from '../../core/auth/permissions.js';
import { recordAudit, type AuditEntry } from '../../core/audit/audit.service.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UserDetailRecord, UsersRepository } from './users.repository.js';
import type { CreateUserBody, UpdateUserBody, UserDetail, UserSummary } from './users.schema.js';

type Tx = Prisma.TransactionClient;
type RoleRecord = { id: string; code: string; name: unknown; level: number };

export interface Actor {
  userId: string;
  deviceId: string | null;
  context: PropertyContext;
  ip?: string | undefined;
}

export class UsersService {
  constructor(
    private readonly db: Db,
    private readonly repo: UsersRepository,
  ) {}

  async list(actor: Actor): Promise<UserSummary[]> {
    const { organizationId, propertyId } = actor.context;
    const users = await this.repo.listForProperty(organizationId, propertyId);
    return users.map((u) => ({
      ...baseView(u),
      organizationRole: u.orgRoles[0] ? roleRef(u.orgRoles[0].role) : null,
      propertyRole: u.propertyRoles[0] ? roleRef(u.propertyRoles[0].role) : null,
    }));
  }

  async get(actor: Actor, id: string): Promise<UserDetail> {
    return detailView(await this.findOrFail(actor, id));
  }

  async create(actor: Actor, body: CreateUserBody): Promise<UserDetail & { temporaryPassword: string | null }> {
    if (await this.repo.findByUsername(body.username)) throw new AppError(409, 'USERNAME_TAKEN');

    const role = await this.assertAssignableRole(actor, body.access.scope, body.access.roleId);

    let temporaryPassword: string | null = null;
    if (body.password) {
      const violations = checkPasswordPolicy(body.password, { username: body.username });
      if (violations.length > 0) throw new AppError(400, 'PASSWORD_POLICY', undefined, { violations });
    } else {
      temporaryPassword = generateTemporaryPassword();
    }
    const passwordHash = await hashPassword(body.password ?? temporaryPassword!);

    const id = newId();
    await this.db.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id,
          organizationId: actor.context.organizationId,
          username: body.username,
          fullName: body.fullName,
          email: body.email ?? null,
          language: body.language,
          passwordHash,
          mustChangePassword: true,
          createdBy: actor.userId,
        },
      });
      await this.writeAccess(tx, actor, id, body.access.scope, role.id);
      await this.audit(tx, actor, 'user.create', id, {
        after: { username: body.username, fullName: body.fullName, access: { scope: body.access.scope, role: role.code } },
      });
    });

    return { ...(await this.get(actor, id)), temporaryPassword };
  }

  async update(actor: Actor, id: string, body: UpdateUserBody): Promise<UserDetail> {
    const target = await this.findOrFail(actor, id);
    this.assertManageable(actor, target);

    const deactivating = body.isActive === false && target.isActive;
    await this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id, version: body.version },
        data: {
          ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.language !== undefined ? { language: body.language } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      if (deactivating) await revokeSessions(tx, id);

      const { version: _, ...changes } = body;
      await this.audit(tx, actor, deactivating ? 'user.deactivate' : 'user.update', id, {
        before: { fullName: target.fullName, email: target.email, language: target.language, isActive: target.isActive },
        after: changes,
      });
    });
    return this.get(actor, id);
  }

  /** Set/cabut role user di hotel aktif. */
  async setPropertyRole(actor: Actor, id: string, roleId: string | null): Promise<UserDetail> {
    const target = await this.findOrFail(actor, id);
    this.assertManageable(actor, target);
    const role = roleId ? await this.assertAssignableRole(actor, 'property', roleId) : null;
    const before = target.propertyRoles.find((pr) => pr.propertyId === actor.context.propertyId)?.role.code ?? null;

    await this.db.$transaction(async (tx) => {
      await tx.userPropertyRole.deleteMany({ where: { userId: id, propertyId: actor.context.propertyId } });
      if (role) await this.writeAccess(tx, actor, id, 'property', role.id);
      await bumpVersion(tx, id, actor.userId);
      await this.audit(tx, actor, 'user.property_role', id, { before: { role: before }, after: { role: role?.code ?? null } });
    });
    return this.get(actor, id);
  }

  /** Set/cabut role tingkat organisasi. Hanya untuk aktor yang sendiri memegang role organisasi. */
  async setOrgRole(actor: Actor, id: string, roleId: string | null): Promise<UserDetail> {
    if (actor.context.roleSource !== 'organization') throw new AppError(403, 'ORG_ROLE_FORBIDDEN');
    const target = await this.findOrFail(actor, id);
    this.assertManageable(actor, target);
    const role = roleId ? await this.assertAssignableRole(actor, 'organization', roleId) : null;
    const before = target.orgRoles[0]?.role.code ?? null;

    await this.db.$transaction(async (tx) => {
      await tx.userOrgRole.deleteMany({ where: { userId: id, organizationId: actor.context.organizationId } });
      if (role) await this.writeAccess(tx, actor, id, 'organization', role.id);
      await bumpVersion(tx, id, actor.userId);
      await this.audit(tx, actor, 'user.org_role', id, { before: { role: before }, after: { role: role?.code ?? null } });
    });
    return this.get(actor, id);
  }

  /** Reset password oleh atasan: password sementara, wajib ganti, kunci dibuka, sesi dicabut. */
  async resetPassword(actor: Actor, id: string): Promise<{ temporaryPassword: string }> {
    const target = await this.findOrFail(actor, id);
    this.assertManageable(actor, target);

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await revokeSessions(tx, id);
      await this.audit(tx, actor, 'user.reset_password', id, {});
    });
    return { temporaryPassword };
  }

  /**
   * Aktor dengan role tingkat organisasi melihat semua user organisasi.
   * Aktor dengan role khusus hotel hanya melihat user yang punya role di hotel aktif (bukan user tingkat organisasi).
   */
  private async findOrFail(actor: Actor, id: string): Promise<UserDetailRecord> {
    const user = await this.repo.findDetail(actor.context.organizationId, id);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND');
    if (actor.context.roleSource === 'property') {
      const inThisProperty = user.propertyRoles.some((pr) => pr.propertyId === actor.context.propertyId);
      const visible = inThisProperty || user.id === actor.userId;
      if (!visible) throw new AppError(404, 'USER_NOT_FOUND');
    }
    return user;
  }

  /**
   * Aktor hanya boleh mengelola user yang semua rolenya berlevel lebih rendah (angka lebih besar)
   * dari level aktor, dan bukan dirinya sendiri.
   */
  private assertManageable(actor: Actor, target: UserDetailRecord): void {
    if (target.id === actor.userId) throw new AppError(403, 'USER_SELF_FORBIDDEN');
    const levels = [...target.orgRoles.map((r) => r.role.level), ...target.propertyRoles.map((r) => r.role.level)];
    if (levels.some((level) => level <= actor.context.role.level)) throw new AppError(403, 'USER_LEVEL_FORBIDDEN');
  }

  /** Role harus milik organisasi, aktif, level di bawah aktor, dan semua izinnya dimiliki aktor. */
  private async assertAssignableRole(actor: Actor, scope: 'property' | 'organization', roleId: string): Promise<RoleRecord> {
    if (scope === 'organization' && actor.context.roleSource !== 'organization') throw new AppError(403, 'ORG_ROLE_FORBIDDEN');

    const role = await this.repo.findRoleWithPermissions(actor.context.organizationId, roleId);
    if (!role) throw new AppError(404, 'ROLE_NOT_FOUND');
    if (!role.isActive) throw new AppError(409, 'ROLE_INACTIVE');
    if (role.level <= actor.context.role.level) {
      throw new AppError(403, 'ROLE_LEVEL_FORBIDDEN', undefined, undefined, { level: actor.context.role.level });
    }
    const notOwned = role.permissions.map((p) => permissionKey(p.feature, p.action)).filter((k) => !actor.context.permissions.has(k));
    if (notOwned.length > 0) throw new AppError(403, 'PERMISSION_ESCALATION', undefined, { notOwned });
    return role;
  }

  private async writeAccess(tx: Tx, actor: Actor, userId: string, scope: 'property' | 'organization', roleId: string): Promise<void> {
    if (scope === 'organization') {
      await tx.userOrgRole.create({ data: { userId, organizationId: actor.context.organizationId, roleId } });
    } else {
      await tx.userPropertyRole.create({ data: { userId, propertyId: actor.context.propertyId, roleId } });
    }
  }

  private audit(tx: Tx, actor: Actor, action: string, userId: string, data: Pick<AuditEntry, 'before' | 'after'>): Promise<void> {
    return recordAudit(tx, {
      category: 'DATA',
      action,
      propertyId: actor.context.propertyId,
      userId: actor.userId,
      deviceId: actor.deviceId,
      entity: 'user',
      entityId: userId,
      ...data,
      ...(actor.ip ? { ip: actor.ip } : {}),
    });
  }
}

/** 12 karakter acak; huruf besar/kecil + angka dijamin ada sehingga lolos kebijakan password. */
function generateTemporaryPassword(): string {
  const random = randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
  return `${random}A7`;
}

async function revokeSessions(tx: Tx, userId: string): Promise<void> {
  await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

async function bumpVersion(tx: Tx, userId: string, actorId: string): Promise<void> {
  await tx.user.update({ where: { id: userId }, data: { version: { increment: 1 }, updatedBy: actorId } });
}

const roleRef = (r: RoleRecord) => ({ id: r.id, code: r.code, name: r.name as Record<string, string>, level: r.level });

function baseView(u: {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  language: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  version: number;
}) {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    email: u.email,
    language: u.language,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    isLocked: u.lockedUntil !== null && u.lockedUntil > new Date(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    version: u.version,
  };
}

function detailView(u: UserDetailRecord): UserDetail {
  return {
    ...baseView(u),
    organizationRole: u.orgRoles[0] ? roleRef(u.orgRoles[0].role) : null,
    propertyRoles: u.propertyRoles.map((pr) => ({ property: pr.property, role: roleRef(pr.role) })),
  };
}
