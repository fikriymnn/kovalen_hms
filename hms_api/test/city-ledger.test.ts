/**
 * Test integrasi city ledger: profil perusahaan, akun AR, transfer CL dari folio (credit limit, hold, override),
 * void transfer, pembayaran + alokasi, credit note (approval limit), statement, void pembayaran, aging,
 * shift kasir, dan keseimbangan akun 1210 dengan saldo akun AR.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { toDbDate } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { createHotel } from './helpers/hotel.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const BD = '2026-11-20';

describe.skipIf(!databaseUrl)('city ledger (integrasi)', () => {
  let prisma: Db;
  let h: Awaited<ReturnType<typeof createHotel>>;
  const s: { companyId?: string; accountId?: string; account?: { version: number }; folioId?: string; lineId?: string; rsvVersion?: number; invoiceId?: string; paymentId?: string } = {};
  const owner = () => h.api('ar_owner');

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = buildTestApp({ prisma });
    h = await createHotel(prisma, app, { prefix: 'ar', businessDate: BD });
    await h.addUser('ar_owner', h.ids.owner);
    const rcp = await h.addRole('RCP', { folio: ['create', 'read', 'update'], city_ledger: ['read'], stay: ['read'], company: ['read'], cashier_shift: ['create', 'read'] });
    await h.addUser('ar_rcp', rcp);
    await h.api('ar_rcp').post('/api/v1/cashier-shifts', {});
    const acct = await h.addRole('ACCT', { city_ledger: ['create', 'read', 'update', 'approve'], company: ['read'] });
    await prisma.approvalLimit.create({ data: { id: newId(), roleId: acct, action: 'ar.adjust', maxAmount: '100000' } });
    await h.addUser('ar_acct', acct);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('profil perusahaan: kode unik per organisasi, cari nama', async () => {
    const c = await owner().post('/api/v1/companies', { code: 'tlkm', name: 'PT Telekomunikasi Nusantara', type: 'CORPORATE', npwp: '01.234.567.8-901.000', email: 'TRAVEL@TELNUS.EXAMPLE' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ code: 'TLKM', email: 'travel@telnus.example', arAccount: null, version: 1 });
    s.companyId = c.body.id;
    expect((await owner().post('/api/v1/companies', { code: 'TLKM', name: 'Lain' })).body.error.code).toBe('DUPLICATE_VALUE');
    expect((await owner().get('/api/v1/companies?q=nusantara')).body).toHaveLength(1);
    const u = await owner().patch(`/api/v1/companies/${s.companyId}`, { version: 1, contactName: 'Rina' });
    expect(u.body).toMatchObject({ contactName: 'Rina', version: 2 });
    expect((await h.api('ar_rcp').post('/api/v1/companies', { code: 'X', name: 'X' })).status).toBe(403);
  });

  it('akun city ledger: satu per perusahaan per hotel', async () => {
    const a = await owner().post('/api/v1/ar/accounts', { companyId: s.companyId, creditLimit: '1000000', termDays: 30 });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ code: 'TLKM', creditLimit: '1000000.00', balance: '0.00', available: '1000000.00', company: { code: 'TLKM' } });
    s.accountId = a.body.id;
    s.account = a.body;
    expect((await owner().post('/api/v1/ar/accounts', { companyId: s.companyId })).body.error.code).toBe('AR_ACCOUNT_EXISTS');
    expect((await owner().get(`/api/v1/companies/${s.companyId}`)).body.arAccount).toMatchObject({ id: s.accountId, termDays: 30 });
  });

  it('tamu in-house dengan tagihan kamar 1.210.000', async () => {
    expect((await owner().post('/api/v1/cashier-shifts', {})).status).toBe(201);
    const w = await owner().post('/api/v1/stays/walk-in', {
      guest: { fullName: 'Rina Tamu', idType: 'KTP', idNumber: '3273000011112222' },
      rooms: [{ roomTypeId: h.ids.dlx, ratePlanId: h.ids.ratePlan, arrivalDate: BD, departureDate: '2026-11-21', roomId: h.rooms['201'] }],
    });
    expect(w.status).toBe(201);
    s.rsvVersion = w.body.version;
    s.lineId = w.body.rooms[0].id;
    s.folioId = (await owner().get(`/api/v1/folios?reservationId=${w.body.id}`)).body[0].id;
    const c = await owner().post(`/api/v1/folios/${s.folioId}/charges`, { transactionCodeId: h.trx.RM, amount: '1000000' });
    expect(c.body.totals.balance).toBe('1210000.00');
  });

  it('transfer CL: wajib akun, credit hold, credit limit, override butuh approve', async () => {
    const pay = (who: string, extra: object = {}) => h.api(who).post(`/api/v1/folios/${s.folioId}/payments`, { transactionCodeId: h.trx.CL, amount: '1210000', ...extra });
    expect((await pay('ar_owner')).body.error.code).toBe('AR_ACCOUNT_REQUIRED');

    const hold = await owner().patch(`/api/v1/ar/accounts/${s.accountId}`, { version: s.account!.version, creditHold: true });
    expect((await pay('ar_owner', { arAccountId: s.accountId })).body.error.code).toBe('AR_ACCOUNT_ON_HOLD');
    s.account = (await owner().patch(`/api/v1/ar/accounts/${s.accountId}`, { version: hold.body.version, creditHold: false })).body;

    const over = await pay('ar_owner', { arAccountId: s.accountId });
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({ code: 'AR_CREDIT_LIMIT_EXCEEDED', details: { available: '1000000.00' } });
    expect((await pay('ar_rcp', { arAccountId: s.accountId, overrideCreditLimit: true })).status).toBe(403);

    const ok = await pay('ar_owner', { arAccountId: s.accountId, overrideCreditLimit: true });
    expect(ok.status).toBe(201);
    expect(ok.body.totals.balance).toBe('0.00');
    const line = ok.body.lines.find((l: { code: string }) => l.code === 'CL');
    expect(line.arInvoice.number).toMatch(/^AR\//);
    s.invoiceId = line.arInvoice.id;
    const audit = await prisma.auditLog.findFirst({ where: { action: 'ar.credit_override', entityId: s.accountId } });
    expect(audit?.category).toBe('APPROVAL');

    const acc = (await owner().get(`/api/v1/ar/accounts/${s.accountId}`)).body;
    expect(acc).toMatchObject({ outstanding: '1210000.00', balance: '1210000.00', available: '-210000.00', openInvoices: 1 });
    const inv = (await owner().get(`/api/v1/ar/invoices/${s.invoiceId}`)).body;
    expect(inv).toMatchObject({ status: 'OPEN', amount: '1210000.00', invoiceDate: BD, dueDate: '2026-12-20', folio: { id: s.folioId } });
    expect(inv.folioLines).toEqual([expect.objectContaining({ code: 'RM', amount: '1210000.00' })]);
    expect(await h.glBalance('cl')).toBe(1210000);
  });

  it('void transfer CL: invoice ikut void; transfer ulang setelah limit dinaikkan', async () => {
    const f = (await owner().get(`/api/v1/folios/${s.folioId}`)).body;
    const cl = f.lines.find((l: { code: string; voidOfId: string | null }) => l.code === 'CL' && !l.voidOfId);
    const v = await owner().post(`/api/v1/folio-lines/${cl.id}/void`, { reason: 'salah akun' });
    expect(v.status).toBe(200);
    expect((await prisma.arInvoice.findUniqueOrThrow({ where: { id: s.invoiceId! } })).status).toBe('VOID');
    expect(await h.glBalance('cl')).toBe(0);

    s.account = (await owner().patch(`/api/v1/ar/accounts/${s.accountId}`, { version: s.account!.version, creditLimit: '5000000' })).body;
    const ok = await h.api('ar_rcp').post(`/api/v1/folios/${s.folioId}/payments`, { transactionCodeId: h.trx.CL, amount: '1210000', arAccountId: s.accountId });
    expect(ok.status).toBe(201);
    type Line = { arInvoice: { id: string } | null; voidOfId: string | null; voidedBy: string | null; code: string };
    s.invoiceId = (ok.body.lines as Line[]).find((l) => l.code === 'CL' && !l.voidOfId && !l.voidedBy)!.arInvoice!.id;
    const list = (await owner().get(`/api/v1/ar/invoices?arAccountId=${s.accountId}`)).body;
    expect(list.items.map((i: { status: string }) => i.status).sort()).toEqual(['OPEN', 'VOID']);
  });

  it('pembayaran AR + alokasi; void transfer CL yang sudah dilunasi sebagian ditolak', async () => {
    const tooMuch = await h.api('ar_acct').post('/api/v1/ar/payments', { arAccountId: s.accountId, transactionCodeId: h.trx.ARTRF, amount: '2000000', allocations: [{ invoiceId: s.invoiceId, amount: '1500000' }] });
    expect(tooMuch.body.error.code).toBe('AR_ALLOCATION_EXCEEDS_INVOICE');
    expect((await h.api('ar_acct').post('/api/v1/ar/payments', { arAccountId: s.accountId, transactionCodeId: h.trx.CL, amount: '1000' })).body.error.code).toBe('AR_PAYMENT_CODE_INVALID');

    const p = await h.api('ar_acct').post('/api/v1/ar/payments', {
      arAccountId: s.accountId,
      transactionCodeId: h.trx.ARTRF,
      amount: '1000000',
      reference: 'TRF BCA 1120',
      allocations: [{ invoiceId: s.invoiceId, amount: '700000' }],
    });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ number: expect.stringMatching(/^RCP\//), allocatedAmount: '700000.00', unappliedAmount: '300000.00', voided: false });
    s.paymentId = p.body.id;
    expect((await owner().get(`/api/v1/ar/accounts/${s.accountId}`)).body).toMatchObject({ outstanding: '510000.00', unapplied: '300000.00', balance: '210000.00' });

    const more = await h.api('ar_acct').post(`/api/v1/ar/payments/${s.paymentId}/allocations`, { allocations: [{ invoiceId: s.invoiceId, amount: '400000' }] });
    expect(more.body.error.code).toBe('AR_ALLOCATION_EXCEEDS_PAYMENT');
    const rest = await h.api('ar_acct').post(`/api/v1/ar/payments/${s.paymentId}/allocations`, { allocations: [{ invoiceId: s.invoiceId, amount: '300000' }] });
    expect(rest.body).toMatchObject({ allocatedAmount: '1000000.00', unappliedAmount: '0.00' });
    expect(rest.body.allocations).toHaveLength(2);

    const f = (await owner().get(`/api/v1/folios/${s.folioId}`)).body;
    const cl = f.lines.find((l: { id: string; arInvoice: { id: string } | null }) => l.arInvoice?.id === s.invoiceId);
    expect((await owner().post(`/api/v1/folio-lines/${cl.id}/void`, { reason: 'coba' })).body.error.code).toBe('AR_INVOICE_SETTLED');
    expect(await h.glBalance('cl')).toBe(210000);
  });

  it('check-out setelah transfer CL', async () => {
    const out = await owner().post(`/api/v1/stays/${s.lineId}/check-out`, { version: s.rsvVersion });
    expect(out.status).toBe(200);
  });

  it('credit note: dibatasi ar.adjust; melunasi invoice', async () => {
    const limited = await h.api('ar_acct').post('/api/v1/ar/credit-notes', { invoiceId: s.invoiceId, transactionCodeId: h.trx.ARADJ, amount: '210000', reason: 'potongan kontrak' });
    expect(limited.body.error).toMatchObject({ code: 'AR_ADJUST_LIMIT_EXCEEDED', details: { limit: '100000.00' } });
    const wrongCode = await owner().post('/api/v1/ar/credit-notes', { invoiceId: s.invoiceId, transactionCodeId: h.trx.ARTRF, amount: '1000', reason: 'salah kode' });
    expect(wrongCode.body.error.code).toBe('AR_ADJUSTMENT_CODE_INVALID');
    const n = await owner().post('/api/v1/ar/credit-notes', { invoiceId: s.invoiceId, transactionCodeId: h.trx.ARADJ, amount: '210000', reason: 'potongan kontrak' });
    expect(n.status).toBe(201);
    expect(n.body.number).toMatch(/^CN\//);
    const inv = (await owner().get(`/api/v1/ar/invoices/${s.invoiceId}`)).body;
    expect(inv).toMatchObject({ status: 'PAID', settledAmount: '1210000.00', openAmount: '0.00' });
    expect(inv.settlements.map((x: { kind: string }) => x.kind)).toEqual(['PAYMENT', 'PAYMENT', 'CREDIT_NOTE']);
    expect((await owner().get(`/api/v1/ar/accounts/${s.accountId}`)).body).toMatchObject({ balance: '0.00', openInvoices: 0 });
    expect(await h.glBalance('cl')).toBe(0);
    expect(await h.glBalance('allowance')).toBe(210000);
  });

  it('void pembayaran AR: jurnal pembalik, invoice kembali OPEN, statement mencatat keduanya', async () => {
    expect((await h.api('ar_rcp').post(`/api/v1/ar/payments/${s.paymentId}/void`, { reason: 'transfer ditolak' })).status).toBe(403);
    const v = await h.api('ar_acct').post(`/api/v1/ar/payments/${s.paymentId}/void`, { reason: 'transfer ditolak' });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ voided: true, voidDate: BD, allocatedAmount: '0.00', unappliedAmount: '0.00' });
    expect((await h.api('ar_acct').post(`/api/v1/ar/payments/${s.paymentId}/void`, { reason: 'lagi' })).body.error.code).toBe('AR_PAYMENT_VOIDED');
    const inv = (await owner().get(`/api/v1/ar/invoices/${s.invoiceId}`)).body;
    expect(inv).toMatchObject({ status: 'OPEN', settledAmount: '210000.00', openAmount: '1000000.00' });
    expect(await h.glBalance('cl')).toBe(1000000);

    const st = (await owner().get(`/api/v1/ar/accounts/${s.accountId}/statement?from=2026-11-01&to=2026-11-30`)).body;
    expect(st.opening).toBe('0.00');
    expect(st.rows.map((r: { kind: string }) => r.kind)).toEqual(['INVOICE', 'PAYMENT', 'CREDIT_NOTE', 'PAYMENT_VOID']);
    expect(st.closing).toBe('1000000.00');
    const later = (await owner().get(`/api/v1/ar/accounts/${s.accountId}/statement?from=2026-12-01&to=2026-12-31`)).body;
    expect(later).toMatchObject({ opening: '1000000.00', rows: [], closing: '1000000.00' });
    expect((await owner().get(`/api/v1/ar/accounts/${s.accountId}/statement?from=2026-12-01&to=2026-11-01`)).body.error.code).toBe('DATE_RANGE_INVALID');
  });

  it('aging menurut jatuh tempo', async () => {
    let aging = (await owner().get('/api/v1/ar/aging')).body;
    expect(aging.asOf).toBe(BD);
    expect(aging.rows).toEqual([expect.objectContaining({ current: '1000000.00', d31to60: '0.00', balance: '1000000.00' })]);
    await prisma.arInvoice.update({ where: { id: s.invoiceId! }, data: { invoiceDate: toDbDate('2026-09-01'), dueDate: toDbDate('2026-10-01') } });
    aging = (await owner().get('/api/v1/ar/aging')).body;
    expect(aging.rows[0]).toMatchObject({ current: '0.00', d31to60: '1000000.00' });
    expect(aging.totals.outstanding).toBe('1000000.00');
    expect((await owner().get('/api/v1/ar/invoices?overdue=true')).body.items[0]).toMatchObject({ id: s.invoiceId, daysOverdue: 50 });
  });

  it('pelunasan tunai tercatat di shift kasir; tanpa shift ditolak', async () => {
    const noShift = await h.api('ar_acct').post('/api/v1/ar/payments', { arAccountId: s.accountId, transactionCodeId: h.trx.ARCASH, amount: '100000' });
    expect(noShift.body.error.code).toBe('SHIFT_REQUIRED');
    const cash = await owner().post('/api/v1/ar/payments', { arAccountId: s.accountId, transactionCodeId: h.trx.ARCASH, amount: '100000', allocations: [{ invoiceId: s.invoiceId, amount: '100000' }] });
    expect(cash.status).toBe(201);
    const shift = (await owner().get('/api/v1/cashier-shifts/current')).body.shift;
    expect(shift.summary).toEqual(expect.arrayContaining([{ code: 'ARCASH', isCash: true, count: 1, amount: '100000.00' }]));
  });

  it('akun 1210 = total saldo akun AR', async () => {
    const accounts = (await owner().get('/api/v1/ar/accounts')).body as { balance: string }[];
    const total = accounts.reduce((sum, a) => sum + Number(a.balance), 0);
    expect(await h.glBalance('cl')).toBe(total);
    expect(total).toBe(900000);
  });

  it('pengaman database: alokasi append-only, invoice tidak bisa dihapus', async () => {
    const alloc = await prisma.arAllocation.findFirstOrThrow({ where: { invoiceId: s.invoiceId! } });
    await expect(prisma.arAllocation.delete({ where: { id: alloc.id } })).rejects.toThrow();
    await expect(prisma.arInvoice.delete({ where: { id: s.invoiceId! } })).rejects.toThrow();
    await expect(prisma.arInvoice.update({ where: { id: s.invoiceId! }, data: { settledAmount: '99999999' } })).rejects.toThrow();
  });
});
