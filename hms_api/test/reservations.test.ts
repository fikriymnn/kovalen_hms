/**
 * Test integrasi reservasi: profil tamu, rate plan, ketersediaan, harga + pajak,
 * aturan (stop sell, min stay, okupansi, override), overbooking, kamar dobel,
 * batal dengan denda, deposit dengan jurnal, dan riwayat.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { toDbDate } from '../src/core/time/date.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const PASSWORD = 'PasswordAwal123';
// business date 2026-11-20 = Jumat
const BD = '2026-11-20';

describe.skipIf(!databaseUrl)('reservasi (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), owner: newId(), fo: newId(), std: newId(), dlx: newId(), r101: newId(), r102: newId(), r201: newId() };
  const trx: Record<string, string> = {};
  const acc: Record<string, string> = {};
  const plan: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': ids.p1 });
  const api = (who = 'rsv_owner') => ({
    get: (url: string) => request(app).get(url).set(as(who)),
    post: (url: string, body: object) => request(app).post(url).set(as(who)).send(body),
    put: (url: string, body: object) => request(app).put(url).set(as(who)).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set(as(who)).send(body),
  });

  async function seedUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({
      data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
  }

  const line = (over: Record<string, unknown> = {}) => ({
    roomTypeId: ids.std,
    ratePlanId: plan.bar,
    arrivalDate: '2026-11-23',
    departureDate: '2026-11-25',
    adults: 2,
    ...over,
  });
  const guest = { fullName: 'Budi Santoso', phone: '0812-3456-7890', email: 'Budi@Example.com' };

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `R${ids.org.slice(-6)}`, name: 'Org Reservasi' } });
    await prisma.property.create({ data: { id: ids.p1, organizationId: ids.org, code: `R1${ids.org.slice(-5)}`, name: 'Hotel Reservasi' } });
    await prisma.businessDate.create({ data: { propertyId: ids.p1, currentDate: toDbDate(BD) } });
    await prisma.fiscalPeriod.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId: ids.p1, year: 2026, month: i + 1 })) });

    const accounts: [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE', 'DEBIT' | 'CREDIT'][] = [
      ['bank', '1120', 'ASSET', 'DEBIT'],
      ['gl', '1200', 'ASSET', 'DEBIT'],
      ['deposit', '2110', 'LIABILITY', 'CREDIT'],
      ['pbjt', '2200', 'LIABILITY', 'CREDIT'],
      ['service', '2240', 'LIABILITY', 'CREDIT'],
      ['room', '4100', 'REVENUE', 'CREDIT'],
    ];
    for (const [key, code, type, normalBalance] of accounts) {
      acc[key] = newId();
      await prisma.account.create({ data: { id: acc[key]!, propertyId: ids.p1, code, name: { id: code }, type, normalBalance } });
    }
    const taxIds: string[] = [];
    for (const [code, sequence, base] of [
      ['SERVICE', 1, 'NET'],
      ['PBJT', 2, 'NET_PLUS_PREVIOUS'],
    ] as const) {
      const id = newId();
      taxIds.push(id);
      await prisma.taxType.create({
        data: { id, propertyId: ids.p1, code, name: { id: code }, sequence, rates: { create: { id: newId(), rate: '0.1', base, effectiveFrom: toDbDate('2026-01-01') } } },
      });
    }
    trx.rm = newId();
    await prisma.transactionCode.create({
      data: {
        id: trx.rm,
        propertyId: ids.p1,
        code: 'RM',
        name: { id: 'Room' },
        group: 'ROOM',
        taxes: { create: taxIds.map((taxTypeId) => ({ taxTypeId })) },
        postingRules: {
          create: [
            { id: newId(), component: 'BASE', debitAccountId: acc.gl!, creditAccountId: acc.room! },
            { id: newId(), component: 'SERVICE', debitAccountId: acc.gl!, creditAccountId: acc.service! },
            { id: newId(), component: 'PBJT', debitAccountId: acc.gl!, creditAccountId: acc.pbjt! },
          ],
        },
      },
    });
    trx.dep = newId();
    await prisma.transactionCode.create({
      data: {
        id: trx.dep,
        propertyId: ids.p1,
        code: 'DEPTRF',
        name: { id: 'Deposit Transfer' },
        group: 'DEPOSIT',
        postingRules: { create: [{ id: newId(), component: 'BASE', debitAccountId: acc.bank!, creditAccountId: acc.deposit! }] },
      },
    });

    await prisma.roomType.createMany({
      data: [
        { id: ids.std, propertyId: ids.p1, code: 'STD', name: { id: 'Standar' }, maxAdults: 3, maxChildren: 1, baseOccupancy: 2 },
        { id: ids.dlx, propertyId: ids.p1, code: 'DLX', name: { id: 'Deluks' }, maxAdults: 2, maxChildren: 1, baseOccupancy: 2 },
      ],
    });
    await prisma.room.createMany({
      data: [
        { id: ids.r101, propertyId: ids.p1, roomTypeId: ids.std, number: '101' },
        { id: ids.r102, propertyId: ids.p1, roomTypeId: ids.std, number: '102' },
        { id: ids.r201, propertyId: ids.p1, roomTypeId: ids.dlx, number: '201' },
      ],
    });

    const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
    await prisma.role.create({ data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } } });
    await prisma.role.create({
      data: {
        id: ids.fo,
        organizationId: ids.org,
        code: 'RCP',
        name: { id: 'Resepsionis' },
        level: 20,
        permissions: {
          create: [
            ...['create', 'read', 'update'].flatMap((action) => [
              { feature: 'guest', action },
              { feature: 'reservation', action },
            ]),
            { feature: 'rate_plan', action: 'read' },
            { feature: 'cashier_shift', action: 'create' },
            { feature: 'cashier_shift', action: 'read' },
          ],
        },
      },
    });
    await seedUser('rsv_owner', ids.owner);
    await seedUser('rsv_fo', ids.fo);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('profil tamu', () => {
    it('membuat tamu, menormalkan telepon/email dan mendeteksi duplikat', async () => {
      const g = await api('rsv_fo').post('/api/v1/guests', guest);
      expect(g.status).toBe(201);
      expect(g.body).toMatchObject({ phone: '081234567890', email: 'budi@example.com', isVip: false, version: 1 });

      const dup = await api('rsv_fo').get('/api/v1/guests/duplicates?phone=081234567890&email=budi@example.com');
      expect(dup.body).toEqual([expect.objectContaining({ id: g.body.id, matchedOn: ['phone', 'email'] })]);

      const found = await api('rsv_fo').get('/api/v1/guests?q=budi');
      expect(found.body.map((x: { id: string }) => x.id)).toContain(g.body.id);

      const upd = await api('rsv_fo').patch(`/api/v1/guests/${g.body.id}`, { version: 1, isVip: true, birthDate: '1990-05-01' });
      expect(upd.body).toMatchObject({ isVip: true, birthDate: '1990-05-01', version: 2 });
      const stale = await api('rsv_fo').patch(`/api/v1/guests/${g.body.id}`, { version: 1, city: 'Bandung' });
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });
  });

  describe('rate plan', () => {
    it('membuat rate plan dan mengatur harga dasar', async () => {
      const bad = await api().post('/api/v1/rate-plans', { code: 'X', name: { id: 'X' }, transactionCodeId: trx.dep });
      expect(bad.body.error.code).toBe('RATE_PLAN_CODE_GROUP');

      const fo = await api('rsv_fo').post('/api/v1/rate-plans', { code: 'X', name: { id: 'X' }, transactionCodeId: trx.rm });
      expect(fo.status).toBe(403);

      const bar = await api().post('/api/v1/rate-plans', { code: 'BAR', name: { id: 'Best Available Rate' }, transactionCodeId: trx.rm, freeCancelDays: 1 });
      expect(bar.status).toBe(201);
      expect(bar.body).toMatchObject({ cancelPenalty: 'FIRST_NIGHT', deposit: 'NONE', minStay: 1, prices: [] });
      plan.bar = bar.body.id;

      const prices = await api().put(`/api/v1/rate-plans/${plan.bar}/prices`, {
        version: 1,
        prices: [
          { roomTypeId: ids.std, weekdayAmount: '650000', weekendAmount: '750000', extraAdultAmount: '200000' },
          { roomTypeId: ids.dlx, weekdayAmount: '1200000' },
        ],
      });
      expect(prices.status).toBe(200);
      expect(prices.body.prices).toHaveLength(2);
      expect(prices.body.version).toBe(2);

      const nrf = await api().post('/api/v1/rate-plans', {
        code: 'NRF',
        name: { id: 'Non-Refundable' },
        transactionCodeId: trx.rm,
        cancelPenalty: 'FULL',
        deposit: 'PERCENT',
        depositPercent: '50',
      });
      expect(nrf.status).toBe(201);
      plan.nrf = nrf.body.id;
      await api().put(`/api/v1/rate-plans/${plan.nrf}/prices`, { version: 1, prices: [{ roomTypeId: ids.std, weekdayAmount: '585000' }] });

      const needPercent = await api().post('/api/v1/rate-plans', { code: 'P', name: { id: 'P' }, transactionCodeId: trx.rm, deposit: 'PERCENT' });
      expect(needPercent.status).toBe(400);
    });

    it('kalender harga khusus, stop sell dan min stay', async () => {
      const r = await api().put(`/api/v1/rate-plans/${plan.bar}/days`, {
        version: 2,
        roomTypeIds: [ids.std],
        from: '2026-12-24',
        to: '2026-12-26',
        amount: '900000',
        minStay: 2,
      });
      expect(r.body).toEqual({ updated: 3 });
      const closed = await api().put(`/api/v1/rate-plans/${plan.bar}/days`, { version: 3, roomTypeIds: [ids.std], from: '2026-12-31', to: '2026-12-31', closed: true });
      expect(closed.body).toEqual({ updated: 1 });
      // ubah sebagian kolom saja: harga tetap
      await api().put(`/api/v1/rate-plans/${plan.bar}/days`, { version: 4, roomTypeIds: [ids.std], from: '2026-12-26', to: '2026-12-26', minStay: null });

      const days = await api().get(`/api/v1/rate-plans/${plan.bar}/days?from=2026-12-01&to=2026-12-31`);
      expect(days.body).toEqual([
        { roomTypeId: ids.std, date: '2026-12-24', amount: '900000.00', closed: false, minStay: 2 },
        { roomTypeId: ids.std, date: '2026-12-25', amount: '900000.00', closed: false, minStay: 2 },
        { roomTypeId: ids.std, date: '2026-12-26', amount: '900000.00', closed: false, minStay: null },
        { roomTypeId: ids.std, date: '2026-12-31', amount: null, closed: true, minStay: null },
      ]);

      const past = await api().put(`/api/v1/rate-plans/${plan.bar}/days`, { version: 5, roomTypeIds: [ids.std], from: '2026-11-19', to: '2026-11-21', closed: true });
      expect(past.body.error.code).toBe('DATE_BEFORE_BUSINESS_DATE');
    });
  });

  describe('harga', () => {
    it('quote: harga hari kerja/akhir pekan, extra adult, service & pajak, deposit', async () => {
      // Jumat 27 & Sabtu 28 = akhir pekan, Minggu 29 = hari kerja
      const q = await api('rsv_fo').post('/api/v1/reservations/quote', { rooms: [line({ arrivalDate: '2026-11-27', departureDate: '2026-11-30', adults: 3 })] });
      expect(q.status).toBe(200);
      expect(q.body.lines[0].nights).toEqual([
        { date: '2026-11-27', amount: '950000.00' },
        { date: '2026-11-28', amount: '950000.00' },
        { date: '2026-11-29', amount: '850000.00' },
      ]);
      // 2.750.000 + service 275.000 + PBJT 302.500
      expect(q.body).toMatchObject({
        roomCharge: '2750000.00',
        taxes: [
          { code: 'SERVICE', amount: '275000.00' },
          { code: 'PBJT', amount: '302500.00' },
        ],
        total: '3327500.00',
        depositRequired: '0.00',
        priceIncludesTax: false,
      });

      const nrf = await api('rsv_fo').post('/api/v1/reservations/quote', { rooms: [line({ ratePlanId: plan.nrf })] });
      // 2 × 585.000 × 1,21 = 1.415.700; deposit 50%
      expect(nrf.body).toMatchObject({ total: '1415700.00', depositRequired: '707850.00' });
    });

    it('aturan: okupansi, tanggal, stop sell, min stay, harga belum ada', async () => {
      const cases: [Record<string, unknown>, number, string][] = [
        [{ adults: 4 }, 400, 'OCCUPANCY_EXCEEDED'],
        [{ arrivalDate: '2026-11-19', departureDate: '2026-11-21' }, 400, 'ARRIVAL_BEFORE_BUSINESS_DATE'],
        [{ arrivalDate: '2026-11-25', departureDate: '2026-11-25' }, 400, 'STAY_DATES_INVALID'],
        [{ arrivalDate: '2026-12-30', departureDate: '2027-01-02' }, 409, 'RATE_CLOSED'],
        [{ arrivalDate: '2026-12-24', departureDate: '2026-12-25' }, 409, 'MIN_STAY_NOT_MET'],
        [{ roomTypeId: ids.dlx, ratePlanId: plan.nrf }, 409, 'RATE_NOT_AVAILABLE'],
      ];
      for (const [over, status, code] of cases) {
        const r = await api('rsv_fo').post('/api/v1/reservations/quote', { rooms: [line(over)] });
        expect({ status: r.status, code: r.body.error?.code }).toEqual({ status, code });
      }
      const special = await api('rsv_fo').post('/api/v1/reservations/quote', { rooms: [line({ arrivalDate: '2026-12-24', departureDate: '2026-12-26' })] });
      expect(special.body.roomCharge).toBe('1800000.00');
    });

    it('harga manual butuh izin approve dan harus lengkap', async () => {
      const nights = [
        { date: '2026-11-23', amount: '500000' },
        { date: '2026-11-24', amount: '500000' },
      ];
      const fo = await api('rsv_fo').post('/api/v1/reservations/quote', { rooms: [line({ nights })] });
      expect(fo.body.error.code).toBe('RATE_OVERRIDE_FORBIDDEN');
      const partial = await api().post('/api/v1/reservations/quote', { rooms: [line({ nights: nights.slice(0, 1) })] });
      expect(partial.body.error.code).toBe('RATE_OVERRIDE_NIGHTS');
      const ok = await api().post('/api/v1/reservations/quote', { rooms: [line({ nights })] });
      expect(ok.body).toMatchObject({ roomCharge: '1000000.00', lines: [{ rateOverride: true }] });
    });
  });

  describe('reservasi', () => {
    const rsv: Record<string, { id: string; version: number }> = {};

    it('membuat reservasi dengan tamu baru; nomor, harga terkunci, event', async () => {
      const r = await api('rsv_fo').post('/api/v1/reservations', {
        guest: { fullName: 'Siti Aminah', phone: '+62 811 222 333' },
        source: 'OTA',
        channelRef: 'BK-1001',
        rooms: [line(), line({ roomTypeId: ids.dlx, adults: 1 })],
      });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        status: 'CONFIRMED',
        arrivalDate: '2026-11-23',
        departureDate: '2026-11-25',
        nights: 2,
        guest: { fullName: 'Siti Aminah', phone: '+62811222333' },
        totals: { roomCharge: '3700000.00', total: '4477000.00', deposit: '0.00', depositDue: '0.00' },
      });
      expect(r.body.number).toMatch(/^RSV\/.+\/2611\/00001$/);
      expect(r.body.rooms).toHaveLength(2);
      expect(r.body.rooms[0]).toMatchObject({ lineNo: 1, status: 'CONFIRMED', room: null, roomType: { code: 'STD' }, ratePlan: { code: 'BAR' } });
      expect(r.body.confirmedAt).not.toBeNull();
      rsv.a = r.body;

      const dupRef = await api('rsv_fo').post('/api/v1/reservations', { guestId: r.body.guest.id, source: 'OTA', channelRef: 'BK-1001', rooms: [line()] });
      expect(dupRef.body.error.code).toBe('DUPLICATE_VALUE');
    });

    it('guestId dan guest tidak boleh dua-duanya kosong', async () => {
      const r = await api('rsv_fo').post('/api/v1/reservations', { rooms: [line()] });
      expect(r.status).toBe(400);
    });

    it('ketersediaan berkurang dan overbooking ditolak', async () => {
      const av = await api('rsv_fo').get('/api/v1/availability?from=2026-11-23&to=2026-11-26');
      const std = av.body.roomTypes.find((t: { code: string }) => t.code === 'STD');
      expect(std).toMatchObject({ capacity: 2, nights: [{ booked: 1, available: 1 }, { booked: 1, available: 1 }, { booked: 0, available: 2 }] });

      const guestId = (rsv.a as unknown as { guest: { id: string } }).guest.id;
      const b = await api('rsv_fo').post('/api/v1/reservations', { guestId, status: 'TENTATIVE', rooms: [line({ arrivalDate: '2026-11-24', departureDate: '2026-11-26' })] });
      expect(b.status).toBe(201);
      expect(b.body.status).toBe('TENTATIVE');
      expect(b.body.confirmedAt).toBeNull();
      rsv.b = b.body;

      const full = await api('rsv_fo').post('/api/v1/reservations', { guestId, rooms: [line({ arrivalDate: '2026-11-24', departureDate: '2026-11-25' })] });
      expect(full.status).toBe(409);
      expect(full.body.error).toMatchObject({ code: 'NO_AVAILABILITY', details: { date: '2026-11-24' } });
    });

    it('penyimpanan bersamaan tidak bisa overbooking', async () => {
      const guestId = (rsv.a as unknown as { guest: { id: string } }).guest.id;
      // DLX hanya 1 kamar; tanggal kosong
      const body = { guestId, rooms: [line({ roomTypeId: ids.dlx, arrivalDate: '2026-12-01', departureDate: '2026-12-03', adults: 1 })] };
      const results = await Promise.all(Array.from({ length: 4 }, () => api('rsv_fo').post('/api/v1/reservations', body)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    });

    it('batas overbooking dari setting', async () => {
      const guestId = (rsv.a as unknown as { guest: { id: string } }).guest.id;
      const s = await api().put('/api/v1/settings/reservation.overbookingLimit', { value: 1 });
      expect(s.status).toBe(200);
      const over = await api('rsv_fo').post('/api/v1/reservations', { guestId, rooms: [line({ roomTypeId: ids.dlx, arrivalDate: '2026-12-01', departureDate: '2026-12-02', adults: 1 })] });
      expect(over.status).toBe(201);
      await api('rsv_fo').post(`/api/v1/reservations/${over.body.id}/cancel`, { version: over.body.version, reason: 'Batal test' });
      await api().put('/api/v1/settings/reservation.overbookingLimit', { value: 0 });
    });

    it('assign kamar; kamar dobel ditolak database', async () => {
      const a = rsv.a as unknown as { id: string; version: number; rooms: { id: string }[] };
      const assigned = await api('rsv_fo').put(`/api/v1/reservations/${a.id}/rooms/${a.rooms[0]!.id}/room`, { version: a.version, roomId: ids.r101 });
      expect(assigned.status).toBe(200);
      expect(assigned.body.rooms[0].room).toEqual({ id: ids.r101, number: '101' });
      rsv.a = assigned.body;

      const wrongType = await api('rsv_fo').put(`/api/v1/reservations/${a.id}/rooms/${a.rooms[1]!.id}/room`, { version: assigned.body.version, roomId: ids.r102 });
      expect(wrongType.body.error.code).toBe('ROOM_TYPE_MISMATCH');

      const b = rsv.b as unknown as { id: string; version: number; rooms: { id: string }[] };
      const clash = await api('rsv_fo').put(`/api/v1/reservations/${b.id}/rooms/${b.rooms[0]!.id}/room`, { version: b.version, roomId: ids.r101 });
      expect(clash.status).toBe(409);
      expect(clash.body.error.code).toBe('ROOM_ALREADY_BOOKED');

      const ok = await api('rsv_fo').put(`/api/v1/reservations/${b.id}/rooms/${b.rooms[0]!.id}/room`, { version: b.version, roomId: ids.r102 });
      expect(ok.status).toBe(200);
      rsv.b = ok.body;
    });

    it('ubah reservasi: harga dihitung ulang, version dicek', async () => {
      const a = rsv.a as unknown as { id: string; version: number; rooms: { roomType: { id: string } }[] };
      const stale = await api('rsv_fo').patch(`/api/v1/reservations/${a.id}`, { version: a.version - 1, notes: 'x' });
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');

      const r = await api('rsv_fo').patch(`/api/v1/reservations/${a.id}`, {
        version: a.version,
        specialRequests: 'Kamar non-smoking',
        rooms: [line({ departureDate: '2026-11-24', roomId: ids.r101 })],
      });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ departureDate: '2026-11-24', nights: 1, specialRequests: 'Kamar non-smoking', totals: { roomCharge: '650000.00' } });
      expect(r.body.rooms).toEqual([expect.objectContaining({ lineNo: 1, room: { id: ids.r101, number: '101' } })]);
      rsv.a = r.body;
    });

    it('konfirmasi tentative', async () => {
      const b = rsv.b as unknown as { id: string; version: number };
      const r = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/confirm`, { version: b.version });
      expect(r.body).toMatchObject({ status: 'CONFIRMED', rooms: [{ status: 'CONFIRMED' }] });
      const again = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/confirm`, { version: r.body.version });
      expect(again.body.error.code).toBe('RESERVATION_STATUS_INVALID');
      rsv.b = r.body;
    });

    it('deposit: jurnal otomatis dan status GUARANTEED', async () => {
      const b = rsv.b as unknown as { id: string; version: number };
      const wrong = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/deposits`, { version: b.version, transactionCodeId: trx.rm, amount: '500000' });
      expect(wrong.body.error.code).toBe('DEPOSIT_CODE_INVALID');

      const noShift = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/deposits`, { version: b.version, transactionCodeId: trx.dep, amount: '500000' });
      expect(noShift.body.error.code).toBe('SHIFT_REQUIRED');
      expect((await api('rsv_fo').post('/api/v1/cashier-shifts', { openingCash: '0' })).status).toBe(201);

      const r = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/deposits`, { version: b.version, transactionCodeId: trx.dep, amount: '500000', note: 'Transfer BCA' });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ status: 'GUARANTEED', rooms: [{ status: 'GUARANTEED' }], totals: { deposit: '500000.00' } });
      expect(r.body.deposits[0]).toMatchObject({ transactionCode: 'DEPTRF', amount: '500000.00', note: 'Transfer BCA' });
      expect(r.body.deposits[0].number).toMatch(/^DEP\//);

      const journal = await prisma.journalEntry.findFirstOrThrow({ where: { sourceModule: 'reservation', sourceId: b.id }, include: { lines: true } });
      const byAccount = Object.fromEntries(journal.lines.map((l) => [l.accountId, [String(l.debit), String(l.credit)]]));
      expect(byAccount[acc.bank!]).toEqual(['500000', '0']);
      expect(byAccount[acc.deposit!]).toEqual(['0', '500000']);

      await expect(prisma.reservationDeposit.deleteMany({ where: { reservationId: b.id } })).rejects.toThrow();
      rsv.b = r.body;
    });

    it('batal: denda sesuai kebijakan; waive butuh approve; kamar dilepas', async () => {
      const b = rsv.b as unknown as { id: string; version: number };
      // BAR gratis batal ≥ 1 hari sebelum kedatangan (24 Nov, business date 20 Nov)
      const preview = await api('rsv_fo').get(`/api/v1/reservations/${b.id}/cancel-preview`);
      expect(preview.body).toEqual({ penalty: '0.00', deposit: '500000.00' });

      const guestId = (rsv.a as unknown as { guest: { id: string } }).guest.id;
      const nrf = await api('rsv_fo').post('/api/v1/reservations', { guestId, rooms: [line({ ratePlanId: plan.nrf, arrivalDate: '2026-12-10', departureDate: '2026-12-12' })] });
      expect(nrf.body.totals).toMatchObject({ total: '1415700.00', depositRequired: '707850.00', depositDue: '707850.00' });

      const waive = await api('rsv_fo').post(`/api/v1/reservations/${nrf.body.id}/cancel`, { version: nrf.body.version, reason: 'Tamu sakit', waivePenalty: true });
      expect(waive.body.error.code).toBe('PENALTY_WAIVE_FORBIDDEN');
      const c = await api('rsv_fo').post(`/api/v1/reservations/${nrf.body.id}/cancel`, { version: nrf.body.version, reason: 'Tamu sakit' });
      expect(c.body).toMatchObject({ status: 'CANCELLED', cancelPenalty: '1415700.00', cancelReason: 'Tamu sakit', rooms: [{ status: 'CANCELLED' }] });

      const after = await api('rsv_fo').patch(`/api/v1/reservations/${nrf.body.id}`, { version: c.body.version, notes: 'x' });
      expect(after.body.error.code).toBe('RESERVATION_STATUS_INVALID');

      // kamar 102 dilepas: reservasi lain bisa memakainya
      const cancelB = await api('rsv_fo').post(`/api/v1/reservations/${b.id}/cancel`, { version: b.version, reason: 'Ganti jadwal' });
      expect(cancelB.body.cancelPenalty).toBe('0.00');
      const reuse = await api('rsv_fo').post('/api/v1/reservations', { guestId, rooms: [line({ arrivalDate: '2026-11-24', departureDate: '2026-11-26', roomId: ids.r102 })] });
      expect(reuse.status).toBe(201);
    });

    it('daftar dengan filter dan riwayat', async () => {
      const list = await api('rsv_fo').get('/api/v1/reservations?status=CONFIRMED,GUARANTEED&stayDate=2026-11-24');
      expect(list.status).toBe(200);
      expect(list.body.total).toBeGreaterThanOrEqual(1);
      expect(list.body.items.every((i: { status: string }) => ['CONFIRMED', 'GUARANTEED'].includes(i.status))).toBe(true);
      const byRef = await api('rsv_fo').get('/api/v1/reservations?q=bk-1001');
      expect(byRef.body.items).toEqual([expect.objectContaining({ channelRef: 'BK-1001', roomNumbers: ['101'], roomTypes: ['STD'] })]);

      const a = rsv.a as unknown as { id: string };
      const h = await api('rsv_fo').get(`/api/v1/reservations/${a.id}/history`);
      expect(h.body.map((x: { action: string }) => x.action)).toEqual(['reservation.create', 'reservation.assign_room', 'reservation.update']);
      expect(h.body[0].userName).toBe('rsv_fo');
    });

    it('reservasi hotel lain tidak terlihat', async () => {
      const a = rsv.a as unknown as { id: string };
      const other = newId();
      await prisma.property.create({ data: { id: other, organizationId: ids.org, code: `R2${ids.org.slice(-5)}`, name: 'Hotel Lain' } });
      const r = await request(app).get(`/api/v1/reservations/${a.id}`).set({ Authorization: `Bearer ${tokens.rsv_owner}`, 'X-Property-Id': other });
      expect(r.status).toBe(404);
    });
  });
});
