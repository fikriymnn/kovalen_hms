/**
 * Test integrasi langkah 1.3b: billing ke perusahaan (folio perusahaan + routing otomatis saat check-in),
 * routing manual (kamar lain, kode tertentu, folio tujuan tertutup), billing grup ke master folio,
 * rate kontrak (restricted) dan folio denda batal.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { createHotel } from './helpers/hotel.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const BD = '2026-11-25';
const DEP = '2026-11-27';

type FolioLine = { code: string; description: string; amount: string };
type Folio = { id: string; number: string; name: string; type: string; lines: FolioLine[]; totals: { balance: string }; version: number };

describe.skipIf(!databaseUrl)('routing, rate kontrak, folio denda (integrasi)', () => {
  let prisma: Db;
  let h: Awaited<ReturnType<typeof createHotel>>;
  const s: { companyId?: string; corp?: string; rsv?: { id: string; version: number; rooms: { id: string }[] }; companyFolio?: string; guestFolio?: string; other?: { lineId: string; folio: string; version: number } } = {};
  const api = () => h.api('route_owner');
  const line = (over: Record<string, unknown> = {}) => ({ roomTypeId: h.ids.std, ratePlanId: h.ids.ratePlan, arrivalDate: BD, departureDate: DEP, adults: 1, ...over });
  const folio = async (id: string) => (await api().get(`/api/v1/folios/${id}`)).body as Folio;

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = buildTestApp({ prisma });
    h = await createHotel(prisma, app, { prefix: 'rte', businessDate: BD, rooms: { STD: 6, DLX: 1 } });
    await h.addUser('route_owner', h.ids.owner);
    await api().post('/api/v1/cashier-shifts', {});
    s.companyId = (await api().post('/api/v1/companies', { code: 'ACME', name: 'PT Acme' })).body.id;
    s.corp = newId();
    await prisma.ratePlan.create({
      data: { id: s.corp, propertyId: h.ids.property, code: 'CORP', name: { id: 'Korporat' }, transactionCodeId: h.trx.RM!, restricted: true, prices: { create: [{ roomTypeId: h.ids.std, weekdayAmount: '400000' }] } },
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('rate kontrak: tanpa perusahaan / tanpa kontrak / kontrak kedaluwarsa ditolak', async () => {
    const quote = (body: object) => api().post('/api/v1/reservations/quote', body);
    expect((await quote({ rooms: [line({ ratePlanId: s.corp })] })).body.error).toMatchObject({ code: 'RATE_PLAN_RESTRICTED' });
    expect((await quote({ companyId: s.companyId, rooms: [line({ ratePlanId: s.corp })] })).body.error.code).toBe('RATE_PLAN_RESTRICTED');

    const company = (await api().get(`/api/v1/companies/${s.companyId}`)).body;
    const expired = await h.api('route_owner').put(`/api/v1/companies/${s.companyId}/rate-plans`, { version: company.version, ratePlans: [{ ratePlanId: s.corp, validTo: '2026-11-25' }] });
    expect(expired.body).toEqual([expect.objectContaining({ code: 'CORP', restricted: true, validFrom: null, validTo: '2026-11-25' })]);
    expect((await quote({ companyId: s.companyId, rooms: [line({ ratePlanId: s.corp })] })).body.error.code).toBe('RATE_PLAN_RESTRICTED');

    await api().put(`/api/v1/companies/${s.companyId}/rate-plans`, { version: company.version + 1, ratePlans: [{ ratePlanId: s.corp, validFrom: '2026-11-01', validTo: '2026-12-31' }] });
    const ok = await quote({ companyId: s.companyId, rooms: [line({ ratePlanId: s.corp })] });
    expect(ok.status).toBe(200);
    expect(ok.body.lines[0].nights[0].amount).toBe('400000.00');
    expect((await api().put(`/api/v1/companies/${s.companyId}/rate-plans`, { version: 1, ratePlans: [] })).body.error.code).toBe('VERSION_CONFLICT');
  });

  it('billing ke perusahaan: wajib perusahaan; check-in membuat folio perusahaan + routing kamar', async () => {
    const noCompany = await api().post('/api/v1/reservations', { guest: { fullName: 'Tanpa PT' }, billing: 'ROOM_TO_COMPANY', rooms: [line()] });
    expect(noCompany.body.error.code).toBe('BILLING_COMPANY_REQUIRED');

    const r = await api().post('/api/v1/reservations', {
      guest: { fullName: 'Rudi Acme', idType: 'KTP', idNumber: '3273000099990001' },
      companyId: s.companyId,
      billing: 'ROOM_TO_COMPANY',
      rooms: [line({ ratePlanId: s.corp, roomId: h.rooms['101'] })],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ billing: 'ROOM_TO_COMPANY', company: { id: s.companyId }, penaltyFolio: null });
    const ci = await api().post(`/api/v1/reservations/${r.body.id}/check-in`, { version: r.body.version });
    expect(ci.status).toBe(200);
    s.rsv = ci.body;
    const folios = (await api().get(`/api/v1/folios?reservationId=${r.body.id}`)).body as { id: string; name: string }[];
    expect(folios.map((f) => f.name)).toEqual(['Rudi Acme', 'PT Acme']);
    s.guestFolio = folios[0]!.id;
    s.companyFolio = folios[1]!.id;
    const routes = (await api().get(`/api/v1/stays/${s.rsv!.rooms[0]!.id}/routes`)).body;
    expect(routes).toEqual([expect.objectContaining({ scope: 'ROOM', target: expect.objectContaining({ id: s.companyFolio, name: 'PT Acme', room: '101' }) })]);
  });

  it('posting: kamar ke folio perusahaan, laundry tetap di folio tamu; room charge ikut routing', async () => {
    const rm = await api().post(`/api/v1/folios/${s.guestFolio}/charges`, { transactionCodeId: h.trx.RM, amount: '100000' });
    expect(rm.status).toBe(201);
    expect(rm.body).toMatchObject({ id: s.companyFolio });
    expect(rm.body.lines.at(-1).description).toMatch(/^Kamar 101 · /);
    const ldy = await api().post(`/api/v1/folios/${s.guestFolio}/charges`, { transactionCodeId: h.trx.LDY, amount: '50000' });
    expect(ldy.body).toMatchObject({ id: s.guestFolio, totals: { balance: '50000.00' } });

    const charges = await api().post('/api/v1/stays/room-charges');
    expect(charges.body).toMatchObject({ posted: 1 });
    const company = await folio(s.companyFolio!);
    expect(company.lines.map((l) => l.code)).toEqual(['RM', 'RM']);
    expect(company.totals.balance).toBe('605000.00'); // 121.000 + 400.000 × 1,21
  });

  it('routing manual: semua tagihan ke kamar lain, lalu kode tertentu; folio tujuan tertutup diabaikan', async () => {
    const o = await api().post('/api/v1/stays/walk-in', {
      guest: { fullName: 'Tamu 102', idType: 'KTP', idNumber: '3273000099990002' },
      rooms: [line({ roomId: h.rooms['102'], departureDate: '2026-11-26' })],
    });
    expect(o.status).toBe(201);
    const otherFolio = (await api().get(`/api/v1/folios?reservationId=${o.body.id}`)).body[0].id;
    s.other = { lineId: o.body.rooms[0].id, folio: otherFolio, version: o.body.version };

    // kamar 102 menanggung semua tagihan kamar 101 kecuali yang sudah di-route ke perusahaan (urutan = prioritas)
    const lineId = s.rsv!.rooms[0]!.id;
    const current = (await api().get(`/api/v1/reservations/${s.rsv!.id}`)).body;
    const put = await api().put(`/api/v1/stays/${lineId}/routes`, {
      version: current.version,
      routes: [
        { targetFolioId: s.companyFolio, scope: 'ROOM' },
        { targetFolioId: otherFolio, scope: 'CODES', transactionCodeIds: [h.trx.LDY] },
      ],
    });
    expect(put.status).toBe(200);
    expect(put.body.map((r: { scope: string }) => r.scope)).toEqual(['ROOM', 'CODES']);
    expect(put.body[1].transactionCodes).toEqual([{ id: h.trx.LDY, code: 'LDY' }]);
    expect((await prisma.folioRoute.count({ where: { reservationRoomId: lineId, isActive: false } })).valueOf()).toBe(1);

    const ldy = await api().post(`/api/v1/folios/${s.guestFolio}/charges`, { transactionCodeId: h.trx.LDY, amount: '20000' });
    expect(ldy.body).toMatchObject({ id: otherFolio });
    expect(ldy.body.lines.at(-1).description).toMatch(/^Kamar 101 · /);
    expect((await api().put(`/api/v1/stays/${lineId}/routes`, { version: current.version, routes: [] })).body.error.code).toBe('VERSION_CONFLICT');
    const bad = await api().put(`/api/v1/stays/${lineId}/routes`, { version: current.version + 1, routes: [{ targetFolioId: otherFolio, scope: 'CODES' }] });
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');

    // kamar 102 check-out: folionya tertutup → tagihan laundry kembali ke folio tamu 101
    await api().post(`/api/v1/folios/${otherFolio}/payments`, { transactionCodeId: h.trx.CASH, amount: String(Number((await folio(otherFolio)).totals.balance)) });
    const rsv102 = (await api().get(`/api/v1/reservations/${o.body.id}`)).body;
    expect((await api().post(`/api/v1/stays/${s.other.lineId}/check-out`, { version: rsv102.version })).status).toBe(200);
    const back = await api().post(`/api/v1/folios/${s.guestFolio}/charges`, { transactionCodeId: h.trx.LDY, amount: '10000' });
    expect(back.body).toMatchObject({ id: s.guestFolio });
  });

  it('billing grup ke master folio: master dibuat otomatis saat check-in, tagihan kamar di-route', async () => {
    const g = await api().post('/api/v1/groups', {
      name: 'Rombongan Acme',
      companyId: s.companyId,
      billing: 'ALL_TO_MASTER',
      arrivalDate: BD,
      departureDate: DEP,
      cutOffDate: BD,
      ratePlanId: s.corp,
      blocks: [{ roomTypeId: h.ids.std, date: BD, rooms: 1 }],
    });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ billing: 'ALL_TO_MASTER', masterFolio: null });
    const r = await api().post('/api/v1/reservations', { guest: { fullName: 'Peserta', idType: 'KTP', idNumber: '3273000099990003' }, groupId: g.body.id, rooms: [line({ ratePlanId: s.corp, roomId: h.rooms['103'] })] });
    expect(r.status).toBe(201);
    expect((await api().post(`/api/v1/reservations/${r.body.id}/check-in`, { version: r.body.version })).status).toBe(200);
    const master = (await api().get(`/api/v1/groups/${g.body.id}`)).body.masterFolio;
    expect(master).toMatchObject({ status: 'OPEN', balance: '0.00' });
    const guestFolio = (await api().get(`/api/v1/folios?reservationId=${r.body.id}`)).body[0].id;
    const ldy = await api().post(`/api/v1/folios/${guestFolio}/charges`, { transactionCodeId: h.trx.LDY, amount: '30000' });
    expect(ldy.body).toMatchObject({ id: master.id, type: 'MASTER' });

    const noContract = await api().post('/api/v1/groups', { name: 'Tanpa kontrak', arrivalDate: BD, departureDate: DEP, cutOffDate: BD, ratePlanId: s.corp });
    expect(noContract.body.error.code).toBe('RATE_PLAN_RESTRICTED');
  });

  it('folio denda: charge sebesar denda, deposit dipakai; sekali per reservasi', async () => {
    const r = await api().post('/api/v1/reservations', { guest: { fullName: 'Batal Mendadak' }, rooms: [line({ adults: 1 })] });
    const dep = await api().post(`/api/v1/reservations/${r.body.id}/deposits`, { version: r.body.version, transactionCodeId: h.trx.DEPTRF, amount: '200000' });
    expect(dep.status).toBe(201);
    expect((await api().post(`/api/v1/reservations/${r.body.id}/penalty-folio`)).body.error.code).toBe('RESERVATION_STATUS_INVALID');
    const c = await api().post(`/api/v1/reservations/${r.body.id}/cancel`, { version: dep.body.version, reason: 'batal hari H' });
    expect(c.body.cancelPenalty).toBe('605000.00'); // malam pertama 500.000 × 1,21

    const p = await api().post(`/api/v1/reservations/${r.body.id}/penalty-folio`);
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ type: 'NON_GUEST', name: 'Batal Mendadak', reservationId: r.body.id, totals: { charges: '605000.00', balance: '405000.00' } });
    expect(p.body.lines.map((l: FolioLine) => l.code)).toEqual(['RMNS', 'DEPAPP']);
    expect((await api().post(`/api/v1/reservations/${r.body.id}/penalty-folio`)).body.error.code).toBe('PENALTY_FOLIO_EXISTS');
    expect((await api().get(`/api/v1/reservations/${r.body.id}`)).body.penaltyFolio).toMatchObject({ id: p.body.id, balance: '405000.00' });

    // lunas → folio bisa ditutup dengan nomor invoice
    await api().post(`/api/v1/folios/${p.body.id}/payments`, { transactionCodeId: h.trx.CASH, amount: '405000' });
    const closed = await api().post(`/api/v1/folios/${p.body.id}/close`, { version: p.body.version });
    expect(closed.body).toMatchObject({ status: 'CLOSED', invoiceNumber: expect.any(String) });

    const free = await api().post('/api/v1/reservations', { guest: { fullName: 'Batal Jauh Hari' }, rooms: [line({ arrivalDate: '2026-12-10', departureDate: '2026-12-11' })] });
    await api().post(`/api/v1/reservations/${free.body.id}/cancel`, { version: free.body.version, reason: 'ganti jadwal' });
    expect((await api().post(`/api/v1/reservations/${free.body.id}/penalty-folio`)).body.error.code).toBe('PENALTY_NONE');
  });
});
