/**
 * Test integrasi front desk: shift kasir, check-in (deposit pindah ke folio), room charge,
 * tagihan/pembayaran/void/pindah folio, perpanjang, pindah kamar, check-out, walk-in,
 * dan keseimbangan guest ledger dengan saldo folio.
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
const BD = '2026-11-20'; // Jumat

describe.skipIf(!databaseUrl)('front desk (integrasi)', () => {
  let prisma: Db;
  let app: ReturnType<typeof buildTestApp>;
  const ids = { org: newId(), p1: newId(), owner: newId(), fo: newId(), std: newId(), dlx: newId(), r101: newId(), r102: newId(), r201: newId(), guest: newId() };
  const trx: Record<string, string> = {};
  const acc: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let ratePlanId = '';
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': ids.p1 });
  const api = (who = 'fd_fo') => ({
    get: (url: string) => request(app).get(url).set(as(who)),
    post: (url: string, body: object = {}) => request(app).post(url).set(as(who)).send(body),
  });

  async function seedUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({ data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
  }
  const setRoom = (id: string, hkStatus: 'VACANT_CLEAN' | 'VACANT_DIRTY') => prisma.room.update({ where: { id }, data: { hkStatus } });
  const line = (over: Record<string, unknown> = {}) => ({ roomTypeId: ids.std, ratePlanId, arrivalDate: BD, departureDate: '2026-11-22', adults: 2, ...over });

  beforeAll(async () => {
    prisma = createPrismaClient(databaseUrl!);
    app = buildTestApp({ prisma });
    await prisma.organization.create({ data: { id: ids.org, code: `F${ids.org.slice(-6)}`, name: 'Org Front Desk' } });
    await prisma.property.create({ data: { id: ids.p1, organizationId: ids.org, code: `F1${ids.org.slice(-5)}`, name: 'Hotel Front Desk' } });
    await prisma.businessDate.create({ data: { propertyId: ids.p1, currentDate: toDbDate(BD) } });
    await prisma.fiscalPeriod.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId: ids.p1, year: 2026, month: i + 1 })) });
    const accounts: [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE', 'DEBIT' | 'CREDIT'][] = [
      ['cash', '1100', 'ASSET', 'DEBIT'],
      ['bank', '1120', 'ASSET', 'DEBIT'],
      ['card', '1130', 'ASSET', 'DEBIT'],
      ['gl', '1200', 'ASSET', 'DEBIT'],
      ['deposit', '2110', 'LIABILITY', 'CREDIT'],
      ['pbjt', '2200', 'LIABILITY', 'CREDIT'],
      ['service', '2240', 'LIABILITY', 'CREDIT'],
      ['room', '4100', 'REVENUE', 'CREDIT'],
      ['laundry', '4300', 'REVENUE', 'CREDIT'],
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
      await prisma.taxType.create({ data: { id, propertyId: ids.p1, code, name: { id: code }, sequence, rates: { create: { id: newId(), rate: '0.1', base, effectiveFrom: toDbDate('2026-01-01') } } } });
    }
    const charge = (revenue: string) => [
      { id: newId(), component: 'BASE', debitAccountId: acc.gl!, creditAccountId: revenue },
      { id: newId(), component: 'SERVICE', debitAccountId: acc.gl!, creditAccountId: acc.service! },
      { id: newId(), component: 'PBJT', debitAccountId: acc.gl!, creditAccountId: acc.pbjt! },
    ];
    const codes: [string, string, 'ROOM' | 'OTHER_REVENUE' | 'PAYMENT' | 'DEPOSIT' | 'TRANSFER', { id: string; component: string; debitAccountId: string; creditAccountId: string }[], boolean, boolean][] = [
      ['rm', 'RM', 'ROOM', charge(acc.room!), true, false],
      ['ldy', 'LDY', 'OTHER_REVENUE', charge(acc.laundry!), true, false],
      ['cash', 'CASH', 'PAYMENT', [{ id: newId(), component: 'BASE', debitAccountId: acc.cash!, creditAccountId: acc.gl! }], false, true],
      ['card', 'CARD', 'PAYMENT', [{ id: newId(), component: 'BASE', debitAccountId: acc.card!, creditAccountId: acc.gl! }], false, false],
      ['dep', 'DEPTRF', 'DEPOSIT', [{ id: newId(), component: 'BASE', debitAccountId: acc.bank!, creditAccountId: acc.deposit! }], false, false],
      ['depapp', 'DEPAPP', 'TRANSFER', [{ id: newId(), component: 'BASE', debitAccountId: acc.deposit!, creditAccountId: acc.gl! }], false, false],
    ];
    for (const [key, code, group, rules, taxed, isCash] of codes) {
      trx[key] = newId();
      await prisma.transactionCode.create({
        data: {
          id: trx[key]!,
          propertyId: ids.p1,
          code,
          name: { id: code },
          group,
          isCash,
          ...(taxed ? { taxes: { create: taxIds.map((taxTypeId) => ({ taxTypeId })) } } : {}),
          postingRules: { create: rules },
        },
      });
    }
    await prisma.roomType.createMany({
      data: [
        { id: ids.std, propertyId: ids.p1, code: 'STD', name: { id: 'Standar' }, maxAdults: 3, maxChildren: 1 },
        { id: ids.dlx, propertyId: ids.p1, code: 'DLX', name: { id: 'Deluks' }, maxAdults: 2, maxChildren: 1 },
      ],
    });
    await prisma.room.createMany({
      data: [
        { id: ids.r101, propertyId: ids.p1, roomTypeId: ids.std, number: '101' },
        { id: ids.r102, propertyId: ids.p1, roomTypeId: ids.std, number: '102' },
        { id: ids.r201, propertyId: ids.p1, roomTypeId: ids.dlx, number: '201' },
      ],
    });
    ratePlanId = newId();
    await prisma.ratePlan.create({
      data: {
        id: ratePlanId,
        propertyId: ids.p1,
        code: 'BAR',
        name: { id: 'BAR' },
        transactionCodeId: trx.rm!,
        prices: {
          create: [
            { roomTypeId: ids.std, weekdayAmount: '650000', weekendAmount: '650000' },
            { roomTypeId: ids.dlx, weekdayAmount: '1200000' },
          ],
        },
      },
    });
    await prisma.guest.create({ data: { id: ids.guest, organizationId: ids.org, fullName: 'Andi Wijaya', phone: '0811111111' } });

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
            ...['create', 'read', 'update'].flatMap((action) =>
              ['guest', 'reservation', 'stay', 'folio', 'cashier_shift'].map((feature) => ({ feature, action })),
            ),
            { feature: 'rate_plan', action: 'read' },
            { feature: 'room', action: 'read' },
          ],
        },
      },
    });
    await seedUser('fd_owner', ids.owner);
    await seedUser('fd_fo', ids.fo);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const state: { rsv?: { id: string; version: number; rooms: { id: string }[] }; folio?: string; extra?: string; lineId?: string } = {};
  const reload = async () => {
    const r = await api().get(`/api/v1/reservations/${state.rsv!.id}`);
    state.rsv = r.body;
    return r.body;
  };
  const folio = async (id = state.folio!) => (await api().get(`/api/v1/folios/${id}`)).body;

  it('shift kasir: buka sekali', async () => {
    const s = await api().post('/api/v1/cashier-shifts', { openingCash: '100000' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ status: 'OPEN', openingCash: '100000.00', expectedCash: '100000.00', businessDate: BD, summary: [] });
    expect((await api().post('/api/v1/cashier-shifts', {})).body.error.code).toBe('SHIFT_ALREADY_OPEN');
    expect((await api().get('/api/v1/cashier-shifts/current')).body.shift.id).toBe(s.body.id);
  });

  it('check-in: kamar harus siap, identitas wajib, deposit pindah ke folio', async () => {
    const r = await api().post('/api/v1/reservations', { guestId: ids.guest, rooms: [line({ roomId: ids.r101 })] });
    expect(r.status).toBe(201);
    const dep = await api().post(`/api/v1/reservations/${r.body.id}/deposits`, { version: r.body.version, transactionCodeId: trx.dep, amount: '500000' });
    expect(dep.status).toBe(201);
    state.rsv = dep.body;

    const notReady = await api().post(`/api/v1/reservations/${state.rsv!.id}/check-in`, { version: state.rsv!.version });
    expect(notReady.body.error).toMatchObject({ code: 'ROOM_NOT_READY' });
    await setRoom(ids.r101, 'VACANT_CLEAN');
    const noId = await api().post(`/api/v1/reservations/${state.rsv!.id}/check-in`, { version: state.rsv!.version });
    expect(noId.body.error.code).toBe('GUEST_ID_REQUIRED');

    const ok = await api().post(`/api/v1/reservations/${state.rsv!.id}/check-in`, { version: state.rsv!.version, guestId: { idType: 'KTP', idNumber: '3273010101900001' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'CHECKED_IN', rooms: [{ status: 'CHECKED_IN' }] });
    state.rsv = ok.body;
    state.lineId = ok.body.rooms[0].id;
    expect((await prisma.room.findUniqueOrThrow({ where: { id: ids.r101 } })).hkStatus).toBe('OCCUPIED_CLEAN');
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: ids.guest } })).idNumber).toBe('3273010101900001');

    const folios = await api().get(`/api/v1/folios?reservationId=${state.rsv!.id}`);
    expect(folios.body).toHaveLength(1);
    expect(folios.body[0]).toMatchObject({ name: 'Andi Wijaya', status: 'OPEN', balance: '-500000.00' });
    state.folio = folios.body[0].id;
    const f = await folio();
    expect(f.lines).toEqual([expect.objectContaining({ kind: 'PAYMENT', code: 'DEPAPP', amount: '-500000.00' })]);

    const inHouse = await api().get('/api/v1/stays?view=in_house');
    expect(inHouse.body).toEqual([expect.objectContaining({ room: expect.objectContaining({ number: '101' }), balance: '-500000.00', guest: expect.objectContaining({ fullName: 'Andi Wijaya' }) })]);
  });

  it('check-in reservasi yang belum datang ditolak', async () => {
    const r = await api().post('/api/v1/reservations', { guestId: ids.guest, rooms: [line({ arrivalDate: '2026-11-25', departureDate: '2026-11-26', roomId: ids.r102 })] });
    const c = await api().post(`/api/v1/reservations/${r.body.id}/check-in`, { version: r.body.version });
    expect(c.body.error.code).toBe('ARRIVAL_NOT_TODAY');
    await api().post(`/api/v1/reservations/${r.body.id}/cancel`, { version: r.body.version, reason: 'Batal test' });
  });

  it('room charge malam ini sekali saja', async () => {
    const fo = await api().post('/api/v1/stays/room-charges');
    expect(fo.status).toBe(403);
    const r = await api('fd_owner').post('/api/v1/stays/room-charges');
    expect(r.body).toEqual({ businessDate: BD, posted: 1, total: '786500.00', skipped: 0 });
    const again = await api('fd_owner').post('/api/v1/stays/room-charges');
    expect(again.body).toMatchObject({ posted: 0, skipped: 1 });
    expect((await folio()).totals.balance).toBe('286500.00');
  });

  it('tagihan, void dengan batas per role', async () => {
    const c = await api().post(`/api/v1/folios/${state.folio}/charges`, { transactionCodeId: trx.ldy, amount: '100000', description: 'Laundry 3 pcs' });
    expect(c.status).toBe(201);
    expect(c.body.totals.balance).toBe('407500.00');
    const lineId = c.body.lines.at(-1).id;

    const payCode = await api().post(`/api/v1/folios/${state.folio}/charges`, { transactionCodeId: trx.cash, amount: '1000' });
    expect(payCode.body.error.code).toBe('CHARGE_CODE_INVALID');

    const denied = await api().post(`/api/v1/folio-lines/${lineId}/void`, { reason: 'Salah kamar' });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('VOID_LIMIT_EXCEEDED');
    await prisma.approvalLimit.create({ data: { id: newId(), roleId: ids.fo, action: 'folio.void', maxAmount: '200000' } });
    const v = await api().post(`/api/v1/folio-lines/${lineId}/void`, { reason: 'Salah kamar' });
    expect(v.status).toBe(200);
    expect(v.body.totals.balance).toBe('286500.00');
    expect(v.body.lines.find((l: { id: string }) => l.id === lineId).voidedBy).not.toBeNull();
    expect((await api().post(`/api/v1/folio-lines/${lineId}/void`, { reason: 'lagi' })).body.error.code).toBe('VOID_NOT_ALLOWED');

    const depLine = v.body.lines.find((l: { code: string }) => l.code === 'DEPAPP');
    expect((await api().post(`/api/v1/folio-lines/${depLine.id}/void`, { reason: 'x x x' })).body.error.code).toBe('VOID_NOT_ALLOWED');
  });

  it('folio tambahan dan pindah tagihan', async () => {
    const f = await api().post('/api/v1/folios', { reservationRoomId: state.lineId, name: 'PT Maju Jaya' });
    expect(f.status).toBe(201);
    state.extra = f.body.id;
    const c = await api().post(`/api/v1/folios/${state.folio}/charges`, { transactionCodeId: trx.ldy, amount: '50000' });
    const lineId = c.body.lines.at(-1).id;
    const t = await api().post(`/api/v1/folio-lines/${lineId}/transfer`, { toFolioId: state.extra });
    expect(t.status).toBe(200);
    expect(t.body.totals.balance).toBe('286500.00');
    expect((await folio(state.extra)).totals.balance).toBe('60500.00');
    expect((await api().post(`/api/v1/folio-lines/${lineId}/transfer`, { toFolioId: state.extra })).body.error.code).toBe('TRANSFER_NOT_ALLOWED');
    expect((await api().post(`/api/v1/folio-lines/${lineId}/void`, { reason: 'x x x' })).body.error.code).toBe('VOID_NOT_ALLOWED');
  });

  it('perpanjang dan persingkat menginap', async () => {
    await reload();
    const ext = await api().post(`/api/v1/stays/${state.lineId}/departure`, { version: state.rsv!.version, departureDate: '2026-11-23' });
    expect(ext.status).toBe(200);
    expect(ext.body).toMatchObject({ departureDate: '2026-11-23', nights: 3 });
    expect(ext.body.rooms[0].nights).toHaveLength(3);
    const back = await api().post(`/api/v1/stays/${state.lineId}/departure`, { version: ext.body.version, departureDate: '2026-11-22' });
    expect(back.body.rooms[0].nights).toHaveLength(2);
    const tooShort = await api().post(`/api/v1/stays/${state.lineId}/departure`, { version: back.body.version, departureDate: '2026-11-20' });
    expect(tooShort.body.error.code).toBe('DEPARTURE_INVALID');
    state.rsv = back.body;
  });

  it('pindah kamar: kamar lama kotor, kamar baru terisi', async () => {
    const notReady = await api().post(`/api/v1/stays/${state.lineId}/move`, { version: state.rsv!.version, roomId: ids.r102, reason: 'AC rusak' });
    expect(notReady.body.error.code).toBe('ROOM_NOT_READY');
    await setRoom(ids.r102, 'VACANT_CLEAN');
    const m = await api().post(`/api/v1/stays/${state.lineId}/move`, { version: state.rsv!.version, roomId: ids.r102, reason: 'AC rusak' });
    expect(m.status).toBe(200);
    expect(m.body.rooms[0].room).toMatchObject({ number: '102' });
    expect((await prisma.room.findUniqueOrThrow({ where: { id: ids.r101 } })).hkStatus).toBe('VACANT_DIRTY');
    expect((await prisma.room.findUniqueOrThrow({ where: { id: ids.r102 } })).hkStatus).toBe('OCCUPIED_CLEAN');
    state.rsv = m.body;
  });

  it('check-out: saldo harus nol; folio ditutup dengan invoice', async () => {
    const blocked = await api().post(`/api/v1/stays/${state.lineId}/check-out`, { version: state.rsv!.version });
    expect(blocked.body.error.code).toBe('FOLIO_BALANCE_NOT_ZERO');

    const pay = await api().post(`/api/v1/folios/${state.folio}/payments`, { transactionCodeId: trx.cash, amount: '286500' });
    expect(pay.body.totals.balance).toBe('0.00');
    const pay2 = await api().post(`/api/v1/folios/${state.extra}/payments`, { transactionCodeId: trx.card, amount: '60500', reference: 'APPR 1234' });
    expect(pay2.body.totals.balance).toBe('0.00');

    const out = await api().post(`/api/v1/stays/${state.lineId}/check-out`, { version: state.rsv!.version });
    expect(out.status).toBe(200);
    // keluar lebih awal (rencana 22 Nov, business date 20 Nov): tanggal keluar dimajukan ke 21 Nov
    expect(out.body).toMatchObject({ status: 'CHECKED_OUT', departureDate: '2026-11-21', rooms: [{ status: 'CHECKED_OUT' }] });
    expect((await prisma.room.findUniqueOrThrow({ where: { id: ids.r102 } })).hkStatus).toBe('VACANT_DIRTY');

    const folios = await api().get(`/api/v1/folios?reservationId=${state.rsv!.id}`);
    expect(folios.body.every((f: { status: string; invoiceNumber: string | null }) => f.status === 'CLOSED' && f.invoiceNumber?.startsWith('INV/'))).toBe(true);
    const closed = await api().post(`/api/v1/folios/${state.folio}/charges`, { transactionCodeId: trx.ldy, amount: '1000' });
    expect(closed.body.error.code).toBe('FOLIO_CLOSED');
  });

  it('database menolak ubah/hapus baris folio dan baris di folio tertutup', async () => {
    const l = await prisma.folioLine.findFirstOrThrow({ where: { folioId: state.folio! } });
    await expect(prisma.folioLine.update({ where: { id: l.id }, data: { description: 'x' } })).rejects.toThrow();
    await expect(prisma.folioLine.delete({ where: { id: l.id } })).rejects.toThrow();
    await expect(
      prisma.folioLine.create({
        data: { ...l, id: newId(), voidOfId: null, reservationDepositId: null, reservationRoomId: null, nightDate: null },
      }),
    ).rejects.toThrow();
    await expect(prisma.folio.update({ where: { id: state.folio! }, data: { status: 'OPEN' } })).rejects.toThrow();
  });

  it('walk-in langsung check-in', async () => {
    const dirty = await api().post('/api/v1/stays/walk-in', { guest: { fullName: 'Budi Walk In', idType: 'KTP', idNumber: '3273999' }, rooms: [line({ roomTypeId: ids.dlx, adults: 1, departureDate: '2026-11-21', roomId: ids.r201 })] });
    expect(dirty.body.error.code).toBe('ROOM_NOT_READY');
    expect(await prisma.reservation.count({ where: { propertyId: ids.p1, source: 'WALK_IN' } })).toBe(0);
    await setRoom(ids.r201, 'VACANT_CLEAN');
    const w = await api().post('/api/v1/stays/walk-in', { guest: { fullName: 'Budi Walk In', idType: 'KTP', idNumber: '3273999' }, rooms: [line({ roomTypeId: ids.dlx, adults: 1, departureDate: '2026-11-21', roomId: ids.r201 })] });
    expect(w.status).toBe(201);
    expect(w.body).toMatchObject({ status: 'CHECKED_IN', source: 'WALK_IN', rooms: [{ status: 'CHECKED_IN', room: { number: '201' } }] });
  });

  it('rekap & tutup shift: uang tunai seharusnya = modal + tunai diterima', async () => {
    const cur = (await api().get('/api/v1/cashier-shifts/current')).body.shift;
    expect(cur.summary).toEqual([
      { code: 'CARD', isCash: false, count: 1, amount: '60500.00' },
      { code: 'CASH', isCash: true, count: 1, amount: '286500.00' },
      { code: 'DEPTRF', isCash: false, count: 1, amount: '500000.00' },
    ]);
    expect(cur.expectedCash).toBe('386500.00');
    const closed = await api().post(`/api/v1/cashier-shifts/${cur.id}/close`, { countedCash: '386000', note: 'Kurang 500' });
    expect(closed.body).toMatchObject({ status: 'CLOSED', countedCash: '386000.00', difference: '-500.00' });
    const pay = await api().post(`/api/v1/folios/${state.folio}/payments`, { transactionCodeId: trx.cash, amount: '1000' });
    expect(pay.body.error.code).toMatch(/FOLIO_CLOSED|SHIFT_REQUIRED/);
  });

  it('refund kelebihan bayar: dibatasi saldo kredit dan approval limit', async () => {
    expect((await api().post('/api/v1/cashier-shifts', { openingCash: '0' })).status).toBe(201);
    const stays = (await api().get('/api/v1/stays?view=in_house')).body as { reservation: { id: string; version: number }; id: string; folios: { id: string }[] }[];
    const walk = stays.find((s) => s.folios.length)!;
    const folioId = walk.folios[0]!.id;
    const pay = await api().post(`/api/v1/folios/${folioId}/payments`, { transactionCodeId: trx.cash, amount: '1000000' });
    expect(pay.body.totals.balance).toBe('-1000000.00');

    const noLimit = await api().post(`/api/v1/folios/${folioId}/refunds`, { transactionCodeId: trx.cash, amount: '1000000', reason: 'Batal menginap' });
    expect(noLimit.body.error.code).toBe('REFUND_LIMIT_EXCEEDED');
    await prisma.approvalLimit.create({ data: { id: newId(), roleId: ids.fo, action: 'folio.refund', maxAmount: null } });
    const tooMuch = await api().post(`/api/v1/folios/${folioId}/refunds`, { transactionCodeId: trx.cash, amount: '1000001', reason: 'Batal menginap' });
    expect(tooMuch.body.error.code).toBe('REFUND_EXCEEDS_CREDIT');
    const ok = await api().post(`/api/v1/folios/${folioId}/refunds`, { transactionCodeId: trx.cash, amount: '1000000', reason: 'Batal menginap' });
    expect(ok.status).toBe(201);
    expect(ok.body.totals.balance).toBe('0.00');

    const shift = (await api().get('/api/v1/cashier-shifts/current')).body.shift;
    expect(shift.summary).toEqual([{ code: 'CASH', isCash: true, count: 2, amount: '0.00' }]);
    const out = await api().post(`/api/v1/stays/${walk.id}/check-out`, { version: walk.reservation.version });
    expect(out.status).toBe(200);
  });

  it('guest ledger (1200) sama dengan total saldo folio', async () => {
    const gl = await prisma.journalLine.aggregate({ where: { accountId: acc.gl! }, _sum: { debit: true, credit: true } });
    const folios = await prisma.folioLine.aggregate({ where: { propertyId: ids.p1 }, _sum: { amount: true } });
    const ledger = Number(gl._sum.debit ?? 0) - Number(gl._sum.credit ?? 0);
    expect(ledger).toBe(Number(folios._sum.amount ?? 0));
  });
});
