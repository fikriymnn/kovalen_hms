/**
 * Test integrasi konteks properti, requirePermission dan modul roles.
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

describe.skipIf(!databaseUrl)('roles dan izin (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), otherOrg: newId(), p1: newId(), p2: newId(), pOther: newId(), owner: newId(), gm: newId(), fo: newId() };
  const tokens: Record<string, string> = {};

  async function createUser(username: string) {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    return id;
  }

  async function loginAs(username: string): Promise<string> {
    const res = await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.accessToken as string;
  }

  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    const suffix = ids.org.slice(-6);

    await prisma.organization.createMany({
      data: [
        { id: ids.org, code: `R${suffix}`, name: 'Org Roles' },
        { id: ids.otherOrg, code: `X${suffix}`, name: 'Org Lain' },
      ],
    });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `R1${suffix}`, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `R2${suffix}`, name: 'Hotel 2' },
        { id: ids.pOther, organizationId: ids.otherOrg, code: `RX${suffix}`, name: 'Hotel organisasi lain' },
      ],
    });

    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Pemilik', en: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.gm,
        organizationId: ids.org,
        code: 'GM',
        name: { id: 'GM', en: 'GM' },
        level: 2,
        isSystem: true,
        permissions: { create: everything.filter((p) => p.feature !== 'license') },
      },
    });
    await prisma.role.create({
      data: {
        id: ids.fo,
        organizationId: ids.org,
        code: 'FO_MANAGER',
        name: { id: 'FO Manager', en: 'FO Manager' },
        level: 10,
        isSystem: true,
        permissions: { create: [{ feature: 'room', action: 'read' }, { feature: 'room', action: 'update' }] },
      },
    });

    const ownerId = await createUser('r_owner');
    await prisma.userOrgRole.create({ data: { userId: ownerId, organizationId: ids.org, roleId: ids.owner } });
    const gmId = await createUser('r_gm');
    await prisma.userOrgRole.create({ data: { userId: gmId, organizationId: ids.org, roleId: ids.gm } });
    const foId = await createUser('r_fo');
    await prisma.userPropertyRole.create({ data: { userId: foId, propertyId: ids.p1, roleId: ids.fo } });

    tokens.owner = await loginAs('r_owner');
    tokens.gm = await loginAs('r_gm');
    tokens.fo = await loginAs('r_fo');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('konteks properti', () => {
    it('tanpa X-Property-Id → 400 PROPERTY_REQUIRED', async () => {
      const res = await request(app).get('/api/v1/roles').set('Authorization', `Bearer ${tokens.owner}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PROPERTY_REQUIRED');
    });

    it('X-Property-Id bukan UUID → 400', async () => {
      const res = await request(app).get('/api/v1/roles').set({ Authorization: `Bearer ${tokens.owner}`, 'X-Property-Id': 'HDK01' });
      expect(res.status).toBe(400);
    });

    it('hotel milik organisasi lain → 403 PROPERTY_ACCESS_DENIED', async () => {
      const res = await request(app).get('/api/v1/roles').set(as('owner', ids.pOther));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PROPERTY_ACCESS_DENIED');
    });

    it('user FO hanya punya akses ke hotel 1, bukan hotel 2', async () => {
      const res = await request(app).get('/api/v1/roles').set(as('fo', ids.p2));
      expect(res.body.error.code).toBe('PROPERTY_ACCESS_DENIED');
    });

    it('tanpa izin role:read → 403 FORBIDDEN dengan izin yang dibutuhkan', async () => {
      const res = await request(app).get('/api/v1/roles').set(as('fo'));
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', details: { required: 'role:read' } });
    });

    it('/auth/me berisi izin per hotel', async () => {
      const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokens.fo}`);
      expect(res.body.properties).toHaveLength(1);
      expect(res.body.properties[0].permissions).toEqual(['room:read', 'room:update']);
    });
  });

  describe('CRUD role', () => {
    it('owner melihat daftar role dan katalog izin', async () => {
      const list = await request(app).get('/api/v1/roles').set(as('owner'));
      expect(list.status).toBe(200);
      expect(list.body.map((r: { code: string }) => r.code)).toEqual(['OWNER', 'GM', 'FO_MANAGER']);
      expect(list.body[2]).toMatchObject({ permissionCount: 2, userCount: 1 });

      const catalog = await request(app).get('/api/v1/roles/catalog').set(as('owner'));
      expect(catalog.body.features.map((f: { key: string }) => f.key)).toContain('room');
      expect(catalog.body.approvalActions.map((a: { key: string }) => a.key)).toContain('folio.void');
    });

    it('membuat role dengan izin dan batas approval; audit tercatat', async () => {
      const res = await request(app)
        .post('/api/v1/roles')
        .set(as('gm'))
        .send({
          code: 'fo_supervisor',
          name: { id: 'Supervisor FO', en: 'FO Supervisor' },
          level: 15,
          permissions: [
            { feature: 'room', action: 'read' },
            { feature: 'room', action: 'read' },
            { feature: 'room', action: 'update' },
          ],
          approvalLimits: [{ action: 'folio.void', maxAmount: '500000' }],
        });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ code: 'FO_SUPERVISOR', level: 15, isSystem: false, version: 1 });
      expect(res.body.permissions).toHaveLength(2); // duplikat dibuang
      expect(res.body.approvalLimits).toEqual([{ action: 'folio.void', maxAmount: '500000.00' }]);

      const audit = await prisma.auditLog.findFirst({ where: { action: 'role.create', entityId: res.body.id } });
      expect(audit).not.toBeNull();
    });

    it('kode role duplikat → 409', async () => {
      const res = await request(app)
        .post('/api/v1/roles')
        .set(as('owner'))
        .send({ code: 'FO_MANAGER', name: { id: 'x', en: 'x' }, level: 20 });
      expect(res.body.error.code).toBe('ROLE_CODE_TAKEN');
    });

    it('tidak bisa membuat role dengan level sama/lebih tinggi dari diri sendiri', async () => {
      const res = await request(app).post('/api/v1/roles').set(as('gm')).send({ code: 'WAKIL_GM', name: { id: 'x', en: 'x' }, level: 2 });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ROLE_LEVEL_FORBIDDEN');
      expect(res.body.error.message).toContain('(2)');
    });

    it('tidak bisa memberi izin yang tidak dimiliki (anti eskalasi)', async () => {
      const res = await request(app)
        .post('/api/v1/roles')
        .set(as('gm'))
        .send({ code: 'IT_ADMIN', name: { id: 'x', en: 'x' }, level: 20, permissions: [{ feature: 'license', action: 'update' }] });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'PERMISSION_ESCALATION', details: { notOwned: ['license:update'] } });
    });

    it('izin atau aksi approval yang tidak dikenal ditolak validasi', async () => {
      const res = await request(app)
        .post('/api/v1/roles')
        .set(as('owner'))
        .send({ code: 'ANEH', name: { id: 'x', en: 'x' }, level: 20, permissions: [{ feature: 'nuklir', action: 'read' }] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    it('ubah role dengan optimistic lock; versi lama → 409', async () => {
      const created = await request(app).post('/api/v1/roles').set(as('owner')).send({ code: 'KASIR_MALAM', name: { id: 'Kasir Malam', en: 'Night Cashier' }, level: 25 });
      const id = created.body.id as string;

      const ok = await request(app)
        .patch(`/api/v1/roles/${id}`)
        .set(as('owner'))
        .send({ version: 1, isActive: false, permissions: [{ feature: 'room', action: 'read' }] });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ version: 2, isActive: false, permissions: [{ feature: 'room', action: 'read' }] });

      const stale = await request(app).patch(`/api/v1/roles/${id}`).set(as('owner')).send({ version: 1, level: 30 });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('role Owner tidak bisa diubah, bahkan oleh owner', async () => {
      const res = await request(app).patch(`/api/v1/roles/${ids.owner}`).set(as('owner')).send({ version: 1, name: { id: 'Bos', en: 'Boss' } });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ROLE_PROTECTED');
    });

    it('GM tidak bisa mengubah role setingkat (GM) atau di atasnya', async () => {
      const res = await request(app).patch(`/api/v1/roles/${ids.gm}`).set(as('gm')).send({ version: 1, level: 3 });
      expect(res.body.error.code).toBe('ROLE_LEVEL_FORBIDDEN');
    });

    it('hapus: role dipakai → 409, role bawaan → 409, role kosong buatan sendiri → 204', async () => {
      const inUse = await request(app).delete(`/api/v1/roles/${ids.fo}`).set(as('owner'));
      expect(inUse.status).toBe(409);
      expect(['ROLE_IN_USE', 'ROLE_SYSTEM_UNDELETABLE']).toContain(inUse.body.error.code);

      const created = await request(app).post('/api/v1/roles').set(as('owner')).send({ code: 'SEMENTARA', name: { id: 'x', en: 'x' }, level: 40 });
      const del = await request(app).delete(`/api/v1/roles/${created.body.id}`).set(as('owner'));
      expect(del.status).toBe(204);
      expect(await prisma.role.findUnique({ where: { id: created.body.id } })).toBeNull();
      expect(await prisma.auditLog.findFirst({ where: { action: 'role.delete', entityId: created.body.id } })).not.toBeNull();
    });

    it('role buatan sendiri yang dipakai user → ROLE_IN_USE dengan jumlah user', async () => {
      const created = await request(app).post('/api/v1/roles').set(as('owner')).send({ code: 'DIPAKAI', name: { id: 'x', en: 'x' }, level: 40 });
      const userId = await createUser('r_pemakai');
      await prisma.userPropertyRole.create({ data: { userId, propertyId: ids.p2, roleId: created.body.id } });

      const res = await request(app).delete(`/api/v1/roles/${created.body.id}`).set(as('owner'));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ROLE_IN_USE');
      expect(res.body.error.message).toContain('1 user');
    });

    it('perubahan izin langsung berlaku tanpa login ulang', async () => {
      // FO belum punya role:read
      expect((await request(app).get('/api/v1/roles').set(as('fo'))).status).toBe(403);

      const fo = await request(app).get(`/api/v1/roles/${ids.fo}`).set(as('owner'));
      await request(app)
        .patch(`/api/v1/roles/${ids.fo}`)
        .set(as('owner'))
        .send({ version: fo.body.version, permissions: [...fo.body.permissions, { feature: 'role', action: 'read' }] });

      expect((await request(app).get('/api/v1/roles').set(as('fo'))).status).toBe(200);
    });
  });
});
