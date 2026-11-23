/**
 * Test integrasi night audit: pemeriksaan yang memblokir, no-show (penuh, tentative, sebagian) + folio denda,
 * room charge otomatis, kamar terisi menjadi kotor, snapshot laporan, business date maju, lanjut setelah gagal,
 * MTD, pengaman database; check-in grup sekaligus.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { createHotel } from './helpers/hotel.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const D1 = '2026-12-10';
const D2 = '2026-12-11';
const D3 = '2026-12-12';
const D4 = '2026-12-13';

describe.skipIf(!databaseUrl)('night audit (integrasi)', () => {
  let prisma: Db;
  let h: Awaited<ReturnType<typeof createHotel>>;
  const s = {} as Record<'a' | 'x' | 'b' | 'c' | 'e', { id: string; version: number; rooms?: { id: string }[] }>;
  const owner = () => h.api('na_owner');
  const auditor = () => h.api('na_audit');
  const line = (type: 'std' | 'dlx', arrival: string, departure: string, extra: object = {}) => ({
    roomTypeId: h.ids[type],
    ratePlanId: h.ids.ratePlan,
    arrivalDate: arrival,
    departureDate: departure,
    ...extra,
  });
  const guest = (name: string, idNumber?: string) => ({ fullName: name, ...(idNumber ? { idType: 'KTP', idNumber } : {}) });
  const report = async (date: string, kind: string) => (await owner().get(`/api/v1/night-audit/${date}/reports/${kind}`)).body.data;
  const setSetting = (key: string, value: unknown) =>
    prisma.settingValue.upsert({ where: { propertyId_key: { propertyId: h.ids.property, key } }, create: { propertyId: h.ids.property, key, value: value as object }, update: { value: value as object } });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = buildTestApp({ prisma });
    h = await createHotel(prisma, app, { prefix: 'na', businessDate: D1, rooms: { STD: 6, DLX: 2 } });
    await h.addUser('na_owner', h.ids.owner);
    const auditRole = await h.addRole('AUDITOR', { night_audit: ['create', 'read'], business_date: ['read'] });
    await h.addUser('na_audit', auditRole);
    const clerk = await h.addRole('CLERK', { group: ['read'], stay: ['read'], reservation: ['read'] });
    await h.addUser('na_clerk', clerk);
    await setSetting('nightAudit.highBalanceLimit', 600000);

    // A: walk-in 2 malam, kamar 101
    s.a = (await owner().post('/api/v1/stays/walk-in', { guest: guest('Andi Inhouse', '3273000000000001'), rooms: [line('std', D1, D3, { roomId: h.rooms['101'] })] })).body;
    // X: walk-in 1 malam harga manual 450 rb, kamar 102
    s.x = (await owner().post('/api/v1/stays/walk-in', { guest: guest('Xena Override', '3273000000000002'), rooms: [line('std', D1, D2, { roomId: h.rooms['102'], nights: [{ date: D1, amount: '450000' }] })] })).body;
    // B: dijamin deposit 300 rb, tidak datang
    const b = (await owner().post('/api/v1/reservations', { guest: guest('Budi NoShow'), rooms: [line('std', D1, D3)] })).body;
    await owner().post('/api/v1/cashier-shifts', {});
    s.b = (await owner().post(`/api/v1/reservations/${b.id}/deposits`, { version: b.version, transactionCodeId: h.trx.DEPTRF, amount: '300000' })).body;
    // C: tentative, tidak datang
    s.c = (await owner().post('/api/v1/reservations', { guest: guest('Citra Tentative'), status: 'TENTATIVE', rooms: [line('dlx', D1, D2)] })).body;
    // E: dua kamar, hanya satu yang datang
    const e = (await owner().post('/api/v1/reservations', { guest: guest('Eko Rombong', '3273000000000005'), rooms: [line('std', D1, D4, { roomId: h.rooms['103'] }), line('std', D1, D4)] })).body;
    s.e = (await owner().post(`/api/v1/reservations/${e.id}/check-in`, { version: e.version, lineIds: [e.rooms[0].id] })).body;
    expect([s.a.id, s.x.id, s.b.id, s.c.id, s.e.id].every(Boolean)).toBe(true);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('izin: night_audit:read untuk checklist', async () => {
    expect((await h.api('na_clerk').get('/api/v1/night-audit/preview')).status).toBe(403);
    expect((await auditor().get('/api/v1/night-audit/preview')).status).toBe(200);
  });

  it('checklist: shift terbuka memblokir; no-show hanya peringatan', async () => {
    const p = (await auditor().get('/api/v1/night-audit/preview')).body;
    expect(p).toMatchObject({ businessDate: D1, nextBusinessDate: D2, canRun: false, audit: null, counts: { inHouse: 3, roomChargesPending: 3, noShowCandidates: 3, dueOuts: 0, openShifts: 1 } });
    const byCode = Object.fromEntries(p.checks.map((c: { code: string }) => [c.code, c]));
    expect(byCode.OPEN_SHIFTS).toMatchObject({ severity: 'BLOCK', count: 1 });
    expect(byCode.NO_SHOWS).toMatchObject({ severity: 'WARN', count: 3 });
    expect(byCode.DUE_OUTS).toBeUndefined();

    const blocked = await auditor().post('/api/v1/night-audit/run', { businessDate: D1 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'NIGHT_AUDIT_BLOCKED', details: { checks: [expect.objectContaining({ code: 'OPEN_SHIFTS' })] } });
    expect((await auditor().post('/api/v1/night-audit/run', { businessDate: D2 })).body.error.code).toBe('NIGHT_AUDIT_DATE_MISMATCH');

    const shift = (await owner().get('/api/v1/cashier-shifts/current')).body.shift;
    expect((await owner().post(`/api/v1/cashier-shifts/${shift.id}/close`, { countedCash: '0' })).status).toBe(200);
  });

  it('gagal di tengah (kode denda nonaktif) lalu dilanjutkan tanpa mengulang no-show', async () => {
    await prisma.transactionCode.update({ where: { id: h.trx.RMNS! }, data: { isActive: false } });
    const failed = await auditor().post('/api/v1/night-audit/run', { businessDate: D1 });
    expect(failed.body.error.code).toBe('TRANSACTION_CODE_INVALID');
    const p = (await auditor().get('/api/v1/night-audit/preview')).body;
    expect(p.audit).toMatchObject({ status: 'FAILED', attempts: 1, error: { code: 'TRANSACTION_CODE_INVALID' } });
    expect(p.counts.noShowCandidates).toBe(0);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: s.b.id } })).status).toBe('NO_SHOW');
    expect((await prisma.businessDate.findUniqueOrThrow({ where: { propertyId: h.ids.property } })).currentDate.toISOString().slice(0, 10)).toBe(D1);

    await prisma.transactionCode.update({ where: { id: h.trx.RMNS! }, data: { isActive: true } });
    const ok = await auditor().post('/api/v1/night-audit/run', { businessDate: D1 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      businessDate: D1,
      status: 'COMPLETED',
      attempts: 2,
      error: null,
      steps: {
        noShow: { noShow: 1, cancelled: 1, partial: 1, penaltyFolios: 1, penalty: '605000.00' },
        roomCharges: { posted: 3, skipped: 0, total: '1754500.00' },
        housekeeping: { rooms: 3 },
        reports: { created: 7 },
      },
      reports: ['MANAGER_FLASH', 'OCCUPANCY', 'REVENUE', 'TRIAL_BALANCE', 'HIGH_BALANCE', 'RATE_VARIANCE', 'NO_SHOW_CANCEL'],
    });
    expect((await owner().get('/api/v1/business-date')).body.businessDate).toBe(D2);
  });

  it('hasil no-show: denda + deposit di folio denda, tentative batal, kamar yang tidak datang dilepas', async () => {
    const b = (await owner().get(`/api/v1/reservations/${s.b.id}`)).body;
    expect(b).toMatchObject({ status: 'NO_SHOW', cancelPenalty: '605000.00', penaltyFolio: { status: 'OPEN', balance: '305000.00' } });
    const c = (await owner().get(`/api/v1/reservations/${s.c.id}`)).body;
    expect(c).toMatchObject({ status: 'CANCELLED', cancelPenalty: '0.00' });
    const e = (await owner().get(`/api/v1/reservations/${s.e.id}`)).body;
    expect(e.status).toBe('CHECKED_IN');
    expect(e.rooms.map((r: { status: string }) => r.status)).toEqual(['CHECKED_IN', 'NO_SHOW']);
    const rooms = await prisma.room.findMany({ where: { id: { in: [h.rooms['101']!, h.rooms['102']!, h.rooms['103']!] } }, select: { hkStatus: true } });
    expect(rooms.every((r) => r.hkStatus === 'OCCUPIED_DIRTY')).toBe(true);
    const charge = await prisma.folioLine.findMany({ where: { reservationRoomId: s.a.rooms![0]!.id } });
    expect(charge.map((l) => [l.nightDate?.toISOString().slice(0, 10), l.amount.toString()])).toEqual([[D1, '605000']]);
  });

  it('laporan: manager flash, occupancy, revenue, trial balance, high balance, rate variance, no-show', async () => {
    const flash = await report(D1, 'MANAGER_FLASH');
    expect(flash.today).toMatchObject({
      days: 1,
      totalRooms: 8,
      availableRooms: 8,
      roomsSold: 3,
      occupancy: '37.50',
      roomRevenue: '1950000.00',
      roomChargeRevenue: '1450000.00',
      adr: '483333.33',
      revpar: '181250.00',
      arrivals: 3,
      noShows: 1,
      cancellations: 1,
    });
    expect(flash.deposits).toBe('300000.00');
    expect(flash.mtd).toMatchObject({ days: 1, roomsSold: 3 });
    expect(flash.tomorrow).toMatchObject({ date: D2, arrivals: 0, departures: 1, roomsBooked: 2 });

    const occ = await report(D1, 'OCCUPANCY');
    expect(occ.rows.find((r: { code: string }) => r.code === 'STD')).toMatchObject({ totalRooms: 6, roomsSold: 3, occupancy: '50.00', revenue: '1450000.00', adr: '483333.33' });

    const rev = await report(D1, 'REVENUE');
    expect(rev.charges).toEqual([
      { code: 'RM', group: 'ROOM', count: 3, base: '1450000.00', tax: '304500.00', total: '1754500.00' },
      { code: 'RMNS', group: 'ROOM', count: 1, base: '500000.00', tax: '105000.00', total: '605000.00' },
    ]);
    expect(rev.payments).toEqual([]);

    expect((await report(D1, 'TRIAL_BALANCE')).balanced).toBe(true);

    const high = await report(D1, 'HIGH_BALANCE');
    expect(high.limit).toBe(600000);
    expect(high.rows.map((r: { room: string; balance: string }) => [r.room, r.balance])).toEqual([
      ['101', '605000.00'],
      ['103', '605000.00'],
    ]);

    const rv = await report(D1, 'RATE_VARIANCE');
    expect(rv).toMatchObject({ checked: 3, rows: [{ room: '102', rack: '500000.00', actual: '450000.00', variance: '-50000.00', variancePct: '-10.00', reason: 'OVERRIDE' }] });

    const ns = await report(D1, 'NO_SHOW_CANCEL');
    const byId = Object.fromEntries(ns.rows.map((r: { reservationId: string }) => [r.reservationId, r]));
    expect(byId[s.b.id]).toMatchObject({ status: 'NO_SHOW', source: 'NIGHT_AUDIT', penalty: '605000.00', deposits: '300000.00', penaltyFolio: expect.any(String) });
    expect(byId[s.c.id]).toMatchObject({ status: 'CANCELLED', source: 'NIGHT_AUDIT', penalty: '0.00' });
    expect(byId[s.e.id]).toMatchObject({ status: 'PARTIAL_NO_SHOW', rooms: 1, penalty: '0.00' });

    expect((await owner().get(`/api/v1/night-audit/${D2}/reports/MANAGER_FLASH`)).status).toBe(404);
  });

  it('pengaman database: audit selesai dan snapshot tidak bisa diubah', async () => {
    const audit = await prisma.nightAudit.findFirstOrThrow({ where: { propertyId: h.ids.property } });
    await expect(prisma.nightAudit.update({ where: { id: audit.id }, data: { attempts: 9 } })).rejects.toThrow();
    await expect(prisma.nightAuditReport.updateMany({ where: { nightAuditId: audit.id }, data: { data: {} } })).rejects.toThrow();
    await expect(prisma.nightAudit.delete({ where: { id: audit.id } })).rejects.toThrow();
  });

  it('hari kedua: due-out memblokir; setelah check-out, MTD menjumlah snapshot sebelumnya', async () => {
    const p = (await auditor().get('/api/v1/night-audit/preview')).body;
    expect(p.checks.find((c: { code: string }) => c.code === 'DUE_OUTS')).toMatchObject({ severity: 'BLOCK', count: 1, items: [expect.objectContaining({ reservationId: s.x.id })] });

    await owner().post('/api/v1/cashier-shifts', {});
    const stay = (await owner().get('/api/v1/stays?view=departures')).body[0];
    await owner().post(`/api/v1/folios/${stay.folios[0].id}/payments`, { transactionCodeId: h.trx.CASH, amount: stay.balance });
    const rsv = (await owner().get(`/api/v1/reservations/${s.x.id}`)).body;
    expect((await owner().post(`/api/v1/stays/${stay.id}/check-out`, { version: rsv.version })).status).toBe(200);
    const shift = (await owner().get('/api/v1/cashier-shifts/current')).body.shift;
    await owner().post(`/api/v1/cashier-shifts/${shift.id}/close`, { countedCash: stay.balance });

    const ok = await auditor().post('/api/v1/night-audit/run', { businessDate: D2 });
    expect(ok.body).toMatchObject({ status: 'COMPLETED', attempts: 1, steps: { noShow: { noShow: 0, cancelled: 0, partial: 0 }, roomCharges: { posted: 2 } } });
    const flash = await report(D2, 'MANAGER_FLASH');
    expect(flash.today).toMatchObject({ roomsSold: 2, departures: 1, payments: '544500.00', noShows: 0, cancellations: 0 });
    expect(flash.mtd).toMatchObject({ days: 2, roomsSold: 5, availableRooms: 16, roomChargeRevenue: '2450000.00' });
    expect(flash.payments).toEqual([{ code: 'CASH', group: 'PAYMENT', count: 1, amount: '544500.00' }]);

    const history = (await owner().get('/api/v1/night-audit')).body;
    expect(history.map((a: { businessDate: string; status: string }) => [a.businessDate, a.status])).toEqual([
      [D2, 'COMPLETED'],
      [D1, 'COMPLETED'],
    ]);
    expect((await owner().get(`/api/v1/night-audit/${D1}`)).body.startedBy).toMatchObject({ fullName: expect.any(String) });
  });

  it('check-in grup sekaligus: auto-assign kamar siap, yang belum siap dilewati', async () => {
    await setSetting('frontOffice.requireGuestIdOnCheckIn', false);
    const g = await owner().post('/api/v1/groups', {
      name: 'Rombongan Audit',
      arrivalDate: D3,
      departureDate: D4,
      cutOffDate: D3,
      ratePlanId: h.ids.ratePlan,
      blocks: [{ roomTypeId: h.ids.std, date: D3, rooms: 2 }],
    });
    expect(g.status).toBe(201);
    await owner().patch(`/api/v1/groups/${g.body.id}`, { version: g.body.version, status: 'DEFINITE' });
    const rl = await owner().post(`/api/v1/groups/${g.body.id}/rooming-list`, { rows: [{ guestName: 'Peserta Satu', roomTypeCode: 'STD' }, { guestName: 'Peserta Dua', roomTypeCode: 'STD' }] });
    const [r1, r2] = rl.body.reservations as { id: string }[];

    expect((await owner().get('/api/v1/business-date')).body.businessDate).toBe(D3);
    // reservasi di luar grup tidak diproses
    expect((await owner().post(`/api/v1/groups/${g.body.id}/check-in`, { reservationIds: [s.b.id] })).body).toMatchObject({ checkedIn: 0, skipped: 1, results: [{ ok: false, code: 'GROUP_NO_ARRIVALS' }] });

    // r2 di kamar 102 yang masih kotor (bekas X)
    const v2 = (await owner().get(`/api/v1/reservations/${r2!.id}`)).body;
    await owner().put(`/api/v1/reservations/${r2!.id}/rooms/${v2.rooms[0].id}/room`, { version: v2.version, roomId: h.rooms['102'] });

    const arr = (await owner().get(`/api/v1/groups/${g.body.id}/arrivals`)).body;
    expect(arr.businessDate).toBe(D3);
    expect(arr.reservations.map((r: { rooms: { issue: string | null }[] }) => r.rooms[0]!.issue)).toEqual(['ROOM_NOT_ASSIGNED', 'ROOM_NOT_READY']);
    expect(arr.freeRooms[h.ids.std]).toBe(3);

    expect((await h.api('na_clerk').post(`/api/v1/groups/${g.body.id}/check-in`, { reservationIds: [r1!.id] })).status).toBe(403);
    const res = await owner().post(`/api/v1/groups/${g.body.id}/check-in`, { reservationIds: [r1!.id, r2!.id] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      checkedIn: 1,
      skipped: 1,
      rooms: 1,
      results: [
        { reservationId: r1!.id, ok: true, rooms: ['104'], pendingRooms: 0 },
        { reservationId: r2!.id, ok: false, code: 'ROOM_NOT_READY', message: expect.any(String) },
      ],
    });
    expect((await owner().get(`/api/v1/reservations/${r1!.id}`)).body.status).toBe('CHECKED_IN');
    expect((await owner().get(`/api/v1/groups/${g.body.id}/arrivals`)).body.reservations).toHaveLength(1);
  });
});
