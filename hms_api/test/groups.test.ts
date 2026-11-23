/**
 * Test integrasi grup: block menahan inventori umum, cek ketersediaan block, rooming list (harga block,
 * profil tamu dicocokkan), pick-up, cut-off melepas block, master folio, batal grup.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { createHotel } from './helpers/hotel.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const BD = '2026-12-01';
const ARR = '2026-12-05';
const DEP = '2026-12-07';

describe.skipIf(!databaseUrl)('grup (integrasi)', () => {
  let prisma: Db;
  let h: Awaited<ReturnType<typeof createHotel>>;
  const s: { companyId?: string; groupId?: string; version?: number; masterId?: string; reservationIds?: string[] } = {};
  const owner = () => h.api('grp_owner');
  const blocks = (rooms: number, rate: string | null = '400000') => [ARR, '2026-12-06'].map((date) => ({ roomTypeId: h.ids.std, date, rooms, rate }));
  const stdAvailability = async () => {
    const a = (await owner().get(`/api/v1/availability?from=${ARR}&to=${DEP}`)).body;
    return a.roomTypes.find((t: { code: string }) => t.code === 'STD').nights as { date: string; booked: number; held: number; ooo: number; available: number }[];
  };

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = buildTestApp({ prisma });
    h = await createHotel(prisma, app, { prefix: 'grp', businessDate: BD, rooms: { STD: 4, DLX: 1 } });
    await h.addUser('grp_owner', h.ids.owner);
    const sales = await h.addRole('SALES', { group: ['create', 'read', 'update'], reservation: ['create', 'read'], rate_plan: ['read'] });
    await h.addUser('grp_sales', sales);
    await prisma.guest.create({ data: { id: '01a2b000-0000-7000-8000-000000000001', organizationId: h.ids.org, fullName: 'Tamu Lama', phone: '081200000001' } });
    s.companyId = (await owner().post('/api/v1/companies', { code: 'BJB', name: 'Bandung Jaya Tour', type: 'TRAVEL_AGENT' })).body.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('buat grup: validasi tanggal, block di luar tanggal, block melebihi kapasitas', async () => {
    const base = { name: 'Rombongan Seminar', companyId: s.companyId, arrivalDate: ARR, departureDate: DEP, cutOffDate: '2026-12-03', ratePlanId: h.ids.ratePlan };
    expect((await owner().post('/api/v1/groups', { ...base, cutOffDate: '2026-12-06' })).body.error.code).toBe('GROUP_CUTOFF_INVALID');
    expect((await owner().post('/api/v1/groups', { ...base, blocks: [{ roomTypeId: h.ids.std, date: DEP, rooms: 1 }] })).body.error.code).toBe('GROUP_BLOCK_OUTSIDE_DATES');
    expect((await owner().post('/api/v1/groups', { ...base, blocks: blocks(5) })).body.error.code).toBe('NO_AVAILABILITY');

    const g = await h.api('grp_sales').post('/api/v1/groups', { ...base, blocks: [...blocks(3), { roomTypeId: h.ids.dlx, date: ARR, rooms: 0 }] });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ number: expect.stringMatching(/^GRP\//), status: 'TENTATIVE', company: { code: 'BJB' }, blockedRoomNights: 6, pickedUpRoomNights: 0, released: false, masterFolio: null });
    expect(g.body.blocks).toEqual([
      { roomTypeId: h.ids.std, roomTypeCode: 'STD', date: ARR, rooms: 3, rate: '400000.00', pickup: 0 },
      { roomTypeId: h.ids.std, roomTypeCode: 'STD', date: '2026-12-06', rooms: 3, rate: '400000.00', pickup: 0 },
    ]);
    s.groupId = g.body.id;
    s.version = g.body.version;
  });

  it('block menahan inventori umum sampai cut-off', async () => {
    expect(await stdAvailability()).toEqual([
      { date: ARR, booked: 0, held: 3, ooo: 0, available: 1 },
      { date: '2026-12-06', booked: 0, held: 3, ooo: 0, available: 1 },
    ]);
    const line = { roomTypeId: h.ids.std, ratePlanId: h.ids.ratePlan, arrivalDate: ARR, departureDate: DEP };
    const two = await owner().post('/api/v1/reservations', { guest: { fullName: 'Tamu Umum' }, rooms: [line, line] });
    expect(two.body.error.code).toBe('NO_AVAILABILITY');
    const one = await owner().post('/api/v1/reservations', { guest: { fullName: 'Tamu Umum' }, rooms: [line] });
    expect(one.status).toBe(201);
    expect(one.body.group).toBeNull();
  });

  it('rooming list: semua atau tidak sama sekali; harga block; profil tamu dicocokkan', async () => {
    const unknown = await owner().post(`/api/v1/groups/${s.groupId}/rooming-list`, { rows: [{ guestName: 'A', roomTypeCode: 'STD' }, { guestName: 'B', roomTypeCode: 'XXX' }] });
    expect(unknown.body.error).toMatchObject({ code: 'ROOMING_ROOM_TYPE_UNKNOWN', details: { row: 2 } });

    const r = await h.api('grp_sales').post(`/api/v1/groups/${s.groupId}/rooming-list`, {
      rows: [
        { guestName: 'Tamu Lama', phone: '0812-0000-0001', roomTypeCode: 'std', adults: 2 },
        { guestName: 'Sari Peserta', roomTypeCode: 'STD' },
        { guestName: 'Dodi Peserta', email: 'dodi@example.com', roomTypeCode: 'STD', departureDate: '2026-12-06' },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(3);
    s.reservationIds = r.body.reservations.map((x: { id: string }) => x.id);

    const first = (await owner().get(`/api/v1/reservations/${s.reservationIds![0]}`)).body;
    expect(first).toMatchObject({ status: 'TENTATIVE', source: 'TRAVEL_AGENT', guest: { fullName: 'Tamu Lama' }, company: { code: 'BJB' }, group: { id: s.groupId } });
    expect(first.rooms[0].nights).toEqual([
      { date: ARR, amount: '400000.00' },
      { date: '2026-12-06', amount: '400000.00' },
    ]);
    expect(await prisma.guest.count({ where: { organizationId: h.ids.org, fullName: 'Tamu Lama' } })).toBe(1);

    const g = (await owner().get(`/api/v1/groups/${s.groupId}`)).body;
    expect(g.blocks.map((b: { pickup: number }) => b.pickup)).toEqual([3, 2]);
    expect(g).toMatchObject({ pickedUpRoomNights: 5, reservations: { TENTATIVE: 3 } });
    s.version = g.version;
    expect(await stdAvailability()).toEqual([
      { date: ARR, booked: 4, held: 0, ooo: 0, available: 0 },
      { date: '2026-12-06', booked: 3, held: 1, ooo: 0, available: 0 },
    ]);
    expect((await owner().get(`/api/v1/reservations?groupId=${s.groupId}`)).body.total).toBe(3);

    // malam 6 masih ada sisa block 1: reservasi grup boleh, reservasi umum tidak
    const extra = { roomTypeId: h.ids.std, ratePlanId: h.ids.ratePlan, arrivalDate: '2026-12-06', departureDate: DEP };
    expect((await owner().post('/api/v1/reservations', { guest: { fullName: 'Umum 2' }, rooms: [extra] })).body.error.code).toBe('NO_AVAILABILITY');
    const late = await owner().post('/api/v1/reservations', { guest: { fullName: 'Peserta Susulan' }, groupId: s.groupId, rooms: [extra] });
    expect(late.status).toBe(201);
    expect(late.body).toMatchObject({ group: { id: s.groupId }, company: { code: 'BJB' } });
    s.reservationIds!.push(late.body.id);
    expect((await owner().post(`/api/v1/groups/${s.groupId}/rooming-list`, { rows: [{ guestName: 'Kelebihan', roomTypeCode: 'STD' }] })).body.error.code).toBe('NO_AVAILABILITY');
  });

  it('ubah block: penambahan dicek ketersediaan, pengurangan selalu boleh', async () => {
    const add = await owner().put(`/api/v1/groups/${s.groupId}/blocks`, { version: s.version, blocks: [...blocks(3), { roomTypeId: h.ids.dlx, date: ARR, rooms: 2 }] });
    expect(add.body.error).toMatchObject({ code: 'NO_AVAILABILITY', details: { roomTypeId: h.ids.dlx } });
    const less = await owner().put(`/api/v1/groups/${s.groupId}/blocks`, { version: s.version, blocks: blocks(2, null) });
    expect(less.status).toBe(200);
    expect(less.body.blocks.map((b: { rooms: number; rate: string | null }) => [b.rooms, b.rate])).toEqual([
      [2, null],
      [2, null],
    ]);
    s.version = less.body.version;
    expect((await owner().put(`/api/v1/groups/${s.groupId}/blocks`, { version: 1, blocks: [] })).body.error.code).toBe('VERSION_CONFLICT');
  });

  it('ubah header: DEFINITE; tanggal baru harus mencakup block', async () => {
    const bad = await owner().patch(`/api/v1/groups/${s.groupId}`, { version: s.version, arrivalDate: '2026-12-06', cutOffDate: '2026-12-04' });
    expect(bad.body.error.code).toBe('GROUP_BLOCK_OUTSIDE_DATES');
    const ok = await owner().patch(`/api/v1/groups/${s.groupId}`, { version: s.version, status: 'DEFINITE', contactName: 'Andi' });
    expect(ok.body).toMatchObject({ status: 'DEFINITE', contactName: 'Andi' });
    s.version = ok.body.version;
  });

  it('cut-off yang sudah lewat: block tidak menahan kamar', async () => {
    const g = await owner().post('/api/v1/groups', {
      name: 'Grup Lepas',
      arrivalDate: ARR,
      departureDate: '2026-12-06',
      cutOffDate: '2026-11-30',
      ratePlanId: h.ids.ratePlan,
      blocks: [{ roomTypeId: h.ids.dlx, date: ARR, rooms: 1 }],
    });
    expect(g.status).toBe(201);
    expect(g.body.released).toBe(true);
    const a = (await owner().get(`/api/v1/availability?from=${ARR}&to=2026-12-06`)).body;
    expect(a.roomTypes.find((t: { code: string }) => t.code === 'DLX').nights[0]).toMatchObject({ held: 0, available: 1 });
  });

  it('master folio: satu per grup, ditutup bila saldo nol', async () => {
    const m = await owner().post(`/api/v1/groups/${s.groupId}/master-folio`);
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ type: 'MASTER', name: 'Rombongan Seminar (Master)', group: { id: s.groupId }, reservationId: null });
    s.masterId = m.body.id;
    expect((await owner().post(`/api/v1/groups/${s.groupId}/master-folio`)).body.error.code).toBe('MASTER_FOLIO_EXISTS');
    expect((await owner().get(`/api/v1/folios?groupId=${s.groupId}`)).body).toEqual([expect.objectContaining({ id: s.masterId, type: 'MASTER' })]);

    await owner().post('/api/v1/cashier-shifts', {});
    const c = await owner().post(`/api/v1/folios/${s.masterId}/charges`, { transactionCodeId: h.trx.RM, amount: '100000' });
    expect(c.body.totals.balance).toBe('121000.00');
    expect((await owner().post(`/api/v1/folios/${s.masterId}/close`, { version: c.body.version })).body.error.code).toBe('FOLIO_BALANCE_NOT_ZERO');
  });

  it('batal grup: ditolak bila master folio bersaldo; reservasi grup ikut batal; block dilepas', async () => {
    expect((await h.api('grp_sales').post(`/api/v1/groups/${s.groupId}/cancel`, { version: s.version, reason: 'acara batal', waivePenalty: true })).body.error.code).toBe(
      'PENALTY_WAIVE_FORBIDDEN',
    );
    expect((await owner().post(`/api/v1/groups/${s.groupId}/cancel`, { version: s.version, reason: 'acara batal' })).body.error.code).toBe('FOLIO_BALANCE_NOT_ZERO');
    await owner().post(`/api/v1/folios/${s.masterId}/payments`, { transactionCodeId: h.trx.CASH, amount: '121000' });

    const c = await owner().post(`/api/v1/groups/${s.groupId}/cancel`, { version: s.version, reason: 'acara batal' });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'acara batal', reservations: { CANCELLED: 4 }, masterFolio: { status: 'CLOSED' } });
    const rsv = await prisma.reservation.findMany({ where: { id: { in: s.reservationIds! } } });
    expect(rsv.every((r) => r.status === 'CANCELLED' && r.cancelPenalty?.toString() === '0')).toBe(true);
    expect(await stdAvailability()).toEqual([
      { date: ARR, booked: 1, held: 0, ooo: 0, available: 3 },
      { date: '2026-12-06', booked: 1, held: 0, ooo: 0, available: 3 },
    ]);
    const line = { roomTypeId: h.ids.std, ratePlanId: h.ids.ratePlan, arrivalDate: ARR, departureDate: DEP };
    expect((await owner().post('/api/v1/reservations', { guest: { fullName: 'X' }, groupId: s.groupId, rooms: [line] })).body.error.code).toBe('GROUP_CANCELLED');
    expect((await owner().patch(`/api/v1/groups/${s.groupId}`, { version: c.body.version, name: 'X' })).body.error.code).toBe('GROUP_CANCELLED');
  });

  it('daftar grup', async () => {
    const list = (await owner().get('/api/v1/groups?q=seminar')).body;
    expect(list).toMatchObject({ total: 1, items: [{ id: s.groupId, status: 'CANCELLED' }] });
    expect((await owner().get('/api/v1/groups?status=TENTATIVE')).body.total).toBe(1);
  });
});
