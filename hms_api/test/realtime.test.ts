/**
 * Test integrasi realtime: koneksi Socket.IO dengan access token, bergabung ke hotel,
 * event hanya untuk user yang berhak, event hanya setelah perubahan sukses, token kedaluwarsa.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { AccessService } from '../src/core/auth/access.js';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { TokenService } from '../src/core/auth/tokens.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { EventBus } from '../src/core/events/event-bus.js';
import { createRealtime, REALTIME_PATH } from '../src/core/realtime/gateway.js';
import { testEnv } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';

type Ev = { type: string; propertyId: string | null; payload: Record<string, unknown> };

describe.skipIf(!databaseUrl)('realtime (integrasi)', () => {
  let prisma: Db;
  let http: HttpServer;
  let url: string;
  let io: ReturnType<typeof createRealtime>;
  const bus = new EventBus();
  const tokens = new TokenService(testEnv.JWT_SECRET, testEnv.JWT_ACCESS_TTL_SECONDS, testEnv.REFRESH_TOKEN_TTL_DAYS);
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), rcp: newId(), roomType: newId(), room: newId() };
  const users: Record<string, { id: string; token: string }> = {};
  const sockets: Socket[] = [];

  const open = (token?: string) => {
    const s = connect(url, { path: REALTIME_PATH, auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(s);
    return s;
  };
  const connected = (s: Socket) =>
    new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });
  const emitAck = <T>(s: Socket, event: string, arg: unknown) => new Promise<T>((resolve) => s.emit(event, arg, resolve));
  /** Kumpulkan event yang diterima socket */
  const collect = (s: Socket) => {
    const got: Ev[] = [];
    s.on('hms:event', (e: Ev) => got.push(e));
    return got;
  };
  const settle = () => new Promise((r) => setTimeout(r, 150));

  async function seedUser(username: string, roleId: string, scope: 'org' | 'p1') {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    if (scope === 'org') await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    else await prisma.userPropertyRole.create({ data: { userId: id, propertyId: ids.p1, roleId } });
    const login = await request(http).post('/api/v1/auth/login').send({ username, password: PASSWORD });
    users[username] = { id, token: login.body.accessToken };
  }

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = createApp({ env: testEnv, logger: pino({ level: 'silent' }), deps: { prisma, probes: {} }, routes: { events: bus } });
    http = createServer(app);
    io = createRealtime(http, { tokens, access: new AccessService(prisma), bus, logger: pino({ level: 'silent' }), corsOrigins: [] });
    await new Promise<void>((r) => http.listen(0, r));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

    await prisma.organization.create({ data: { id: ids.org, code: `R${ids.org.slice(-6)}`, name: 'Org Realtime' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `R1${ids.org.slice(-6)}`, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `R2${ids.org.slice(-6)}`, name: 'Hotel 2' },
      ],
    });
    await prisma.roomType.create({ data: { id: ids.roomType, propertyId: ids.p1, code: 'STD', name: { id: 'Std' }, maxAdults: 2 } });
    await prisma.room.create({ data: { id: ids.room, propertyId: ids.p1, roomTypeId: ids.roomType, number: '101' } });
    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: { id: ids.rcp, organizationId: ids.org, code: 'RCP', name: { id: 'Resepsionis' }, level: 20, permissions: { create: [{ feature: 'room', action: 'read' }] } },
    });
    await seedUser('rt_owner', ids.owner, 'org');
    await seedUser('rt_rcp', ids.rcp, 'p1');
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    await io?.close();
    await prisma?.$disconnect();
  });

  it('menolak koneksi tanpa token atau token tidak sah', async () => {
    await expect(connected(open())).rejects.toThrow('UNAUTHENTICATED');
    await expect(connected(open('token-palsu'))).rejects.toThrow('TOKEN_INVALID');
  });

  it('bergabung ke hotel sesuai akses', async () => {
    const owner = open(users.rt_owner!.token);
    await connected(owner);
    expect(await emitAck(owner, 'property:join', ids.p1)).toEqual({ ok: true });
    expect(await emitAck(owner, 'property:join', ids.p2)).toEqual({ ok: true });

    const rcp = open(users.rt_rcp!.token);
    await connected(rcp);
    expect(await emitAck(rcp, 'property:join', ids.p1)).toEqual({ ok: true });
    expect(await emitAck(rcp, 'property:join', ids.p2)).toEqual({ ok: false, code: 'PROPERTY_ACCESS_DENIED' });
    expect(await emitAck(rcp, 'property:join', 'bukan-uuid')).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it('event dikirim setelah perubahan sukses, hanya ke yang berhak', async () => {
    const owner = open(users.rt_owner!.token);
    const rcp = open(users.rt_rcp!.token);
    await Promise.all([connected(owner), connected(rcp)]);
    await emitAck(owner, 'property:join', ids.p1);
    await emitAck(rcp, 'property:join', ids.p1);
    const ownerGot = collect(owner);
    const rcpGot = collect(rcp);
    const as = (who: string) => ({ Authorization: `Bearer ${users[who]!.token}`, 'X-Property-Id': ids.p1 });

    // kamar: owner dan resepsionis (room:read) menerima
    const upd = await request(http).patch(`/api/v1/rooms/${ids.room}`).set(as('rt_owner')).send({ version: 1, notes: 'AC diperbaiki' });
    expect(upd.status).toBe(200);
    // gagal (version lama): tidak ada event
    expect((await request(http).patch(`/api/v1/rooms/${ids.room}`).set(as('rt_owner')).send({ version: 1, notes: 'x' })).status).toBe(409);
    // setting: hanya owner (resepsionis tidak punya setting:read)
    await request(http).put('/api/v1/settings/finance.roundingUnit').set(as('rt_owner')).send({ value: 100 });
    await settle();

    expect(ownerGot.map((e) => e.type)).toEqual(['room.updated', 'setting.updated']);
    expect(ownerGot[0]).toMatchObject({ propertyId: ids.p1, payload: { id: ids.room, version: 2 } });
    expect(rcpGot.map((e) => e.type)).toEqual(['room.updated']);
  });

  it('event hotel lain tidak bocor; event server dikirim ke semua', async () => {
    const rcp = open(users.rt_rcp!.token);
    await connected(rcp);
    await emitAck(rcp, 'property:join', ids.p1);
    const got = collect(rcp);
    bus.publish({ type: 'room.updated', propertyId: ids.p2, feature: 'room', payload: { id: 'x' } });
    bus.publish({ type: 'license.updated', propertyId: null, feature: null, payload: { status: 'VALID' } });
    await settle();
    expect(got.map((e) => e.type)).toEqual(['license.updated']);
  });

  it('koneksi diputus saat access token kedaluwarsa; bisa diperpanjang dengan token baru', async () => {
    const short = new TokenService(testEnv.JWT_SECRET, 1, 1);
    const claims = await tokens.verifyAccessToken(users.rt_rcp!.token);
    const s = open(await short.signAccessToken(claims));
    await connected(s);
    const expired = new Promise<void>((r) => s.once('disconnect', () => r()));
    await expired;
    expect(s.connected).toBe(false);

    const s2 = open(await short.signAccessToken(claims));
    await connected(s2);
    const other = await tokens.verifyAccessToken(users.rt_owner!.token);
    expect(await emitAck(s2, 'auth:refresh', await tokens.signAccessToken(other))).toEqual({ ok: false, code: 'TOKEN_INVALID' });
    expect(await emitAck(s2, 'auth:refresh', await tokens.signAccessToken(claims))).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 1500));
    expect(s2.connected).toBe(true);
  });
});
