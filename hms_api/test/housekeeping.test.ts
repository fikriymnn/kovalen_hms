/**
 * Test integrasi housekeeping: status + riwayat, flag, blok OOO/OOS (inventori, penolakan, assign),
 * penugasan otomatis, checklist, inspeksi, requireInspection, discrepancy, rollover night audit.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { buildTestApp } from './helpers/app.js';
import { createHotel } from './helpers/hotel.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();
const D1 = '2026-12-15';
const D2 = '2026-12-16';
const D3 = '2026-12-17';
const D5 = '2026-12-19';

type Board = { rooms: { id: string; number: string; version: number; hkStatus: string; fo: string; dnd: boolean; makeUpRoom: boolean; block: { kind: string } | null; openDiscrepancy: boolean }[] };

describe.skipIf(!databaseUrl)('housekeeping (integrasi)', () => {
  let prisma: Db;
  let h: Awaited<ReturnType<typeof createHotel>>;
  const ids: Record<string, string> = {};
  const owner = () => h.api('hk_owner');
  const sup = () => h.api('hk_sup');
  const ra1 = () => h.api('hk_ra1');
  const ra2 = () => h.api('hk_ra2');
  const fo = () => h.api('hk_fo');
  const room = async (n: string) => ((await owner().get('/api/v1/housekeeping/board')).body as Board).rooms.find((r) => r.number === n)!;
  const setStatus = async (who: ReturnType<typeof owner>, n: string, status: string, note?: string) => {
    const r = await room(n);
    return who.post(`/api/v1/housekeeping/rooms/${r.id}/status`, { version: r.version, status, ...(note ? { note } : {}) });
  };
  const setSetting = (key: string, value: unknown) =>
    prisma.settingValue.upsert({ where: { propertyId_key: { propertyId: h.ids.property, key } }, create: { propertyId: h.ids.property, key, value: value as object }, update: { value: value as object } });
  const line = (type: 'std' | 'dlx', arrival: string, departure: string, extra: object = {}) => ({ roomTypeId: h.ids[type], ratePlanId: h.ids.ratePlan, arrivalDate: arrival, departureDate: departure, ...extra });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    const app = buildTestApp({ prisma });
    h = await createHotel(prisma, app, { prefix: 'hk', businessDate: D1, rooms: { STD: 4, DLX: 2 } });
    await h.addUser('hk_owner', h.ids.owner);
    const supRole = await h.addRole('HKSUP', { housekeeping: ['create', 'read', 'update', 'delete', 'approve'], room: ['read'] });
    const raRole = await h.addRole('HKRA', { housekeeping: ['read', 'update'] });
    const foRole = await h.addRole('HKFO', { housekeeping: ['create', 'read', 'update'], reservation: ['create', 'read', 'update'], stay: ['create', 'read', 'update'] });
    ids.sup = await h.addUser('hk_sup', supRole);
    ids.ra1 = await h.addUser('hk_ra1', raRole);
    ids.ra2 = await h.addUser('hk_ra2', raRole);
    await h.addUser('hk_fo', foRole);
    await setSetting('frontOffice.requireGuestIdOnCheckIn', false);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('ubah status: aturan kosong / terisi, INS hanya supervisor, riwayat tercatat', async () => {
    expect((await room('101')).hkStatus).toBe('VACANT_CLEAN');
    expect((await setStatus(ra1(), '101', 'VACANT_DIRTY', 'tamu tadi pagi')).body.hkStatus).toBe('VACANT_DIRTY');
    expect((await setStatus(ra1(), '101', 'OCCUPIED_CLEAN')).body.error.code).toBe('HK_STATUS_INVALID');
    expect((await setStatus(ra1(), '101', 'INSPECTED')).body.error.code).toBe('HK_INSPECT_FORBIDDEN');
    const r = await room('101');
    expect((await ra1().post(`/api/v1/housekeeping/rooms/${r.id}/status`, { version: r.version - 1, status: 'VACANT_CLEAN' })).body.error.code).toBe('VERSION_CONFLICT');

    const hist = (await owner().get(`/api/v1/housekeeping/rooms/${r.id}/history`)).body;
    expect(hist).toEqual([expect.objectContaining({ fromStatus: 'VACANT_CLEAN', toStatus: 'VACANT_DIRTY', source: 'HK', note: 'tamu tadi pagi', user: { id: ids.ra1, fullName: expect.any(String) } })]);
  });

  it('check-in dari FO tercatat sumber FO; kamar terisi hanya OC/OD; flag DND ↔ MUR', async () => {
    const w = await owner().post('/api/v1/stays/walk-in', { guest: { fullName: 'Tamu 102' }, rooms: [line('std', D1, D5, { roomId: h.rooms['102'] })] });
    expect(w.status).toBe(201);
    ids.stay102 = w.body.id;
    const r = await room('102');
    expect(r).toMatchObject({ hkStatus: 'OCCUPIED_CLEAN', fo: 'OCCUPIED' });
    expect((await owner().get(`/api/v1/housekeeping/rooms/${r.id}/history`)).body[0]).toMatchObject({ fromStatus: 'VACANT_CLEAN', toStatus: 'OCCUPIED_CLEAN', source: 'FO' });
    expect((await setStatus(ra1(), '102', 'VACANT_CLEAN')).body.error.code).toBe('HK_STATUS_INVALID');

    const dnd = await ra1().post(`/api/v1/housekeeping/rooms/${r.id}/flags`, { dnd: true });
    expect(dnd.body).toMatchObject({ dnd: true, makeUpRoom: false, version: r.version });
    expect((await ra1().post(`/api/v1/housekeeping/rooms/${r.id}/flags`, { makeUpRoom: true })).body).toMatchObject({ dnd: false, makeUpRoom: true });
  });

  it('OOO: keluar dari inventori, langsung berlaku hari ini, ditolak bila membuat overbooking', async () => {
    const dlx = (await owner().post('/api/v1/reservations', { guest: { fullName: 'Tamu DLX' }, rooms: [line('dlx', D1, D2)] })).body;
    expect(dlx.id).toBeTruthy();
    const ooo = await fo().post('/api/v1/room-blocks', { roomId: h.rooms['201'], kind: 'OOO', fromDate: D1, toDate: D3, reason: 'AC rusak' });
    expect(ooo.status).toBe(201);
    expect(ooo.body).toMatchObject({ kind: 'OOO', status: 'ACTIVE', room: { number: '201' }, fromDate: D1, toDate: D3 });
    ids.ooo201 = ooo.body.id;
    expect((await room('201')).hkStatus).toBe('OUT_OF_ORDER');
    expect((await setStatus(owner(), '201', 'VACANT_CLEAN')).body.error.code).toBe('ROOM_BLOCKED_STATUS');

    const a = (await owner().get(`/api/v1/availability?from=${D1}&to=${D3}`)).body;
    expect(a.roomTypes.find((t: { code: string }) => t.code === 'DLX').nights).toEqual([
      { date: D1, booked: 1, held: 0, ooo: 1, available: 0 },
      { date: D2, booked: 0, held: 0, ooo: 1, available: 1 },
    ]);
    expect((await owner().post('/api/v1/reservations', { guest: { fullName: 'X' }, rooms: [line('dlx', D1, D2)] })).body.error.code).toBe('NO_AVAILABILITY');
    // OOO kamar DLX kedua membuat malam D1 overbooked: FO ditolak
    expect((await fo().post('/api/v1/room-blocks', { roomId: h.rooms['202'], kind: 'OOO', fromDate: D1, toDate: D2, reason: 'Cat ulang' })).body.error.code).toBe('NO_AVAILABILITY');
    expect((await fo().post('/api/v1/room-blocks', { roomId: h.rooms['201'], kind: 'OOS', fromDate: D2, toDate: D5, reason: 'x x x' })).body.error.code).toBe('ROOM_BLOCK_OVERLAP');
    expect((await fo().post('/api/v1/room-blocks', { roomId: h.rooms['202'], kind: 'OOO', fromDate: '2026-12-14', toDate: D2, reason: 'lalu' })).body.error.code).toBe('ROOM_BLOCK_DATES');
  });

  it('blok ditolak untuk kamar in-house atau yang sudah di-assign; OOS memblokir assign tetapi tidak mengurangi inventori', async () => {
    expect((await fo().post('/api/v1/room-blocks', { roomId: h.rooms['102'], kind: 'OOS', fromDate: D2, toDate: D3, reason: 'Ganti karpet' })).body.error.code).toBe('ROOM_BLOCK_IN_HOUSE');
    const r103 = (await owner().post('/api/v1/reservations', { guest: { fullName: 'Tamu 103' }, rooms: [line('std', D3, D5, { roomId: h.rooms['103'] })] })).body;
    const assigned = await fo().post('/api/v1/room-blocks', { roomId: h.rooms['103'], kind: 'OOS', fromDate: D2, toDate: D5, reason: 'Ganti karpet' });
    expect(assigned.body.error).toMatchObject({ code: 'ROOM_BLOCK_ASSIGNED', details: { reservations: [{ id: r103.id, number: r103.number }] } });

    const oos = await fo().post('/api/v1/room-blocks', { roomId: h.rooms['104'], kind: 'OOS', fromDate: D2, toDate: D5, reason: 'Ganti karpet' });
    expect(oos.status).toBe(201);
    ids.oos104 = oos.body.id;
    expect((await room('104')).hkStatus).toBe('VACANT_CLEAN');
    const a = (await owner().get(`/api/v1/availability?from=${D2}&to=${D3}`)).body;
    expect(a.roomTypes.find((t: { code: string }) => t.code === 'STD').nights[0]).toMatchObject({ ooo: 0 });
    const blocked = await owner().post('/api/v1/reservations', { guest: { fullName: 'Ke 104' }, rooms: [line('std', D1, D3, { roomId: h.rooms['104'] })] });
    expect(blocked.body.error).toMatchObject({ code: 'ROOM_BLOCKED', details: { roomBlockId: ids.oos104 } });
    expect((await owner().get('/api/v1/room-blocks?status=ACTIVE')).body.map((b: { room: { number: string } }) => b.room.number).sort()).toEqual(['104', '201']);
  });

  it('penugasan: dibagi ke petugas, kerjakan sendiri, checklist, inspeksi lulus / tolak', async () => {
    const att = (await sup().get('/api/v1/housekeeping/attendants')).body.map((a: { id: string }) => a.id);
    expect(att).toEqual(expect.arrayContaining([ids.ra1, ids.ra2, ids.sup]));
    await sup().put('/api/v1/housekeeping/checklists', { roomTypeId: null, items: [{ label: { id: 'Ganti sprei' } }, { label: { id: 'Kamar mandi', en: 'Bathroom' } }] });
    const cl = (await sup().get('/api/v1/housekeeping/checklists')).body;
    expect(cl.general.map((i: { label: { id: string } }) => i.label.id)).toEqual(['Ganti sprei', 'Kamar mandi']);
    await sup().put('/api/v1/housekeeping/credits', { items: [{ roomTypeId: h.ids.std, cleaningCredits: 2 }] });

    await setStatus(ra1(), '103', 'VACANT_DIRTY');
    expect((await ra1().post('/api/v1/housekeeping/assignments/generate', { attendantIds: [ids.ra1] })).status).toBe(403);
    expect((await sup().post('/api/v1/housekeeping/assignments/generate', { attendantIds: [h.ids.owner] })).body.error.code).toBe('HK_ATTENDANT_INVALID');
    const g = await sup().post('/api/v1/housekeeping/assignments/generate', { attendantIds: [ids.ra1, ids.ra2] });
    expect(g.status).toBe(201);
    expect(g.body.items.map((i: { room: { number: string }; attendant: { id: string }; task: string; credits: string }) => [i.room.number, i.attendant.id, i.task, i.credits])).toEqual([
      ['101', ids.ra1, 'VACANT', '2.00'],
      ['103', ids.ra2, 'VACANT', '2.00'],
    ]);
    expect(g.body.attendants.map((a: { rooms: number; credits: string }) => [a.rooms, a.credits])).toEqual([
      [1, '2.00'],
      [1, '2.00'],
    ]);
    expect((await sup().post('/api/v1/housekeeping/assignments/generate', { attendantIds: [ids.ra1] })).body.error.code).toBe('HK_NOTHING_TO_ASSIGN');

    const [t101, t103] = g.body.items as { id: string; version: number }[];
    expect((await ra2().post(`/api/v1/housekeeping/assignments/${t101!.id}/start`, { version: t101!.version })).body.error.code).toBe('HK_NOT_YOUR_TASK');
    const started = (await ra1().post(`/api/v1/housekeeping/assignments/${t101!.id}/start`, { version: t101!.version })).body;
    expect(started).toMatchObject({ status: 'IN_PROGRESS', startedAt: expect.any(String) });
    const firstItem = cl.general[0].id as string;
    const done = (await ra1().post(`/api/v1/housekeeping/assignments/${t101!.id}/finish`, { version: started.version, done: [firstItem] })).body;
    expect(done).toMatchObject({ status: 'DONE', room: { hkStatus: 'VACANT_CLEAN' } });
    expect(done.checklist.map((c: { done: boolean }) => c.done)).toEqual([true, false]);
    expect((await ra1().post(`/api/v1/housekeeping/assignments/${t101!.id}/inspect`, { version: done.version, pass: true })).status).toBe(403);
    const ins = (await sup().post(`/api/v1/housekeeping/assignments/${t101!.id}/inspect`, { version: done.version, pass: true })).body;
    expect(ins).toMatchObject({ status: 'INSPECTED', room: { hkStatus: 'INSPECTED' } });

    const d103 = (await ra2().post(`/api/v1/housekeeping/assignments/${t103!.id}/finish`, { version: t103!.version, done: [] })).body;
    expect((await sup().post(`/api/v1/housekeeping/assignments/${t103!.id}/inspect`, { version: d103.version, pass: false })).body.error.code).toBe('VALIDATION_FAILED');
    const rej = (await sup().post(`/api/v1/housekeeping/assignments/${t103!.id}/inspect`, { version: d103.version, pass: false, note: 'Kamar mandi masih kotor' })).body;
    expect(rej).toMatchObject({ status: 'REJECTED', rejectNote: 'Kamar mandi masih kotor', room: { hkStatus: 'VACANT_DIRTY' } });
    const moved = await sup().put(`/api/v1/housekeeping/assignments/${t103!.id}`, { version: rej.version, attendantId: ids.ra1, priority: 0 });
    expect(moved.body).toMatchObject({ attendant: { id: ids.ra1 }, priority: 0 });
    expect((await ra1().post(`/api/v1/housekeeping/assignments/${t103!.id}/start`, { version: moved.body.version })).body.status).toBe('IN_PROGRESS');
    expect((await ra1().get(`/api/v1/housekeeping/assignments?attendantId=${ids.ra1}`)).body.items).toHaveLength(2);
  });

  it('requireInspection: check-in hanya ke kamar INS', async () => {
    await setSetting('housekeeping.requireInspection', true);
    await prisma.room.update({ where: { id: h.rooms['202']! }, data: { hkStatus: 'VACANT_CLEAN' } });
    const vc = await owner().post('/api/v1/stays/walk-in', { guest: { fullName: 'VC' }, rooms: [line('dlx', D1, D2, { roomId: h.rooms['202'] })] });
    expect(vc.body.error.code).toBe('ROOM_NOT_READY');
    await setSetting('housekeeping.requireInspection', false);
  });

  it('discrepancy: jenis dari status FO, muncul di checklist night audit', async () => {
    const r102 = await room('102');
    const skip = await ra1().post('/api/v1/housekeeping/discrepancies', { roomId: r102.id, observed: 'VACANT', note: 'Tidak ada barang tamu' });
    expect(skip.status).toBe(201);
    expect(skip.body).toMatchObject({ kind: 'SKIP', foOccupied: true, status: 'OPEN', reservationId: ids.stay102 });
    expect((await ra1().post('/api/v1/housekeeping/discrepancies', { roomId: h.rooms['101'], observed: 'VACANT' })).body.error.code).toBe('HK_NO_DISCREPANCY');
    expect((await room('102')).openDiscrepancy).toBe(true);
    const p = (await owner().get('/api/v1/night-audit/preview')).body;
    expect(p.checks.find((c: { code: string }) => c.code === 'HK_DISCREPANCIES')).toMatchObject({ severity: 'WARN', count: 1 });
    expect((await ra1().post(`/api/v1/housekeeping/discrepancies/${skip.body.id}/resolve`, { resolution: 'x' })).status).toBe(403);
    const ok = await sup().post(`/api/v1/housekeeping/discrepancies/${skip.body.id}/resolve`, { resolution: 'Tamu sedang keluar kota, kamar tetap dibayar' });
    expect(ok.body).toMatchObject({ status: 'RESOLVED' });
    expect((await sup().post(`/api/v1/housekeeping/discrepancies/${skip.body.id}/resolve`, { resolution: 'lagi' })).body.error.code).toBe('HK_DISCREPANCY_RESOLVED');
  });

  it('night audit: flag direset, OC → OD, OOS mulai berlaku, OOO berakhir; lepas blok → VD', async () => {
    expect((await owner().post('/api/v1/night-audit/run', { businessDate: D1 })).body.status).toBe('COMPLETED');
    expect(await room('102')).toMatchObject({ hkStatus: 'OCCUPIED_DIRTY', makeUpRoom: false, dnd: false });
    expect(await room('104')).toMatchObject({ hkStatus: 'OUT_OF_SERVICE', block: { kind: 'OOS' } });
    expect((await room('201')).hkStatus).toBe('OUT_OF_ORDER');
    const r102 = await room('102');
    expect((await owner().get(`/api/v1/housekeeping/rooms/${r102.id}/history`)).body[0]).toMatchObject({ toStatus: 'OCCUPIED_DIRTY', source: 'NIGHT_AUDIT' });

    expect((await owner().post('/api/v1/night-audit/run', { businessDate: D2 })).body.status).toBe('COMPLETED');
    expect(await room('201')).toMatchObject({ hkStatus: 'VACANT_DIRTY', block: null });
    expect((await prisma.roomBlock.findUniqueOrThrow({ where: { id: ids.ooo201! } })).status).toBe('RELEASED');

    const rel = await fo().post(`/api/v1/room-blocks/${ids.oos104}/release`);
    expect(rel.body).toMatchObject({ status: 'RELEASED', releasedAt: expect.any(String) });
    expect((await room('104')).hkStatus).toBe('VACANT_DIRTY');
    expect((await fo().post(`/api/v1/room-blocks/${ids.oos104}/release`)).body.error.code).toBe('ROOM_BLOCK_RELEASED');
  });

  it('pengaman database: riwayat append-only, blok tidak bisa diubah / dihapus / tumpang tindih', async () => {
    const log = await prisma.roomStatusLog.findFirstOrThrow({ where: { propertyId: h.ids.property } });
    await expect(prisma.roomStatusLog.update({ where: { id: log.id }, data: { note: 'x' } })).rejects.toThrow();
    await expect(prisma.roomBlock.update({ where: { id: ids.oos104! }, data: { reason: 'ubah' } })).rejects.toThrow();
    await expect(prisma.roomBlock.delete({ where: { id: ids.oos104! } })).rejects.toThrow();
    const base = { propertyId: h.ids.property, roomId: h.rooms['202']!, kind: 'OOO' as const, reason: 'x', createdBy: h.ids.owner, fromDate: new Date(`${D5}T00:00:00Z`), toDate: new Date('2026-12-22T00:00:00Z') };
    await prisma.roomBlock.create({ data: { id: '01a2b000-0000-7000-8000-0000000000b1', ...base } });
    await expect(prisma.roomBlock.create({ data: { id: '01a2b000-0000-7000-8000-0000000000b2', ...base, fromDate: new Date('2026-12-20T00:00:00Z') } })).rejects.toThrow();
  });
});
