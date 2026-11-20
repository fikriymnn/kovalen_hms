/**
 * Test integrasi manajemen user: aturan level, anti eskalasi, akses per hotel/organisasi, reset password.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';

describe.skipIf(!databaseUrl)('users (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = {
    org: newId(),
    p1: newId(),
    p2: newId(),
    roles: { owner: newId(), gm: newId(), fom: newId(), rcp: newId(), audit: newId() },
    users: {} as Record<string, string>,
  };
  const tokens: Record<string, string> = {};
  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  async function seedUser(username: string, access: { org?: string; p1?: string; p2?: string }) {
    const id = newId();
    ids.users[username] = id;
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    if (access.org) await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId: access.org } });
    if (access.p1) await prisma.userPropertyRole.create({ data: { userId: id, propertyId: ids.p1, roleId: access.p1 } });
    if (access.p2) await prisma.userPropertyRole.create({ data: { userId: id, propertyId: ids.p2, roleId: access.p2 } });
    const res = await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD });
    tokens[username] = res.body.accessToken;
  }

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    const sfx = ids.org.slice(-6);
    await prisma.organization.create({ data: { id: ids.org, code: `U${sfx}`, name: 'Org Users' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `U1${sfx}`, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `U2${sfx}`, name: 'Hotel 2' },
      ],
    });

    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    const userMgmt = [
      { feature: 'user', action: 'read' },
      { feature: 'user', action: 'create' },
      { feature: 'user', action: 'update' },
      { feature: 'room', action: 'read' },
      { feature: 'room', action: 'update' },
    ];
    const roles = [
      { id: ids.roles.owner, code: 'OWNER', level: 1, isSystem: true, perms: everything },
      { id: ids.roles.gm, code: 'GM', level: 2, isSystem: true, perms: everything.filter((p) => p.feature !== 'license') },
      { id: ids.roles.fom, code: 'FO_MANAGER', level: 10, isSystem: true, perms: userMgmt },
      { id: ids.roles.rcp, code: 'RECEPTIONIST', level: 20, isSystem: true, perms: [{ feature: 'room', action: 'read' }] },
      { id: ids.roles.audit, code: 'AUDITOR', level: 20, isSystem: false, perms: [{ feature: 'journal', action: 'read' }] },
    ];
    for (const r of roles) {
      await prisma.role.create({
        data: { id: r.id, organizationId: ids.org, code: r.code, name: { id: r.code, en: r.code }, level: r.level, isSystem: r.isSystem, permissions: { create: r.perms } },
      });
    }

    await seedUser('u_owner', { org: ids.roles.owner });
    await seedUser('u_gm', { org: ids.roles.gm });
    await seedUser('u_fom1', { p1: ids.roles.fom }); // FO Manager khusus hotel 1
    await seedUser('u_rcp1', { p1: ids.roles.rcp });
    await seedUser('u_rcp2', { p2: ids.roles.rcp }); // resepsionis hotel 2
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('daftar user hotel 1: user organisasi + user khusus hotel 1', async () => {
    const res = await request(app).get('/api/v1/users').set(as('u_owner'));
    expect(res.status).toBe(200);
    const names = res.body.map((u: { username: string }) => u.username);
    expect(names).toEqual(expect.arrayContaining(['u_owner', 'u_gm', 'u_fom1', 'u_rcp1']));
    expect(names).not.toContain('u_rcp2');
    const rcp = res.body.find((u: { username: string }) => u.username === 'u_rcp1');
    expect(rcp.propertyRole.code).toBe('RECEPTIONIST');
    expect(rcp).not.toHaveProperty('passwordHash');
  });

  it('FO Manager hotel 1 membuat resepsionis; password sementara dikembalikan sekali dan bisa dipakai login', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(as('u_fom1'))
      .send({ username: 'Sari.FO', fullName: 'Sari', access: { scope: 'property', roleId: ids.roles.rcp } });

    expect(res.status).toBe(201);
    expect(res.body.username).toBe('sari.fo');
    expect(res.body.mustChangePassword).toBe(true);
    expect(res.body.propertyRoles).toEqual([expect.objectContaining({ role: expect.objectContaining({ code: 'RECEPTIONIST' }) })]);
    expect(res.body.temporaryPassword).toMatch(/^.{12,}$/);

    const login = await request(app).post('/api/v1/auth/login').send({ username: 'sari.fo', password: res.body.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);

    expect(await prisma.auditLog.findFirst({ where: { action: 'user.create', entityId: res.body.id } })).not.toBeNull();
  });

  it('username duplikat → 409; password lemah → PASSWORD_POLICY', async () => {
    const dup = await request(app).post('/api/v1/users').set(as('u_owner')).send({ username: 'u_rcp1', fullName: 'x', access: { scope: 'property', roleId: ids.roles.rcp } });
    expect(dup.body.error.code).toBe('USERNAME_TAKEN');

    const weak = await request(app)
      .post('/api/v1/users')
      .set(as('u_owner'))
      .send({ username: 'lemah', fullName: 'x', password: 'lemah', access: { scope: 'property', roleId: ids.roles.rcp } });
    expect(weak.body.error.code).toBe('PASSWORD_POLICY');
  });

  it('FO Manager tidak bisa memberi role setingkat (FO Manager) atau role dengan izin yang tidak dia punya', async () => {
    const same = await request(app).post('/api/v1/users').set(as('u_fom1')).send({ username: 'wakil.fom', fullName: 'x', access: { scope: 'property', roleId: ids.roles.fom } });
    expect(same.body.error.code).toBe('ROLE_LEVEL_FORBIDDEN');

    const escalate = await request(app).post('/api/v1/users').set(as('u_fom1')).send({ username: 'auditor1', fullName: 'x', access: { scope: 'property', roleId: ids.roles.audit } });
    expect(escalate.status).toBe(403);
    expect(escalate.body.error).toMatchObject({ code: 'PERMISSION_ESCALATION', details: { notOwned: ['journal:read'] } });
  });

  it('role tingkat organisasi hanya bisa diberikan oleh pemegang role organisasi', async () => {
    const byFom = await request(app).post('/api/v1/users').set(as('u_fom1')).send({ username: 'resepsionis.grup', fullName: 'x', access: { scope: 'organization', roleId: ids.roles.rcp } });
    expect(byFom.body.error.code).toBe('ORG_ROLE_FORBIDDEN');

    const byGm = await request(app).post('/api/v1/users').set(as('u_gm')).send({ username: 'resepsionis.grup', fullName: 'x', access: { scope: 'organization', roleId: ids.roles.rcp } });
    expect(byGm.status).toBe(201);
    expect(byGm.body.organizationRole.code).toBe('RECEPTIONIST');
  });

  it('manajer khusus hotel 1 tidak bisa melihat user hotel 2 atau user organisasi', async () => {
    expect((await request(app).get(`/api/v1/users/${ids.users.u_rcp2}`).set(as('u_fom1'))).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${ids.users.u_gm}`).set(as('u_fom1'))).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${ids.users.u_rcp1}`).set(as('u_fom1'))).status).toBe(200);
  });

  it('tidak bisa mengelola atasan, sejawat, atau diri sendiri', async () => {
    const gm = await request(app).get(`/api/v1/users/${ids.users.u_gm}`).set(as('u_owner'));
    const boss = await request(app).patch(`/api/v1/users/${ids.users.u_owner}`).set(as('u_gm')).send({ version: 1, fullName: 'Kudeta' });
    expect(boss.body.error.code).toBe('USER_LEVEL_FORBIDDEN');

    const self = await request(app).patch(`/api/v1/users/${ids.users.u_gm}`).set(as('u_gm')).send({ version: gm.body.version, isActive: false });
    expect(self.body.error.code).toBe('USER_SELF_FORBIDDEN');
  });

  it('menonaktifkan user mencabut semua sesinya; user tidak bisa login lagi', async () => {
    const before = await request(app).post('/api/v1/auth/login').send({ username: 'u_rcp1', password: PASSWORD });
    const target = await request(app).get(`/api/v1/users/${ids.users.u_rcp1}`).set(as('u_fom1'));

    const res = await request(app).patch(`/api/v1/users/${ids.users.u_rcp1}`).set(as('u_fom1')).send({ version: target.body.version, isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.isActive).toBe(false);

    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: before.body.refreshToken })).status).toBe(401);
    // access token lama (belum kedaluwarsa) juga langsung ditolak
    const oldToken = await request(app).get('/api/v1/users').set({ Authorization: `Bearer ${before.body.accessToken}`, 'X-Property-Id': ids.p1 });
    expect(oldToken.status).toBe(403);
    expect((await request(app).post('/api/v1/auth/login').send({ username: 'u_rcp1', password: PASSWORD })).body.error.code).toBe('ACCOUNT_INACTIVE');

    const stale = await request(app).patch(`/api/v1/users/${ids.users.u_rcp1}`).set(as('u_fom1')).send({ version: target.body.version, fullName: 'x' });
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('memberi dan mencabut role di hotel 2 lewat property-role', async () => {
    const created = await request(app).post('/api/v1/users').set(as('u_owner')).send({ username: 'pindah', fullName: 'x', access: { scope: 'property', roleId: ids.roles.rcp } });
    const id = created.body.id as string;

    const add = await request(app).put(`/api/v1/users/${id}/property-role`).set(as('u_owner', ids.p2)).send({ roleId: ids.roles.audit });
    expect(add.status).toBe(200);
    expect(add.body.propertyRoles.map((r: { role: { code: string } }) => r.role.code).sort()).toEqual(['AUDITOR', 'RECEPTIONIST']);

    const remove = await request(app).put(`/api/v1/users/${id}/property-role`).set(as('u_owner')).send({ roleId: null });
    expect(remove.body.propertyRoles.map((r: { role: { code: string } }) => r.role.code)).toEqual(['AUDITOR']);

    const login = await request(app).post('/api/v1/auth/login').send({ username: 'pindah', password: created.body.temporaryPassword });
    expect(login.body.user.properties.map((p: { id: string }) => p.id)).toEqual([ids.p2]);
  });

  it('reset password oleh atasan: password sementara baru, kunci dibuka, wajib ganti', async () => {
    await prisma.user.update({ where: { id: ids.users.u_rcp2 }, data: { lockedUntil: new Date(Date.now() + 600_000) } });

    const res = await request(app).post(`/api/v1/users/${ids.users.u_rcp2}/reset-password`).set(as('u_owner', ids.p2));
    expect(res.status).toBe(200);

    const login = await request(app).post('/api/v1/auth/login').send({ username: 'u_rcp2', password: res.body.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    expect((await request(app).post('/api/v1/auth/login').send({ username: 'u_rcp2', password: PASSWORD })).status).toBe(401);
  });

  it('resepsionis tanpa izin user:read → 403', async () => {
    const res = await request(app).get('/api/v1/users').set(as('u_rcp2', ids.p2));
    expect(res.status).toBe(403);
  });
});
