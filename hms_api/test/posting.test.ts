/**
 * Test integrasi pajak & posting: tipe/tarif pajak bertanggal, transaction code,
 * posting rule, simulasi, dan jurnal otomatis.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { postTransaction } from '../src/core/posting/posting.service.js';
import { toDbDate } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';

describe.skipIf(!databaseUrl)('pajak & posting (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), owner: newId(), viewer: newId(), rooms: newId(), fnb: newId(), userId: '' };
  const acc: Record<string, string> = {};
  const tax: Record<string, string> = {};
  const trx: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': ids.p1 });
  const api = (who = 'p_owner') => ({
    get: (url: string) => request(app).get(url).set(as(who)),
    post: (url: string, body: object) => request(app).post(url).set(as(who)).send(body),
    put: (url: string, body: object) => request(app).put(url).set(as(who)).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set(as(who)).send(body),
    del: (url: string) => request(app).delete(url).set(as(who)),
  });

  async function seedUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
    return id;
  }

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `T${ids.org.slice(-6)}`, name: 'Org Pajak' } });
    await prisma.property.create({ data: { id: ids.p1, organizationId: ids.org, code: `T1${ids.org.slice(-6)}`, name: 'Hotel Pajak' } });
    await prisma.businessDate.create({ data: { propertyId: ids.p1, currentDate: toDbDate('2026-11-20') } });
    await prisma.fiscalPeriod.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId: ids.p1, year: 2026, month: i + 1 })) });
    await prisma.department.createMany({
      data: [
        { id: ids.rooms, propertyId: ids.p1, code: 'ROOMS', name: { id: 'Kamar' }, category: 'OPERATED' },
        { id: ids.fnb, propertyId: ids.p1, code: 'FNB', name: { id: 'F&B' }, category: 'OPERATED' },
      ],
    });
    const accounts: [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'CONTRA_REVENUE', 'DEBIT' | 'CREDIT'][] = [
      ['cash', '1100', 'ASSET', 'DEBIT'],
      ['gl', '1200', 'ASSET', 'DEBIT'],
      ['pbjt', '2200', 'LIABILITY', 'CREDIT'],
      ['service', '2240', 'LIABILITY', 'CREDIT'],
      ['room', '4100', 'REVENUE', 'CREDIT'],
      ['food', '4200', 'REVENUE', 'CREDIT'],
      ['allowance', '4190', 'CONTRA_REVENUE', 'DEBIT'],
    ];
    for (const [key, code, type, normalBalance] of accounts) {
      acc[key] = newId();
      await prisma.account.create({ data: { id: acc[key]!, propertyId: ids.p1, code, name: { id: code }, type, normalBalance } });
    }
    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({
      data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } },
    });
    await prisma.role.create({
      data: {
        id: ids.viewer,
        organizationId: ids.org,
        code: 'FO',
        name: { id: 'FO' },
        level: 20,
        permissions: { create: [{ feature: 'transaction_code', action: 'read' }, { feature: 'tax', action: 'read' }] },
      },
    });
    ids.userId = await seedUser('p_owner', ids.owner);
    await seedUser('p_fo', ids.viewer);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('tipe & tarif pajak', () => {
    it('membuat tipe pajak dengan tarif awal', async () => {
      for (const [key, code, sequence, ratePercent, base] of [
        ['service', 'SERVICE', 1, '10', 'NET'],
        ['pbjt', 'PBJT', 2, '10', 'NET_PLUS_PREVIOUS'],
      ] as const) {
        const t = await api().post('/api/v1/tax-types', { code, name: { id: code }, sequence });
        expect(t.status).toBe(201);
        tax[key] = t.body.id;
        const r = await api().post(`/api/v1/tax-types/${t.body.id}/rates`, { ratePercent, base, effectiveFrom: '2026-11-20' });
        expect(r.status).toBe(201);
        expect(r.body.rates[0]).toMatchObject({ rate: '0.100000', base, effectiveFrom: '2026-11-20', effectiveTo: null });
      }
    });

    it('tarif tidak boleh berlaku surut atau tumpang tindih', async () => {
      const back = await api().post(`/api/v1/tax-types/${tax.pbjt}/rates`, { ratePercent: '11', base: 'NET', effectiveFrom: '2026-11-19' });
      expect(back.body.error.code).toBe('TAX_RATE_RETROACTIVE');
      const same = await api().post(`/api/v1/tax-types/${tax.pbjt}/rates`, { ratePercent: '11', base: 'NET', effectiveFrom: '2026-11-20' });
      expect(same.body.error.code).toBe('TAX_RATE_OVERLAP');
      const tooHigh = await api().post(`/api/v1/tax-types/${tax.pbjt}/rates`, { ratePercent: '150', base: 'NET', effectiveFrom: '2027-01-01' });
      expect(tooHigh.status).toBe(400);
    });

    it('database menolak perubahan nilai tarif', async () => {
      const rate = await prisma.taxRate.findFirstOrThrow({ where: { taxTypeId: tax.pbjt } });
      await expect(prisma.taxRate.update({ where: { id: rate.id }, data: { rate: '0.5' } })).rejects.toThrow();
    });
  });

  describe('transaction code & posting rule', () => {
    it('kode baru: pajak dipasang, posting rule yang kurang terlihat', async () => {
      const rm = await api().post('/api/v1/transaction-codes', { code: 'RM', name: { id: 'Room Charge' }, group: 'ROOM', departmentId: ids.rooms });
      expect(rm.status).toBe(201);
      expect(rm.body).toMatchObject({ taxes: [], postingRules: [], missingRules: ['BASE'] });
      trx.rm = rm.body.id;

      const taxes = await api().put(`/api/v1/transaction-codes/${trx.rm}/taxes`, { version: 1, taxTypeIds: [tax.pbjt, tax.service] });
      expect(taxes.status).toBe(200);
      expect(taxes.body.taxes.map((t: { code: string }) => t.code)).toEqual(['SERVICE', 'PBJT']);
      expect(taxes.body.missingRules).toEqual(['BASE', 'SERVICE', 'PBJT']);

      const missing = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '1000000' });
      expect(missing.body.error.code).toBe('POSTING_RULE_MISSING');
    });

    it('posting rule divalidasi', async () => {
      const url = `/api/v1/transaction-codes/${trx.rm}/posting-rules`;
      const badComponent = await api().put(url, { version: 2, rules: [{ component: 'PPN', debitAccountId: acc.gl, creditAccountId: acc.room }] });
      expect(badComponent.body.error.code).toBe('POSTING_RULE_COMPONENT_INVALID');
      const same = await api().put(url, { version: 2, rules: [{ component: 'BASE', debitAccountId: acc.gl, creditAccountId: acc.gl }] });
      expect(same.body.error.code).toBe('POSTING_RULE_SAME_ACCOUNT');
      expect((await api('p_fo').put(url, { version: 2, rules: [{ component: 'BASE', debitAccountId: acc.gl, creditAccountId: acc.room }] })).status).toBe(403);

      const ok = await api().put(url, {
        version: 2,
        rules: [
          { component: 'base', debitAccountId: acc.gl, creditAccountId: acc.room },
          { component: 'SERVICE', debitAccountId: acc.gl, creditAccountId: acc.service },
          { component: 'PBJT', debitAccountId: acc.gl, creditAccountId: acc.pbjt },
        ],
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ version: 3, missingRules: [] });
    });

    it('kode pembayaran tidak boleh berpajak', async () => {
      const cash = await api().post('/api/v1/transaction-codes', { code: 'CASH', name: { id: 'Tunai' }, group: 'PAYMENT' });
      trx.cash = cash.body.id;
      const taxed = await api().put(`/api/v1/transaction-codes/${trx.cash}/taxes`, { version: 1, taxTypeIds: [tax.pbjt] });
      expect(taxed.body.error.code).toBe('TAX_NOT_ALLOWED');
      await api().put(`/api/v1/transaction-codes/${trx.cash}/posting-rules`, { version: 1, rules: [{ component: 'BASE', debitAccountId: acc.cash, creditAccountId: acc.gl }] });
      const regroup = await api().patch(`/api/v1/transaction-codes/${trx.rm}`, { version: 3, group: 'PAYMENT' });
      expect(regroup.body.error.code).toBe('TAX_NOT_ALLOWED');
    });

    it('akun dan pajak yang dipakai tidak bisa dinonaktifkan', async () => {
      const a = await api().patch(`/api/v1/accounts/${acc.pbjt}`, { version: 1, isActive: false });
      expect(a.body.error).toMatchObject({ code: 'IN_USE', details: { usedBy: 'posting_rule' } });
      const t = await api().patch(`/api/v1/tax-types/${tax.pbjt}`, { version: 1, isActive: false });
      expect(t.body.error).toMatchObject({ code: 'IN_USE', details: { usedBy: 'transaction_code' } });
    });
  });

  describe('simulasi & posting', () => {
    it('room charge 1.000.000: service 10%, PBJT 10% dari harga + service', async () => {
      const res = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '1000000' });
      expect(res.status).toBe(200);
      expect(res.body.breakdown).toEqual({
        base: '1000000.00',
        taxes: [
          { code: 'SERVICE', taxable: '1000000.00', rate: '0.1', amount: '100000.00' },
          { code: 'PBJT', taxable: '1100000.00', rate: '0.1', amount: '110000.00' },
        ],
        total: '1210000.00',
      });
      expect(res.body.lines.map((l: { accountCode: string; debit: string; credit: string; departmentId: string | null }) => [l.accountCode, l.debit, l.credit, l.departmentId])).toEqual([
        ['1200', '1210000.00', '0.00', null],
        ['4100', '0.00', '1000000.00', ids.rooms],
        ['2240', '0.00', '100000.00', null],
        ['2200', '0.00', '110000.00', null],
      ]);
    });

    it('nilai negatif (koreksi) membalik sisi jurnal', async () => {
      const res = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '-1000000' });
      expect(res.body.breakdown.total).toBe('-1210000.00');
      const gl = res.body.lines.find((l: { accountCode: string }) => l.accountCode === '1200');
      expect(gl).toMatchObject({ debit: '0.00', credit: '1210000.00' });
    });

    it('harga nett (inclusive): total persis, pajak dihitung mundur', async () => {
      const fb = await api().post('/api/v1/transaction-codes', { code: 'FBN', name: { id: 'Paket Nett' }, group: 'FNB', departmentId: ids.fnb, priceIncludesTax: true });
      trx.fbn = fb.body.id;
      await api().put(`/api/v1/transaction-codes/${trx.fbn}/taxes`, { version: 1, taxTypeIds: [tax.service, tax.pbjt] });
      await api().put(`/api/v1/transaction-codes/${trx.fbn}/posting-rules`, {
        version: 2,
        rules: [
          { component: 'BASE', debitAccountId: acc.gl, creditAccountId: acc.food },
          { component: 'SERVICE', debitAccountId: acc.gl, creditAccountId: acc.service },
          { component: 'PBJT', debitAccountId: acc.gl, creditAccountId: acc.pbjt },
        ],
      });
      const res = await api('p_fo').post(`/api/v1/transaction-codes/${trx.fbn}/preview`, { amount: '150000' });
      expect(res.body.breakdown).toMatchObject({ base: '123967.00', total: '150000.00' });
      expect(res.body.breakdown.taxes.map((t: { amount: string }) => t.amount)).toEqual(['12397.00', '13636.00']);
    });

    it('postTransaction membuat jurnal seimbang dengan nomor otomatis', async () => {
      const posted = await prisma.$transaction((tx) =>
        postTransaction(tx, {
          propertyId: ids.p1,
          code: 'RM',
          amount: '1000000',
          date: '2026-11-20',
          description: 'Room charge 101',
          sourceModule: 'FOLIO',
          sourceId: 'F-0001',
          createdBy: ids.userId,
        }),
      );
      const j = await api().get(`/api/v1/journals/${posted.journal.id}`);
      expect(j.body).toMatchObject({ sourceModule: 'FOLIO', sourceId: 'F-0001', total: '1210000.00' });
      expect(j.body.lines.map((l: { memo: string }) => l.memo)).toEqual(['RM BASE+SERVICE+PBJT', 'RM BASE', 'RM SERVICE', 'RM PBJT']);

      await prisma.$transaction((tx) =>
        postTransaction(tx, { propertyId: ids.p1, code: 'CASH', amount: '1210000', date: '2026-11-20', description: 'Bayar tunai', sourceModule: 'FOLIO', createdBy: ids.userId }),
      );
      const tb = await api().get('/api/v1/reports/trial-balance');
      const closing = Object.fromEntries(tb.body.rows.map((r: { code: string; closing: string }) => [r.code, r.closing]));
      expect(closing).toMatchObject({ '1100': '1210000.00', '4100': '-1000000.00', '2240': '-100000.00', '2200': '-110000.00' });
      expect(closing['1200']).toBe('0.00'); // guest ledger kembali nol setelah dibayar
      expect(tb.body.balanced).toBe(true);
    });

    it('kode tidak aktif atau tidak dikenal ditolak', async () => {
      await expect(
        prisma.$transaction((tx) =>
          postTransaction(tx, { propertyId: ids.p1, code: 'XX', amount: '1', date: '2026-11-20', description: 'x', sourceModule: 'FOLIO', createdBy: ids.userId }),
        ),
      ).rejects.toMatchObject({ code: 'TRANSACTION_CODE_INVALID' });
    });
  });

  describe('perubahan tarif terjadwal', () => {
    it('tarif baru berlaku sesuai tanggal transaksi; transaksi lama tetap memakai tarif lama', async () => {
      const sched = await api().post(`/api/v1/tax-types/${tax.pbjt}/rates`, { ratePercent: '12', base: 'NET_PLUS_PREVIOUS', effectiveFrom: '2027-01-01' });
      expect(sched.status).toBe(201);
      expect(sched.body.rates.map((r: { rate: string; effectiveFrom: string; effectiveTo: string | null }) => [r.rate, r.effectiveFrom, r.effectiveTo])).toEqual([
        ['0.120000', '2027-01-01', null],
        ['0.100000', '2026-11-20', '2026-12-31'],
      ]);
      const dec = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '1000000', date: '2026-12-31' });
      expect(dec.body.breakdown.total).toBe('1210000.00');
      const jan = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '1000000', date: '2027-01-05' });
      expect(jan.body.breakdown.taxes[1]).toMatchObject({ rate: '0.12', amount: '132000.00' });
      expect(jan.body.breakdown.total).toBe('1232000.00');
    });

    it('tarif terjadwal bisa dibatalkan sebelum berlaku', async () => {
      const t = await api().get(`/api/v1/tax-types/${tax.pbjt}`);
      const future = t.body.rates[0];
      const current = t.body.rates[1];
      expect((await api().del(`/api/v1/tax-types/${tax.pbjt}/rates/${current.id}`)).body.error.code).toBe('TAX_RATE_NOT_LATEST');
      const cancel = await api().del(`/api/v1/tax-types/${tax.pbjt}/rates/${future.id}`);
      expect(cancel.status).toBe(200);
      expect(cancel.body.rates).toHaveLength(1);
      expect(cancel.body.rates[0].effectiveTo).toBeNull();
      const cur = await api().get(`/api/v1/tax-types/${tax.pbjt}`);
      expect((await api().del(`/api/v1/tax-types/${tax.pbjt}/rates/${cur.body.rates[0].id}`)).body.error.code).toBe('TAX_RATE_ALREADY_EFFECTIVE');
    });

    it('tarif tidak ada untuk tanggal sebelum tarif pertama', async () => {
      const res = await api('p_fo').post(`/api/v1/transaction-codes/${trx.rm}/preview`, { amount: '1000', date: '2026-01-01' });
      expect(res.body.error).toMatchObject({ code: 'TAX_RATE_MISSING' });
    });
  });
});
