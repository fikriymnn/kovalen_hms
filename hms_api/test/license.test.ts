/**
 * Test integrasi lisensi dengan penegakan aktif: mode read-only, cakupan hotel,
 * batas kamar, masa tenggang, perpetual, jam dimundurkan, pemasangan lisensi.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import {
  DEV_LICENSE_PRIVATE_KEY,
  DEV_LICENSE_PUBLIC_KEY,
  privateKeyFrom,
  signLicense,
  type LicensePayload,
} from '../src/core/license/license-format.js';
import { addDays, todayIn } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';
const key = privateKeyFrom(DEV_LICENSE_PUBLIC_KEY, DEV_LICENSE_PRIVATE_KEY);

describe.skipIf(!databaseUrl)('lisensi (integrasi, penegakan aktif)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  let clockOffsetMs = 0;
  const realStart = Date.now();
  let tick = 0;
  /** Jam aplikasi: waktu nyata + offset; tiap skenario maju 31 detik agar cache lisensi dibaca ulang */
  const clock = () => new Date(Date.now() + clockOffsetMs);
  const nextScenario = () => {
    clockOffsetMs += 31_000;
  };

  const sfx = newId().slice(-6).toUpperCase();
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), rcp: newId(), roomType: newId() };
  const orgCode = `L${sfx}`;
  const p1Code = `L1${sfx}`;
  const p2Code = `L2${sfx}`;
  const today = todayIn('Asia/Jakarta');
  const tokens: Record<string, string> = {};
  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  const lic = (over: Partial<LicensePayload> = {}) =>
    signLicense(
      {
        v: 1,
        id: `T-${++tick}`,
        customer: 'Hotel Uji',
        organizationCode: orgCode,
        properties: [{ code: p1Code, maxRooms: 3 }],
        model: 'SUBSCRIPTION',
        modules: ['FRONT_OFFICE'],
        issuedAt: new Date(realStart + tick * 1000).toISOString(),
        validFrom: addDays(today, -30),
        expiresAt: addDays(today, 200),
        graceDays: 14,
        ...over,
      },
      key,
    );
  const install = (raw: string, who = 'l_owner') => request(app).post('/api/v1/license').set(as(who)).send({ license: raw });
  const status = async () => (await request(app).get('/api/v1/license/status')).body;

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
    await prisma.licenseState.deleteMany();
    app = buildTestApp({ prisma, env: { LICENSE_ENFORCED: true }, clock });
    await prisma.organization.create({ data: { id: ids.org, code: orgCode, name: 'Org Lisensi' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: p1Code, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: p2Code, name: 'Hotel 2' },
      ],
    });
    await prisma.roomType.create({ data: { id: ids.roomType, propertyId: ids.p1, code: 'STD', name: { id: 'Std' }, maxAdults: 2 } });
    await prisma.room.createMany({
      data: ['101', '102'].map((number) => ({ id: newId(), propertyId: ids.p1, roomTypeId: ids.roomType, number })),
    });
    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.rcp,
        organizationId: ids.org,
        code: 'RCP',
        name: { id: 'Resepsionis' },
        level: 20,
        permissions: { create: [{ feature: 'room', action: 'read' }] },
      },
    });
    await seedUser('l_owner', ids.owner, 'org');
    await seedUser('l_rcp', ids.rcp, 'p1');
  });

  afterAll(async () => {
    await prisma?.licenseState.deleteMany();
    await prisma?.$disconnect();
  });

  it('tanpa lisensi: baca boleh, tulis ditolak, login tetap bisa', async () => {
    expect(await status()).toMatchObject({ status: 'NONE', mode: 'READ_ONLY' });
    const read = await request(app).get('/api/v1/rooms').set(as('l_owner'));
    expect(read.status).toBe(200);
    expect(read.headers['x-license-mode']).toBe('READ_ONLY');
    const write = await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'A', name: 'Gedung A' });
    expect([write.status, write.body.error.code, write.body.error.details.status]).toEqual([403, 'LICENSE_READ_ONLY', 'NONE']);
    expect((await request(app).post('/api/v1/auth/login').send({ username: 'l_owner', password: PASSWORD })).status).toBe(200);
  });

  it('pemasangan lisensi divalidasi', async () => {
    expect((await install('KHMS1.isi-palsu-yang-panjang.tanda-tangan-palsu')).body.error.code).toBe('LICENSE_INVALID');
    expect((await install(lic({ organizationCode: 'ORANG-LAIN' }))).body.error.code).toBe('LICENSE_ORGANIZATION_MISMATCH');
    expect((await install(lic(), 'l_rcp')).status).toBe(403);
  });

  it('lisensi sah: hotel tercakup bisa transaksi, hotel lain read-only', async () => {
    const res = await install(lic());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'VALID', mode: 'FULL', organizationCode: orgCode, properties: [{ code: p1Code, maxRooms: 3, activeRooms: 2 }] });
    expect(res.body.warnings).toContain(`Hotel ${p2Code} tidak tercakup lisensi (read-only)`);
    expect(await prisma.auditLog.count({ where: { action: 'license.install', entityId: res.body.licenseId } })).toBe(1);

    const ok = await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'A', name: 'Gedung A' });
    expect([ok.status, ok.headers['x-license-status']]).toEqual([201, 'VALID']);
    const p2 = await request(app).post('/api/v1/buildings').set(as('l_owner', ids.p2)).send({ code: 'A', name: 'Gedung A' });
    expect(p2.body.error).toMatchObject({ code: 'LICENSE_READ_ONLY', details: { reason: 'LICENSE_PROPERTY_NOT_COVERED' } });
  });

  it('batas kamar sesuai lisensi', async () => {
    const add = (number: string) => request(app).post('/api/v1/rooms').set(as('l_owner')).send({ roomTypeId: ids.roomType, number });
    expect((await add('103')).status).toBe(201);
    const over = await add('104');
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([403, 'LICENSE_ROOM_LIMIT', { max: 3, active: 3, adding: 1 }]);
    const bulk = await request(app).post('/api/v1/rooms/bulk').set(as('l_owner')).send({ roomTypeId: ids.roomType, from: 201, to: 202 });
    expect(bulk.body.error.code).toBe('LICENSE_ROOM_LIMIT');

    const room = await prisma.room.findFirstOrThrow({ where: { propertyId: ids.p1, number: '103' } });
    expect((await request(app).patch(`/api/v1/rooms/${room.id}`).set(as('l_owner')).send({ version: room.version, isActive: false })).status).toBe(200);
    expect((await add('104')).status).toBe(201);
    const reactivate = await request(app).patch(`/api/v1/rooms/${room.id}`).set(as('l_owner')).send({ version: room.version + 1, isActive: true });
    expect(reactivate.body.error.code).toBe('LICENSE_ROOM_LIMIT');
  });

  it('lisensi lebih lama tidak bisa menggantikan yang terpasang', async () => {
    const older = signLicense(
      {
        v: 1,
        id: 'T-OLD',
        customer: 'x',
        organizationCode: orgCode,
        properties: [{ code: p1Code, maxRooms: 100 }],
        model: 'SUBSCRIPTION',
        modules: [],
        issuedAt: new Date(realStart - 86_400_000).toISOString(),
        validFrom: today,
        expiresAt: addDays(today, 3000),
        graceDays: 14,
      },
      key,
    );
    expect((await install(older)).body.error.code).toBe('LICENSE_OLDER');
  });

  it('akan berakhir → peringatan; lewat masih masa tenggang → tetap jalan', async () => {
    const soon = await install(lic({ expiresAt: addDays(today, 10) }));
    expect(soon.body).toMatchObject({ status: 'EXPIRING', mode: 'FULL', daysLeft: 10 });
    expect(soon.body.warnings).toContain('Lisensi berakhir dalam 10 hari');

    const grace = await install(lic({ expiresAt: addDays(today, -5) }));
    expect(grace.body).toMatchObject({ status: 'GRACE', mode: 'FULL', graceUntil: addDays(today, 9) });
    expect((await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'B', name: 'Gedung B' })).status).toBe(201);
  });

  it('subscription lewat masa tenggang → read-only; perpanjang lisensi tetap bisa', async () => {
    const expired = await install(lic({ expiresAt: addDays(today, -20) }));
    expect(expired.body).toMatchObject({ status: 'EXPIRED', mode: 'READ_ONLY' });
    const write = await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'C', name: 'Gedung C' });
    expect(write.body.error).toMatchObject({ code: 'LICENSE_READ_ONLY', details: { status: 'EXPIRED' } });
    expect((await request(app).get('/api/v1/reports/trial-balance').set(as('l_owner'))).status).toBe(200);

    const renewed = await install(lic());
    expect(renewed.body).toMatchObject({ status: 'VALID', mode: 'FULL' });
  });

  it('perpetual: maintenance habis tetap jalan penuh', async () => {
    const res = await install(lic({ model: 'PERPETUAL', expiresAt: addDays(today, -400) }));
    expect(res.body).toMatchObject({ status: 'MAINTENANCE_EXPIRED', mode: 'FULL' });
    expect(res.body.warnings[0]).toMatch(/update dan support berhenti/);
    expect((await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'D', name: 'Gedung D' })).status).toBe(201);
  });

  it('jam server dimundurkan → read-only sampai jam dibetulkan', async () => {
    await install(lic());
    clockOffsetMs = -3 * 86_400_000; // mundur 3 hari
    expect(await status()).toMatchObject({ status: 'CLOCK_TAMPERED', mode: 'READ_ONLY' });
    const write = await request(app).post('/api/v1/buildings').set(as('l_owner')).send({ code: 'E', name: 'Gedung E' });
    expect(write.body.error.details.status).toBe('CLOCK_TAMPERED');

    clockOffsetMs = 0;
    nextScenario();
    expect(await status()).toMatchObject({ status: 'VALID', mode: 'FULL' });
  });
});
