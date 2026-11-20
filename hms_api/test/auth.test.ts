/**
 * Test integrasi alur autentikasi terhadap database test.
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
const device = { id: newId(), name: 'PC Front Desk Test', platform: 'windows' as const, appVersion: '0.1.0' };

describe.skipIf(!databaseUrl)('auth (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), fo: newId() };

  async function createUser(username: string, opts: { mustChangePassword?: boolean; isActive?: boolean } = {}) {
    const id = newId();
    await prisma.user.create({
      data: {
        id,
        organizationId: ids.org,
        username,
        fullName: username,
        passwordHash: await hashPassword(PASSWORD),
        mustChangePassword: opts.mustChangePassword ?? false,
        isActive: opts.isActive ?? true,
      },
    });
    return id;
  }

  const login = (username: string, password = PASSWORD, withDevice = true) =>
    request(app).post('/api/v1/auth/login').send({ username, password, ...(withDevice ? { device } : {}) });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });

    await prisma.organization.create({ data: { id: ids.org, code: `ORG${ids.org.slice(-6)}`, name: 'Org Test' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: `A${ids.p1.slice(-6)}`, name: 'Hotel A' },
        { id: ids.p2, organizationId: ids.org, code: `B${ids.p2.slice(-6)}`, name: 'Hotel B' },
      ],
    });
    await prisma.role.createMany({
      data: [
        { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Pemilik', en: 'Owner' }, level: 1, isSystem: true },
        { id: ids.fo, organizationId: ids.org, code: 'FO', name: { id: 'FO', en: 'FO' }, level: 10 },
      ],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('login berhasil: token, profil, properti, perangkat terdaftar, audit tercatat', async () => {
    const userId = await createUser('budi');
    await prisma.userOrgRole.create({ data: { userId, organizationId: ids.org, roleId: ids.owner } });

    const res = await login('budi');

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.refreshToken).toBeTypeOf('string');
    expect(res.body.accessTokenExpiresIn).toBe(900);
    expect(res.body.user).toMatchObject({ username: 'budi', mustChangePassword: false });
    expect(res.body.user.properties).toHaveLength(2);
    expect(res.body.user.properties[0].role.code).toBe('OWNER');
    expect(res.body).not.toHaveProperty('refreshTokenId');

    const dev = await prisma.device.findUnique({ where: { id: device.id } });
    expect(dev?.name).toBe('PC Front Desk Test');

    const stored = await prisma.refreshToken.findFirst({ where: { userId } });
    expect(stored?.tokenHash).not.toBe(res.body.refreshToken); // hanya hash yang disimpan

    const audit = await prisma.auditLog.findFirst({ where: { userId, action: 'auth.login' } });
    expect(audit?.deviceId).toBe(device.id);
  });

  it('role per properti menimpa role organisasi; user tanpa role tidak punya properti', async () => {
    const userId = await createUser('sari');
    await prisma.userPropertyRole.create({ data: { userId, propertyId: ids.p2, roleId: ids.fo } });

    const res = await login('sari');
    expect(res.status).toBe(200);
    expect(res.body.user.properties).toHaveLength(1);
    expect(res.body.user.properties[0]).toMatchObject({ id: ids.p2, role: { code: 'FO' } });
  });

  it('password salah dan username tidak dikenal memberi error yang sama', async () => {
    await createUser('andi');
    const wrong = await login('andi', 'salahsalah1');
    const unknown = await login('tidak-ada', 'salahsalah1');

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error).toEqual(wrong.body.error);
  });

  it('akun dikunci setelah 5 kali salah, password benar pun ditolak', async () => {
    await createUser('rina');
    for (let i = 0; i < 4; i++) expect((await login('rina', 'salahsalah1')).status).toBe(401);

    const fifth = await login('rina', 'salahsalah1');
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(fifth.body.error.message).toContain('15 menit');

    const correct = await login('rina');
    expect(correct.status).toBe(423);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.account_locked' } });
    expect(audit).not.toBeNull();
  });

  it('user nonaktif tidak bisa login', async () => {
    await createUser('nonaktif', { isActive: false });
    const res = await login('nonaktif');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('refresh merotasi token; token lama dipakai ulang → seluruh sesi dicabut', async () => {
    await createUser('dewi');
    const first = await login('dewi', PASSWORD, false);
    const r1 = first.body.refreshToken as string;

    const second = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: r1 });
    expect(second.status).toBe(200);
    const r2 = second.body.refreshToken as string;
    expect(r2).not.toBe(r1);

    // Penyerang memakai ulang token lama
    const reuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: r1 });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Token terbaru milik user sah ikut dicabut
    const afterReuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: r2 });
    expect(afterReuse.status).toBe(401);
  });

  it('refresh paralel dengan token yang sama: hanya satu yang berhasil', async () => {
    await createUser('paralel');
    const { body } = await login('paralel', PASSWORD, false);

    const results = await Promise.all(
      [1, 2, 3].map(() => request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('logout mencabut sesi', async () => {
    await createUser('eko');
    const { body } = await login('eko', PASSWORD, false);

    const out = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ refreshToken: body.refreshToken });
    expect(out.status).toBe(204);

    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken });
    expect(refresh.status).toBe(401);
  });

  it('wajib ganti password: hanya /me dan /change-password; setelah ganti, sesi lama mati', async () => {
    await createUser('baru', { mustChangePassword: true });
    const { body } = await login('baru');
    expect(body.user.mustChangePassword).toBe(true);
    const auth = `Bearer ${body.accessToken}`;

    expect((await request(app).get('/api/v1/auth/me').set('Authorization', auth)).status).toBe(200);

    const weak = await request(app).post('/api/v1/auth/change-password').set('Authorization', auth).send({ currentPassword: PASSWORD, newPassword: 'pendek' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('PASSWORD_POLICY');
    expect(weak.body.error.details.violations).toContain('MIN_LENGTH');

    const wrongCurrent = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', auth)
      .send({ currentPassword: 'bukanpassword1', newPassword: 'KamarNyaman2026' });
    expect(wrongCurrent.body.error.code).toBe('CURRENT_PASSWORD_WRONG');

    const ok = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', auth)
      .send({ currentPassword: PASSWORD, newPassword: 'KamarNyaman2026' });
    expect(ok.status).toBe(200);

    // Refresh token sesi lama sudah dicabut
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })).status).toBe(401);

    // Login ulang dengan password baru, flag wajib ganti sudah hilang
    const relogin = await login('baru', 'KamarNyaman2026');
    expect(relogin.status).toBe(200);
    expect(relogin.body.user.mustChangePassword).toBe(false);
    expect((await login('baru', PASSWORD)).status).toBe(401);
  });

  it('perangkat yang dinonaktifkan tidak bisa login', async () => {
    await createUser('kiosk');
    const blockedDevice = { id: newId(), name: 'Tablet hilang', platform: 'android' as const };
    await prisma.device.create({ data: { ...blockedDevice, isActive: false } });

    const res = await request(app).post('/api/v1/auth/login').send({ username: 'kiosk', password: PASSWORD, device: blockedDevice });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEVICE_INACTIVE');
  });

  it('validasi input: body kosong → 400 VALIDATION_FAILED', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});
