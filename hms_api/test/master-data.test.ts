/**
 * Test integrasi master data hotel: CRUD factory, isolasi per hotel, optimistic lock,
 * duplikat, nonaktifkan yang masih dipakai, izin, bulk kamar, profil properti.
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

describe.skipIf(!databaseUrl)('master data (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), rcp: newId() };
  const tokens: Record<string, string> = {};
  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  async function seedUser(username: string, roleId: string, scope: 'org' | 'p1') {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    if (scope === 'org') await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    else await prisma.userPropertyRole.create({ data: { userId: id, propertyId: ids.p1, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
  }

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    const sfx = ids.org.slice(-6);
    await prisma.organization.create({ data: { id: ids.org, code: `M${sfx}`, name: 'Org Master' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `M1${sfx}`, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `M2${sfx}`, name: 'Hotel 2' },
      ],
    });
    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.rcp,
        organizationId: ids.org,
        code: 'RECEPTIONIST',
        name: { id: 'Resepsionis' },
        level: 20,
        permissions: { create: [{ feature: 'room', action: 'read' }] },
      },
    });
    await seedUser('m_owner', ids.owner, 'org');
    await seedUser('m_rcp', ids.rcp, 'p1');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const ref: Record<string, string> = {};

  it('membuat gedung, lantai, tipe kamar dan kamar', async () => {
    const b = await request(app).post('/api/v1/buildings').set(as('m_owner')).send({ code: 'a', name: 'Gedung A' });
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ code: 'A', propertyId: ids.p1, version: 1, isActive: true });
    ref.building = b.body.id;

    const f = await request(app).post('/api/v1/floors').set(as('m_owner')).send({ buildingId: ref.building, code: '1', name: 'Lantai 1' });
    expect(f.status).toBe(201);
    ref.floor = f.body.id;

    const t = await request(app)
      .post('/api/v1/room-types')
      .set(as('m_owner'))
      .send({ code: 'dlx', name: { id: 'Deluxe', en: 'Deluxe' }, maxAdults: 2 });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ code: 'DLX', baseOccupancy: 2, maxChildren: 0 });
    ref.roomType = t.body.id;

    const r = await request(app).post('/api/v1/rooms').set(as('m_owner')).send({ roomTypeId: ref.roomType, floorId: ref.floor, number: '101' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: '101', hkStatus: 'VACANT_DIRTY', roomType: { code: 'DLX' }, floor: { code: '1' } });
    ref.room = r.body.id;

    const audit = await prisma.auditLog.findMany({ where: { entityId: ref.room } });
    expect(audit.map((a) => a.action)).toEqual(['room.create']);
  });

  it('baseOccupancy tidak boleh melebihi maxAdults', async () => {
    const res = await request(app).post('/api/v1/room-types').set(as('m_owner')).send({ code: 'STD', name: { id: 'Std' }, maxAdults: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('kode duplikat ditolak 409 DUPLICATE_VALUE', async () => {
    const res = await request(app).post('/api/v1/buildings').set(as('m_owner')).send({ code: 'A', name: 'Lagi' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_VALUE');
  });

  it('data hotel lain tidak terlihat dan tidak bisa dirujuk', async () => {
    const other = await request(app).get(`/api/v1/buildings/${ref.building}`).set(as('m_owner', ids.p2));
    expect(other.status).toBe(404);

    const list = await request(app).get('/api/v1/rooms').set(as('m_owner', ids.p2));
    expect(list.body).toEqual([]);

    const cross = await request(app).post('/api/v1/rooms').set(as('m_owner', ids.p2)).send({ roomTypeId: ref.roomType, number: '101' });
    expect(cross.status).toBe(400);
    expect(cross.body.error).toMatchObject({ code: 'INVALID_REFERENCE', details: { field: 'roomTypeId' } });
  });

  it('update memakai version; version lama ditolak 409', async () => {
    const ok = await request(app).patch(`/api/v1/rooms/${ref.room}`).set(as('m_owner')).send({ version: 1, notes: 'Dekat lift' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ version: 2, notes: 'Dekat lift' });

    const stale = await request(app).patch(`/api/v1/rooms/${ref.room}`).set(as('m_owner')).send({ version: 1, notes: 'x' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const empty = await request(app).patch(`/api/v1/rooms/${ref.room}`).set(as('m_owner')).send({ version: 2 });
    expect(empty.status).toBe(400);

    const audit = await prisma.auditLog.findFirst({ where: { entityId: ref.room, action: 'room.update' } });
    expect(audit?.before).toEqual({ notes: null });
    expect(audit?.after).toEqual({ notes: 'Dekat lift' });
  });

  it('tidak bisa menonaktifkan tipe kamar yang masih dipakai kamar aktif', async () => {
    const res = await request(app).patch(`/api/v1/room-types/${ref.roomType}`).set(as('m_owner')).send({ version: 1, isActive: false });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'IN_USE', details: { usedBy: 'room', count: 1 } });
  });

  it('kamar nonaktif tersembunyi kecuali includeInactive=true', async () => {
    const off = await request(app).patch(`/api/v1/rooms/${ref.room}`).set(as('m_owner')).send({ version: 2, isActive: false });
    expect(off.status).toBe(200);
    expect((await request(app).get('/api/v1/rooms').set(as('m_owner'))).body).toHaveLength(0);
    expect((await request(app).get('/api/v1/rooms?includeInactive=true').set(as('m_owner'))).body).toHaveLength(1);

    const back = await request(app).patch(`/api/v1/rooms/${ref.room}`).set(as('m_owner')).send({ version: 3, isActive: true });
    expect(back.status).toBe(200);
  });

  it('bulk kamar: semua atau tidak sama sekali', async () => {
    const ok = await request(app)
      .post('/api/v1/rooms/bulk')
      .set(as('m_owner'))
      .send({ roomTypeId: ref.roomType, floorId: ref.floor, from: 102, to: 110 });
    expect(ok.status).toBe(201);
    expect(ok.body.map((r: { number: string }) => r.number)).toEqual(['102', '103', '104', '105', '106', '107', '108', '109', '110']);

    const clash = await request(app).post('/api/v1/rooms/bulk').set(as('m_owner')).send({ roomTypeId: ref.roomType, from: 110, to: 115 });
    expect(clash.status).toBe(409);
    expect(clash.body.error.details).toEqual({ numbers: ['110'] });
    expect(await prisma.room.count({ where: { propertyId: ids.p1, number: '111' } })).toBe(0);

    const tooMany = await request(app).post('/api/v1/rooms/bulk').set(as('m_owner')).send({ roomTypeId: ref.roomType, from: 1, to: 500 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.code).toBe('BULK_LIMIT');

    const prefixed = await request(app)
      .post('/api/v1/rooms/bulk')
      .set(as('m_owner'))
      .send({ roomTypeId: ref.roomType, from: 1, to: 2, prefix: 'v', padding: 2 });
    expect(prefixed.body.map((r: { number: string }) => r.number)).toEqual(['V01', 'V02']);
  });

  it('filter kamar per lantai', async () => {
    const res = await request(app).get(`/api/v1/rooms?floorId=${ref.floor}`).set(as('m_owner'));
    expect(res.body).toHaveLength(10);
  });

  it('izin: resepsionis hanya boleh membaca kamar', async () => {
    expect((await request(app).get('/api/v1/rooms').set(as('m_rcp'))).status).toBe(200);
    expect((await request(app).post('/api/v1/rooms').set(as('m_rcp')).send({ roomTypeId: ref.roomType, number: '999' })).status).toBe(403);
    expect((await request(app).get('/api/v1/buildings').set(as('m_rcp'))).status).toBe(403);
    expect((await request(app).get('/api/v1/rooms').set(as('m_rcp', ids.p2))).status).toBe(403);
  });

  it('departemen dan cost center', async () => {
    const d = await request(app).post('/api/v1/departments').set(as('m_owner')).send({ code: 'SPA', name: { id: 'Spa' }, category: 'OPERATED' });
    expect(d.status).toBe(201);
    const c = await request(app).post('/api/v1/cost-centers').set(as('m_owner')).send({ departmentId: d.body.id, code: 'SPA-1', name: 'Spa Lt 3' });
    expect(c.status).toBe(201);

    const filtered = await request(app).get('/api/v1/departments?category=UNDISTRIBUTED').set(as('m_owner'));
    expect(filtered.body).toEqual([]);

    const inUse = await request(app).patch(`/api/v1/departments/${d.body.id}`).set(as('m_owner')).send({ version: 1, isActive: false });
    expect(inUse.status).toBe(409);
  });

  it('profil properti: baca dan ubah', async () => {
    const get = await request(app).get('/api/v1/property').set(as('m_owner'));
    expect(get.status).toBe(200);
    expect(get.body).toMatchObject({ id: ids.p1, timezone: 'Asia/Jakarta', version: 1 });

    const badTz = await request(app).patch('/api/v1/property').set(as('m_owner')).send({ version: 1, timezone: 'Mars/Olympus' });
    expect(badTz.status).toBe(400);

    const ok = await request(app).patch('/api/v1/property').set(as('m_owner')).send({ version: 1, city: 'Bandung', checkInTime: '15:00' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ city: 'Bandung', checkInTime: '15:00', version: 2 });

    const stale = await request(app).patch('/api/v1/property').set(as('m_owner')).send({ version: 1, city: 'Cimahi' });
    expect(stale.status).toBe(409);

    expect((await request(app).patch('/api/v1/property').set(as('m_rcp')).send({ version: 2, city: 'X' })).status).toBe(403);
  });
});
