/**
 * Test klien web: refresh token di cookie httpOnly (X-Auth-Mode: cookie) dan tema hotel di profil.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';
const WEB = { 'X-Auth-Mode': 'cookie' };

const cookieOf = (res: request.Response) => {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('hms_rt='));
  return raw;
};

describe.skipIf(!databaseUrl)('auth web (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), p2: newId(), role: newId() };
  const username = `web_${ids.org.slice(-6)}`;

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `W${ids.org.slice(-6)}`, name: 'Org Web' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `W1${ids.org.slice(-6)}`, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `W2${ids.org.slice(-6)}`, name: 'Hotel 2' },
      ],
    });
    await prisma.role.create({
      data: { id: ids.role, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: [{ feature: 'setting', action: 'read' }, { feature: 'setting', action: 'update' }] } },
    });
    const userId = newId();
    await prisma.user.create({
      data: { id: userId, organizationId: ids.org, username, fullName: 'Web', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId, organizationId: ids.org, roleId: ids.role } });
    await prisma.settingValue.create({ data: { propertyId: ids.p2, key: 'appearance.theme', value: 'laut' } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('login mode cookie: refresh token di cookie httpOnly, tidak di body; tema tiap hotel ikut', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set(WEB)
      .send({ username, password: PASSWORD, device: { id: newId(), name: 'Chrome FO', platform: 'web' } });
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.body.accessToken).toBeTypeOf('string');
    const cookie = cookieOf(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    const themes = Object.fromEntries(res.body.user.properties.map((p: { id: string; theme: string }) => [p.id, p.theme]));
    expect(themes).toEqual({ [ids.p1]: 'maroon', [ids.p2]: 'laut' });
  });

  it('refresh dari cookie, cookie dirotasi; tanpa header cookie mode tidak dibaca', async () => {
    const login = await request(app).post('/api/v1/auth/login').set(WEB).send({ username, password: PASSWORD });
    const c1 = cookieOf(login)!.split(';')[0]!;

    const noMode = await request(app).post('/api/v1/auth/refresh').set('Cookie', c1).send({});
    expect(noMode.status).toBe(401);

    const r1 = await request(app).post('/api/v1/auth/refresh').set(WEB).set('Cookie', c1).send({});
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).toBeUndefined();
    const c2 = cookieOf(r1)!.split(';')[0]!;
    expect(c2).not.toBe(c1);

    // cookie lama sudah dirotasi → ditolak (reuse detection), dan cookie dihapus
    const reuse = await request(app).post('/api/v1/auth/refresh').set(WEB).set('Cookie', c1).send({});
    expect(reuse.status).toBe(401);
    expect(cookieOf(reuse)).toMatch(/hms_rt=;/);
  });

  it('logout mode cookie menghapus cookie', async () => {
    const login = await request(app).post('/api/v1/auth/login').set(WEB).send({ username, password: PASSWORD });
    const c = cookieOf(login)!.split(';')[0]!;
    const out = await request(app).post('/api/v1/auth/logout').set(WEB).set('Cookie', c).set('Authorization', `Bearer ${login.body.accessToken}`).send({});
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toMatch(/hms_rt=;/);
    expect((await request(app).post('/api/v1/auth/refresh').set(WEB).set('Cookie', c).send({})).status).toBe(401);
  });

  it('mode body (mobile) tetap seperti sebelumnya', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD });
    expect(res.body.refreshToken).toBeTypeOf('string');
    expect(cookieOf(res)).toBeUndefined();
  });

  it('tema divalidasi sesuai template', async () => {
    const owner = await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD });
    const h = { Authorization: `Bearer ${owner.body.accessToken}`, 'X-Property-Id': ids.p1 };
    expect((await request(app).put('/api/v1/settings/appearance.theme').set(h).send({ value: 'pink' })).status).toBe(400);
    expect((await request(app).put('/api/v1/settings/appearance.theme').set(h).send({ value: 'hutan' })).status).toBe(200);
    const me = await request(app).get('/api/v1/auth/me').set(h);
    expect(me.body.properties.find((p: { id: string }) => p.id === ids.p1).theme).toBe('hutan');
  });
});
