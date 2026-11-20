/**
 * Test integrasi settings, penomoran dokumen dan business date.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { advanceBusinessDate, getBusinessDate } from '../src/core/business-date/business-date.service.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { nextDocumentNumber } from '../src/core/numbering/numbering.service.js';
import { SETTINGS } from '../src/core/settings/catalog.js';
import { getSetting } from '../src/core/settings/settings.service.js';
import { toDbDate } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';

describe.skipIf(!databaseUrl)('settings, numbering, business date (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), viewer: newId() };
  const code1 = `S1${ids.org.slice(-6)}`.toUpperCase();
  const tokens: Record<string, string> = {};
  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  async function seedUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
  }

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `S${ids.org.slice(-6)}`, name: 'Org Settings' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: code1, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `S2${ids.org.slice(-6)}`, name: 'Hotel 2' },
      ],
    });
    // Hotel 1 dimulai di akhir bulan untuk menguji reset bulanan
    await prisma.businessDate.create({ data: { propertyId: ids.p1, currentDate: toDbDate('2026-11-30') } });
    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.viewer,
        organizationId: ids.org,
        code: 'VIEWER',
        name: { id: 'Viewer' },
        level: 30,
        permissions: { create: [{ feature: 'setting', action: 'read' }, { feature: 'business_date', action: 'read' }] },
      },
    });
    await seedUser('s_owner', ids.owner);
    await seedUser('s_viewer', ids.viewer);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('settings', () => {
    it('awalnya semua memakai default', async () => {
      const res = await request(app).get('/api/v1/settings?group=finance').set(as('s_owner'));
      expect(res.status).toBe(200);
      const rounding = res.body.find((s: { key: string }) => s.key === 'finance.roundingUnit');
      expect(rounding).toMatchObject({ value: 1, default: 1, isDefault: true, updatedAt: null });
      expect(res.body.every((s: { group: string }) => s.group === 'finance')).toBe(true);
    });

    it('ubah, validasi tipe, riwayat, kembali ke default', async () => {
      const bad = await request(app).put('/api/v1/settings/finance.roundingUnit').set(as('s_owner')).send({ value: 250 });
      expect(bad.status).toBe(400);
      const missing = await request(app).put('/api/v1/settings/finance.roundingUnit').set(as('s_owner')).send({});
      expect(missing.status).toBe(400);

      const ok = await request(app).put('/api/v1/settings/finance.roundingUnit').set(as('s_owner')).send({ value: 100 });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ value: 100, isDefault: false });
      expect(await getSetting(prisma, ids.p1, SETTINGS.roundingUnit)).toBe(100);
      expect(await getSetting(prisma, ids.p2, SETTINGS.roundingUnit)).toBe(1); // hotel lain tidak terpengaruh

      // nilai sama tidak menambah riwayat
      await request(app).put('/api/v1/settings/finance.roundingUnit').set(as('s_owner')).send({ value: 100 });

      const reset = await request(app).delete('/api/v1/settings/finance.roundingUnit').set(as('s_owner'));
      expect(reset.body).toMatchObject({ value: 1, isDefault: true });

      const history = await request(app).get('/api/v1/settings/finance.roundingUnit/history').set(as('s_owner'));
      expect(history.body.map((h: { oldValue: number; newValue: number }) => [h.oldValue, h.newValue])).toEqual([
        [100, 1],
        [1, 100],
      ]);
      expect(await prisma.auditLog.count({ where: { propertyId: ids.p1, entity: 'setting', entityId: 'finance.roundingUnit' } })).toBe(2);
    });

    it('setting tidak dikenal 404, izin dicek', async () => {
      expect((await request(app).get('/api/v1/settings/foo.bar').set(as('s_owner'))).status).toBe(404);
      expect((await request(app).get('/api/v1/settings').set(as('s_viewer'))).status).toBe(200);
      expect((await request(app).put('/api/v1/settings/finance.roundingUnit').set(as('s_viewer')).send({ value: 10 })).status).toBe(403);
    });
  });

  describe('penomoran dokumen', () => {
    it('format default dan contoh nomor berikutnya', async () => {
      const res = await request(app).get('/api/v1/numbering/INVOICE').set(as('s_owner'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ isDefault: true, period: '202611', nextNumber: 1, nextPreview: `INV/${code1}/2611/00001` });
    });

    it('preview format tanpa menyimpan', async () => {
      const ok = await request(app).post('/api/v1/numbering/preview').set(as('s_viewer')).send({ pattern: '{YYYY}/HTL/{SEQ:4}', reset: 'YEARLY' });
      expect(ok.body).toEqual({ valid: true, example: '2026/HTL/0001', period: '2026' });
      const bad = await request(app).post('/api/v1/numbering/preview').set(as('s_viewer')).send({ pattern: 'INV-{SEQ}', reset: 'MONTHLY' });
      expect(bad.body.valid).toBe(false);
    });

    it('format hotel sendiri dipakai saat memberi nomor', async () => {
      const bad = await request(app).put('/api/v1/numbering/INVOICE').set(as('s_owner')).send({ pattern: 'INV-{SEQ}', reset: 'MONTHLY' });
      expect(bad.status).toBe(400);

      const put = await request(app).put('/api/v1/numbering/INVOICE').set(as('s_owner')).send({ pattern: '{PROP}-INV-{YYYY}{MM}-{SEQ:4}', reset: 'MONTHLY' });
      expect(put.status).toBe(200);
      expect(put.body.nextPreview).toBe(`${code1}-INV-202611-0001`);

      const n = await prisma.$transaction((tx) => nextDocumentNumber(tx, ids.p1, 'INVOICE'));
      expect(n).toEqual({ number: `${code1}-INV-202611-0001`, seq: 1 });
    });

    it('transaksi batal tidak menghabiskan nomor', async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          await nextDocumentNumber(tx, ids.p1, 'INVOICE');
          throw new Error('batal');
        }),
      ).rejects.toThrow('batal');
      const n = await prisma.$transaction((tx) => nextDocumentNumber(tx, ids.p1, 'INVOICE'));
      expect(n.seq).toBe(2);
    });

    it('20 transaksi bersamaan mendapat nomor unik dan berurutan', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, () => prisma.$transaction((tx) => nextDocumentNumber(tx, ids.p1, 'RECEIPT'))),
      );
      expect(results.map((r) => r.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    });

    it('lanjutkan nomor dari sistem lama, hanya boleh naik', async () => {
      const up = await request(app).put('/api/v1/numbering/FOLIO/next-number').set(as('s_owner')).send({ nextNumber: 1250 });
      expect(up.status).toBe(200);
      expect(up.body.nextNumber).toBe(1250);
      const down = await request(app).put('/api/v1/numbering/FOLIO/next-number').set(as('s_owner')).send({ nextNumber: 10 });
      expect(down.status).toBe(409);
      expect(down.body.error.code).toBe('NEXT_NUMBER_TOO_LOW');
      const n = await prisma.$transaction((tx) => nextDocumentNumber(tx, ids.p1, 'FOLIO'));
      expect(n.number).toBe(`FO/${code1}/2611/01250`);
    });
  });

  describe('business date', () => {
    it('dibaca dari hotel; dibuat otomatis bila belum ada', async () => {
      const res = await request(app).get('/api/v1/business-date').set(as('s_viewer'));
      expect(res.body).toMatchObject({ propertyId: ids.p1, businessDate: '2026-11-30', lastNightAuditAt: null });
      const other = await getBusinessDate(prisma, ids.p2);
      expect(other.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('maju satu hari; nomor bulanan reset ke 1 di bulan baru', async () => {
      await expect(prisma.$transaction((tx) => advanceBusinessDate(tx, ids.p1, '2026-11-29'))).rejects.toMatchObject({ code: 'BUSINESS_DATE_CHANGED' });
      expect(await prisma.$transaction((tx) => advanceBusinessDate(tx, ids.p1, '2026-11-30'))).toBe('2026-12-01');

      const n = await prisma.$transaction((tx) => nextDocumentNumber(tx, ids.p1, 'INVOICE'));
      expect(n).toEqual({ number: `${code1}-INV-202612-0001`, seq: 1 });
      const bd = await request(app).get('/api/v1/business-date').set(as('s_owner'));
      expect(bd.body.lastNightAuditAt).not.toBeNull();
    });

    it('database menolak business date mundur atau melompat', async () => {
      await expect(prisma.businessDate.update({ where: { propertyId: ids.p1 }, data: { currentDate: toDbDate('2026-11-30') } })).rejects.toThrow();
      await expect(prisma.businessDate.update({ where: { propertyId: ids.p1 }, data: { currentDate: toDbDate('2026-12-05') } })).rejects.toThrow();
      await expect(prisma.businessDate.delete({ where: { propertyId: ids.p1 } })).rejects.toThrow();
    });
  });
});
