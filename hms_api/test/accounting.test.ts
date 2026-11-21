/**
 * Test integrasi akuntansi: COA, jurnal manual, reversal, trial balance, periode fiskal.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postJournal } from '../src/core/accounting/journal.service.js';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { toDbDate } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';

describe.skipIf(!databaseUrl)('akuntansi (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), p2: newId(), owner: newId(), clerk: newId(), dept: newId(), dept2: newId(), cc: newId() };
  const code1 = `A1${ids.org.slice(-6)}`.toUpperCase();
  const tokens: Record<string, string> = {};
  const acc: Record<string, string> = {};
  const jr: Record<string, string> = {};
  const as = (who: string, property = ids.p1) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': property });

  async function seedUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
    return id;
  }

  const post = (body: object, who = 'a_owner') => request(app).post('/api/v1/journals').set(as(who)).send(body);
  const line = (accountId: string | undefined, debit: string, credit: string, extra: object = {}) => ({ accountId, debit, credit, ...extra });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `A${ids.org.slice(-6)}`, name: 'Org Akuntansi' } });
    await prisma.property.createMany({
      data: [
        { id: ids.p1, organizationId: ids.org, code: code1, name: 'Hotel 1' },
        { id: ids.p2, organizationId: ids.org, code: `A2${ids.org.slice(-6)}`, name: 'Hotel 2' },
      ],
    });
    await prisma.businessDate.create({ data: { propertyId: ids.p1, currentDate: toDbDate('2026-11-20') } });
    await prisma.fiscalPeriod.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId: ids.p1, year: 2026, month: i + 1 })) });
    await prisma.department.createMany({
      data: [
        { id: ids.dept, propertyId: ids.p1, code: 'AG', name: { id: 'A&G' }, category: 'UNDISTRIBUTED' },
        { id: ids.dept2, propertyId: ids.p1, code: 'SM', name: { id: 'S&M' }, category: 'UNDISTRIBUTED' },
      ],
    });
    await prisma.costCenter.create({ data: { id: ids.cc, propertyId: ids.p1, departmentId: ids.dept, code: 'AG-ACC', name: 'Accounting' } });

    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.clerk,
        organizationId: ids.org,
        code: 'AR_CLERK',
        name: { id: 'Staf' },
        level: 30,
        permissions: { create: [{ feature: 'journal', action: 'read' }, { feature: 'journal', action: 'create' }, { feature: 'account', action: 'read' }] },
      },
    });
    acc.ownerUserId = await seedUser('a_owner', ids.owner);
    await seedUser('a_clerk', ids.clerk);

    // akun hotel lain
    acc.other = newId();
    await prisma.account.create({ data: { id: acc.other, propertyId: ids.p2, code: '1110', name: { id: 'Kas' }, type: 'ASSET', normalBalance: 'DEBIT' } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('chart of accounts', () => {
    it('header dan sub-akun; saldo normal mengikuti tipe', async () => {
      const h = await request(app).post('/api/v1/accounts').set(as('a_owner')).send({ code: '1000', name: { id: 'Aset Lancar' }, type: 'ASSET', isPostable: false });
      expect(h.status).toBe(201);
      acc.header = h.body.id;
      const make = async (key: string, body: object) => {
        const r = await request(app).post('/api/v1/accounts').set(as('a_owner')).send(body);
        expect(r.status).toBe(201);
        acc[key] = r.body.id;
        return r.body;
      };
      expect(await make('cash', { code: '1110', name: { id: 'Kas' }, type: 'ASSET', parentId: acc.header })).toMatchObject({ normalBalance: 'DEBIT', isPostable: true });
      expect(await make('revenue', { code: '4110', name: { id: 'Pendapatan Kamar' }, type: 'REVENUE', usaliSection: 'ROOMS' })).toMatchObject({ normalBalance: 'CREDIT' });
      await make('expense', { code: '6110', name: { id: 'Biaya Kantor' }, type: 'EXPENSE', departmentId: ids.dept });
    });

    it('induk harus header; tidak boleh melingkar', async () => {
      const bad = await request(app).post('/api/v1/accounts').set(as('a_owner')).send({ code: '1111', name: { id: 'X' }, type: 'ASSET', parentId: acc.cash });
      expect(bad.body.error.code).toBe('ACCOUNT_PARENT_POSTABLE');

      const h2 = await request(app).post('/api/v1/accounts').set(as('a_owner')).send({ code: '1100', name: { id: 'Kas & Bank' }, type: 'ASSET', isPostable: false, parentId: acc.header });
      const cycle = await request(app).patch(`/api/v1/accounts/${acc.header}`).set(as('a_owner')).send({ version: 1, parentId: h2.body.id });
      expect(cycle.body.error.code).toBe('ACCOUNT_CYCLE');
    });
  });

  describe('jurnal manual', () => {
    it('membuat jurnal seimbang dengan nomor otomatis', async () => {
      const res = await post({ description: 'Setoran', lines: [line(acc.cash, '1000000', '0'), line(acc.revenue, '0', '1000000.00')] });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        number: `JV/${code1}/2611/00001`,
        businessDate: '2026-11-20',
        sourceModule: 'MANUAL',
        status: 'POSTED',
        total: '1000000.00',
      });
      expect(res.body.lines.map((l: { debit: string; credit: string }) => [l.debit, l.credit])).toEqual([
        ['1000000.00', '0.00'],
        ['0.00', '1000000.00'],
      ]);
      jr.j1 = res.body.id;
    });

    it('departemen diambil dari cost center; cost center harus milik departemennya', async () => {
      const ok = await post({
        date: '2026-11-10',
        description: 'ATK',
        lines: [line(acc.expense, '200000', '0', { costCenterId: ids.cc }), line(acc.cash, '0', '200000')],
      });
      expect(ok.status).toBe(201);
      expect(ok.body.lines[0]).toMatchObject({ department: { code: 'AG' }, costCenter: { code: 'AG-ACC' } });

      const mismatch = await post({
        description: 'ATK',
        lines: [line(acc.expense, '1', '0', { costCenterId: ids.cc, departmentId: ids.dept2 }), line(acc.cash, '0', '1')],
      });
      expect(mismatch.body.error.code).toBe('JOURNAL_LINE_INVALID');
    });

    it('menolak jurnal tidak valid', async () => {
      const cases: [object, number, string][] = [
        [{ description: 'x', lines: [line(acc.cash, '100', '0'), line(acc.revenue, '0', '90')] }, 400, 'JOURNAL_UNBALANCED'],
        [{ description: 'x', lines: [line(acc.cash, '100', '100'), line(acc.revenue, '0', '0')] }, 400, 'JOURNAL_LINE_INVALID'],
        [{ description: 'x', lines: [line(acc.header, '100', '0'), line(acc.revenue, '0', '100')] }, 400, 'INVALID_REFERENCE'],
        [{ description: 'x', lines: [line(acc.other, '100', '0'), line(acc.revenue, '0', '100')] }, 400, 'INVALID_REFERENCE'],
        [{ description: 'x', date: '2026-11-21', lines: [line(acc.cash, '100', '0'), line(acc.revenue, '0', '100')] }, 400, 'DATE_AFTER_BUSINESS_DATE'],
        [{ description: 'x', date: '2025-12-15', lines: [line(acc.cash, '100', '0'), line(acc.revenue, '0', '100')] }, 409, 'PERIOD_NOT_OPEN'],
      ];
      for (const [body, status, code] of cases) {
        const r = await post(body);
        expect([r.status, r.body.error?.code]).toEqual([status, code]);
      }
      const precision = await post({ description: 'x', lines: [line(acc.cash, '1.005', '0'), line(acc.revenue, '0', '1.005')] });
      expect(precision.status).toBe(400);
      // nomor tidak terpakai oleh jurnal yang gagal
      const next = await request(app).get('/api/v1/numbering/JOURNAL').set(as('a_owner'));
      expect(next.body.nextNumber).toBe(3);
    });

    it('tahun buku lalu dibuka untuk jurnal migrasi', async () => {
      const open = await request(app).post('/api/v1/fiscal-periods/years').set(as('a_owner')).send({ year: 2025 });
      expect(open.status).toBe(201);
      expect(open.body).toHaveLength(12);
      expect((await request(app).post('/api/v1/fiscal-periods/years').set(as('a_owner')).send({ year: 2025 })).status).toBe(409);
      const res = await post({ date: '2025-12-15', description: 'Saldo 2025', lines: [line(acc.cash, '500000', '0'), line(acc.revenue, '0', '500000')] });
      expect(res.status).toBe(201);
    });

    it('akun bertransaksi tidak bisa diubah tipenya atau dinonaktifkan saat bersaldo', async () => {
      const cash = await request(app).get(`/api/v1/accounts/${acc.cash}`).set(as('a_owner'));
      const type = await request(app).patch(`/api/v1/accounts/${acc.cash}`).set(as('a_owner')).send({ version: cash.body.version, type: 'EXPENSE' });
      expect(type.body.error.code).toBe('ACCOUNT_HAS_TRANSACTIONS');
      const off = await request(app).patch(`/api/v1/accounts/${acc.cash}`).set(as('a_owner')).send({ version: cash.body.version, isActive: false });
      expect(off.body.error.code).toBe('ACCOUNT_HAS_BALANCE');
      const rename = await request(app).patch(`/api/v1/accounts/${acc.cash}`).set(as('a_owner')).send({ version: cash.body.version, name: { id: 'Kas Besar' } });
      expect(rename.status).toBe(200);
    });
  });

  describe('reversal', () => {
    it('butuh izin approve', async () => {
      const r = await request(app).post(`/api/v1/journals/${jr.j1}/reverse`).set(as('a_clerk')).send({ reason: 'salah input' });
      expect(r.status).toBe(403);
    });

    it('membalik jurnal; tidak bisa dua kali; reversal tidak bisa dibalik', async () => {
      const r = await request(app).post(`/api/v1/journals/${jr.j1}/reverse`).set(as('a_owner')).send({ reason: 'salah input' });
      expect(r.status).toBe(201);
      expect(r.body.description).toMatch(/^Reversal JV\//);
      expect(r.body.reversalOf).toMatchObject({ id: jr.j1 });
      expect(r.body.lines.map((l: { debit: string; credit: string }) => [l.debit, l.credit])).toEqual([
        ['0.00', '1000000.00'],
        ['1000000.00', '0.00'],
      ]);
      const original = await request(app).get(`/api/v1/journals/${jr.j1}`).set(as('a_owner'));
      expect(original.body).toMatchObject({ status: 'REVERSED', reversedBy: { id: r.body.id } });

      const again = await request(app).post(`/api/v1/journals/${jr.j1}/reverse`).set(as('a_owner')).send({ reason: 'lagi lagi' });
      expect(again.body.error.code).toBe('JOURNAL_ALREADY_REVERSED');
      const ofReversal = await request(app).post(`/api/v1/journals/${r.body.id}/reverse`).set(as('a_owner')).send({ reason: 'lagi lagi' });
      expect(ofReversal.body.error.code).toBe('JOURNAL_IS_REVERSAL');
    });

    it('jurnal dari modul lain tidak bisa di-reversal manual', async () => {
      const j = await prisma.$transaction((tx) =>
        postJournal(tx, {
          propertyId: ids.p1,
          date: '2026-11-20',
          description: 'Posting folio',
          sourceModule: 'FOLIO',
          createdBy: acc.ownerUserId!,
          lines: [
            { accountId: acc.cash!, debit: '50000' },
            { accountId: acc.revenue!, credit: '50000' },
          ],
        }),
      );
      const r = await request(app).post(`/api/v1/journals/${j.id}/reverse`).set(as('a_owner')).send({ reason: 'koreksi' });
      expect(r.body.error.code).toBe('JOURNAL_NOT_MANUAL');
      // dibalik lewat modulnya; untuk test ini cukup jurnal penyeimbang
      await prisma.$transaction((tx) =>
        postJournal(tx, {
          propertyId: ids.p1,
          date: '2026-11-20',
          description: 'Koreksi folio',
          sourceModule: 'FOLIO',
          createdBy: acc.ownerUserId!,
          lines: [
            { accountId: acc.revenue!, debit: '50000' },
            { accountId: acc.cash!, credit: '50000' },
          ],
        }),
      );
    });

    it('daftar jurnal: filter dan halaman', async () => {
      const all = await request(app).get('/api/v1/journals?pageSize=2').set(as('a_clerk'));
      expect(all.body).toMatchObject({ total: 6, page: 1, pageSize: 2 });
      expect(all.body.items).toHaveLength(2);
      const manual = await request(app).get('/api/v1/journals?sourceModule=manual&from=2026-01-01').set(as('a_clerk'));
      expect(manual.body.total).toBe(3);
      const byAccount = await request(app).get(`/api/v1/journals?accountId=${acc.expense}`).set(as('a_clerk'));
      expect(byAccount.body.total).toBe(1);
      const search = await request(app).get('/api/v1/journals?q=atk').set(as('a_clerk'));
      expect(search.body.items[0].description).toBe('ATK');
    });
  });

  describe('trial balance', () => {
    it('seimbang; akun laba rugi year-to-date; laba tahun lalu tampil terpisah', async () => {
      const res = await request(app).get('/api/v1/reports/trial-balance').set(as('a_clerk'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ from: '2026-11-01', to: '2026-11-20', balanced: true });
      const byCode = Object.fromEntries(res.body.rows.map((r: { code: string }) => [r.code, r]));
      expect(byCode['1110']).toMatchObject({ opening: '500000.00', debit: '1050000.00', credit: '1250000.00', closing: '300000.00' });
      expect(byCode['4110']).toMatchObject({ opening: '0.00', debit: '1050000.00', credit: '1050000.00', closing: '0.00' });
      expect(byCode['6110']).toMatchObject({ opening: '0.00', debit: '200000.00', closing: '200000.00' });
      expect(byCode['—']).toMatchObject({ accountId: null, opening: '-500000.00', closing: '-500000.00' });
      expect(res.body.totals).toEqual({ opening: '0.00', debit: '2300000.00', credit: '2300000.00', closing: '0.00' });

      const dec = await request(app).get('/api/v1/reports/trial-balance?from=2025-12-01&to=2025-12-31').set(as('a_clerk'));
      expect(dec.body.rows.map((r: { code: string; closing: string }) => [r.code, r.closing])).toEqual([
        ['1110', '500000.00'],
        ['4110', '-500000.00'],
      ]);
    });
  });

  describe('periode fiskal', () => {
    const periods: Record<string, { id: string; version: number }> = {};
    const key = (y: number, m: number) => `${y}-${m}`;
    const refresh = async () => {
      const r = await request(app).get('/api/v1/fiscal-periods').set(as('a_owner'));
      for (const p of r.body) periods[key(p.year, p.month)] = p;
    };
    const act = async (action: string, y: number, m: number, extra: object = {}) => {
      await refresh();
      const p = periods[key(y, m)]!;
      return request(app).post(`/api/v1/fiscal-periods/${p.id}/${action}`).set(as('a_owner')).send({ version: p.version, ...extra });
    };

    it('tutup buku berurutan dan hanya bulan yang sudah lewat', async () => {
      expect((await act('close', 2026, 11)).body.error.code).toBe('PERIOD_NOT_ENDED');
      expect((await act('close', 2026, 1)).body.error.code).toBe('PERIOD_ORDER');
      for (let m = 1; m <= 12; m++) expect((await act('close', 2025, m)).status).toBe(200);
      for (let m = 1; m <= 10; m++) expect((await act('close', 2026, m)).status).toBe(200);
      expect((await act('close', 2026, 10)).body.error.code).toBe('PERIOD_STATUS_INVALID');

      const late = await post({ date: '2026-10-31', description: 'telat', lines: [line(acc.cash, '1', '0'), line(acc.revenue, '0', '1')] });
      expect([late.status, late.body.error.code]).toEqual([409, 'PERIOD_NOT_OPEN']);
    });

    it('buka kembali hanya periode tertutup terakhir, wajib alasan', async () => {
      expect((await act('reopen', 2026, 9, { reason: 'koreksi biaya' })).body.error.code).toBe('PERIOD_ORDER');
      expect((await act('reopen', 2026, 10, {})).status).toBe(400);
      const ok = await act('reopen', 2026, 10, { reason: 'koreksi biaya' });
      expect(ok.body).toMatchObject({ status: 'OPEN', closedAt: null });
      const audit = await prisma.auditLog.findFirst({ where: { entityId: ok.body.id, action: 'fiscal_period.reopen' } });
      expect(audit).toMatchObject({ category: 'APPROVAL', reason: 'koreksi biaya' });
      expect((await post({ date: '2026-10-31', description: 'koreksi', lines: [line(acc.expense, '1', '0'), line(acc.cash, '0', '1')] })).status).toBe(201);
      expect((await act('close', 2026, 10)).status).toBe(200);
    });

    it('kunci permanen berurutan; periode terkunci tidak bisa dibuka', async () => {
      expect((await act('lock', 2025, 2)).body.error.code).toBe('PERIOD_ORDER');
      expect((await act('lock', 2025, 1)).body).toMatchObject({ status: 'LOCKED' });
      expect((await act('reopen', 2025, 1, { reason: 'coba buka' })).body.error.code).toBe('PERIOD_STATUS_INVALID');
      expect((await act('lock', 2026, 11)).body.error.code).toBe('PERIOD_STATUS_INVALID');
    });
  });
});
