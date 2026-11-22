/**
 * Hotel kecil untuk test integrasi front office + city ledger:
 * COA minimal, SERVICE + PBJT 10%, kode transaksi (RM, CASH, CL, AR*), 2 tipe kamar, rate plan BAR, role OWNER.
 * Tiap file test memanggil sekali dengan prefix username sendiri.
 */
import request from 'supertest';
import { ALL, FEATURES } from '../../src/core/auth/permissions.js';
import { hashPassword } from '../../src/core/auth/password.js';
import { newId } from '../../src/core/db/id.js';
import type { Db } from '../../src/core/db/prisma.js';
import { toDbDate } from '../../src/core/time/date.js';
import type { buildTestApp } from './app.js';

export const PASSWORD = 'PasswordAwal123';

type Group = 'ROOM' | 'OTHER_REVENUE' | 'PAYMENT' | 'DEPOSIT' | 'TRANSFER' | 'AR_PAYMENT' | 'AR_ADJUSTMENT';

export async function createHotel(prisma: Db, app: ReturnType<typeof buildTestApp>, opts: { prefix: string; businessDate: string; rooms?: { STD: number; DLX: number } }) {
  const ids = { org: newId(), property: newId(), owner: newId(), std: newId(), dlx: newId(), ratePlan: newId() };
  const acc: Record<string, string> = {};
  const trx: Record<string, string> = {};
  const rooms: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  await prisma.organization.create({ data: { id: ids.org, code: `${opts.prefix.toUpperCase()}${ids.org.slice(-6)}`, name: `Org ${opts.prefix}` } });
  await prisma.property.create({ data: { id: ids.property, organizationId: ids.org, code: `${opts.prefix.toUpperCase()}1${ids.org.slice(-5)}`, name: `Hotel ${opts.prefix}` } });
  await prisma.businessDate.create({ data: { propertyId: ids.property, currentDate: toDbDate(opts.businessDate) } });
  const year = Number(opts.businessDate.slice(0, 4));
  await prisma.fiscalPeriod.createMany({
    data: [year, year + 1].flatMap((y) => Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId: ids.property, year: y, month: i + 1 }))),
  });
  const accounts: [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'CONTRA_REVENUE', 'DEBIT' | 'CREDIT'][] = [
    ['cash', '1100', 'ASSET', 'DEBIT'],
    ['bank', '1120', 'ASSET', 'DEBIT'],
    ['gl', '1200', 'ASSET', 'DEBIT'],
    ['cl', '1210', 'ASSET', 'DEBIT'],
    ['deposit', '2110', 'LIABILITY', 'CREDIT'],
    ['pbjt', '2200', 'LIABILITY', 'CREDIT'],
    ['service', '2240', 'LIABILITY', 'CREDIT'],
    ['room', '4100', 'REVENUE', 'CREDIT'],
    ['laundry', '4300', 'REVENUE', 'CREDIT'],
    ['allowance', '4190', 'CONTRA_REVENUE', 'DEBIT'],
  ];
  for (const [key, code, type, normalBalance] of accounts) {
    acc[key] = newId();
    await prisma.account.create({ data: { id: acc[key]!, propertyId: ids.property, code, name: { id: code }, type, normalBalance } });
  }
  const taxIds: string[] = [];
  for (const [code, sequence, base] of [
    ['SERVICE', 1, 'NET'],
    ['PBJT', 2, 'NET_PLUS_PREVIOUS'],
  ] as const) {
    const id = newId();
    taxIds.push(id);
    await prisma.taxType.create({ data: { id, propertyId: ids.property, code, name: { id: code }, sequence, rates: { create: { id: newId(), rate: '0.1', base, effectiveFrom: toDbDate(`${year}-01-01`) } } } });
  }
  const rule = (debit: string, credit: string, component = 'BASE') => ({ id: newId(), component, debitAccountId: acc[debit]!, creditAccountId: acc[credit]! });
  const codes: [string, Group, ReturnType<typeof rule>[], { taxed?: boolean; isCash?: boolean; arTransfer?: boolean }][] = [
    ['RM', 'ROOM', [rule('gl', 'room'), rule('gl', 'service', 'SERVICE'), rule('gl', 'pbjt', 'PBJT')], { taxed: true }],
    ['RMNS', 'ROOM', [rule('gl', 'room'), rule('gl', 'service', 'SERVICE'), rule('gl', 'pbjt', 'PBJT')], { taxed: true }],
    ['LDY', 'OTHER_REVENUE', [rule('gl', 'laundry')], {}],
    ['DEPTRF', 'DEPOSIT', [rule('bank', 'deposit')], {}],
    ['DEPAPP', 'TRANSFER', [rule('deposit', 'gl')], {}],
    ['CASH', 'PAYMENT', [rule('cash', 'gl')], { isCash: true }],
    ['CL', 'PAYMENT', [rule('cl', 'gl')], { arTransfer: true }],
    ['ARTRF', 'AR_PAYMENT', [rule('bank', 'cl')], {}],
    ['ARCASH', 'AR_PAYMENT', [rule('cash', 'cl')], { isCash: true }],
    ['ARADJ', 'AR_ADJUSTMENT', [rule('allowance', 'cl')], {}],
  ];
  for (const [code, group, rules, o] of codes) {
    trx[code] = newId();
    await prisma.transactionCode.create({
      data: {
        id: trx[code]!,
        propertyId: ids.property,
        code,
        name: { id: code },
        group,
        isCash: o.isCash ?? false,
        arTransfer: o.arTransfer ?? false,
        ...(o.taxed ? { taxes: { create: taxIds.map((taxTypeId) => ({ taxTypeId })) } } : {}),
        postingRules: { create: rules },
      },
    });
  }
  await prisma.roomType.createMany({
    data: [
      { id: ids.std, propertyId: ids.property, code: 'STD', name: { id: 'Standar' }, maxAdults: 3, maxChildren: 1 },
      { id: ids.dlx, propertyId: ids.property, code: 'DLX', name: { id: 'Deluks' }, maxAdults: 2, maxChildren: 1 },
    ],
  });
  const count = opts.rooms ?? { STD: 4, DLX: 1 };
  for (const [type, n, base] of [
    ['STD', count.STD, 100],
    ['DLX', count.DLX, 200],
  ] as const) {
    for (let i = 1; i <= n; i++) {
      const number = String(base + i);
      rooms[number] = newId();
      await prisma.room.create({ data: { id: rooms[number]!, propertyId: ids.property, roomTypeId: type === 'STD' ? ids.std : ids.dlx, number, hkStatus: 'VACANT_CLEAN' } });
    }
  }
  await prisma.ratePlan.create({
    data: {
      id: ids.ratePlan,
      propertyId: ids.property,
      code: 'BAR',
      name: { id: 'BAR' },
      transactionCodeId: trx.RM!,
      freeCancelDays: 1,
      cancelPenalty: 'FIRST_NIGHT',
      prices: {
        create: [
          { roomTypeId: ids.std, weekdayAmount: '500000' },
          { roomTypeId: ids.dlx, weekdayAmount: '1000000' },
        ],
      },
    },
  });
  const everything = FEATURES.flatMap((feature) => ALL.map((action) => ({ feature, action })));
  await prisma.role.create({ data: { id: ids.owner, organizationId: ids.org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: everything } } });
  for (const action of ['folio.void', 'ar.adjust', 'ar.creditOverride']) {
    await prisma.approvalLimit.create({ data: { id: newId(), roleId: ids.owner, action, maxAmount: null } });
  }

  async function addUser(username: string, roleId: string) {
    const id = newId();
    await prisma.user.create({ data: { id, organizationId: ids.org, username, fullName: username, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } });
    await prisma.userOrgRole.create({ data: { userId: id, organizationId: ids.org, roleId } });
    tokens[username] = (await request(app).post('/api/v1/auth/login').send({ username, password: PASSWORD })).body.accessToken;
    return id;
  }

  /** Role dengan izin tertentu, misal { folio: ['create', 'read'] } */
  async function addRole(code: string, grants: Record<string, string[]>) {
    const id = newId();
    await prisma.role.create({
      data: { id, organizationId: ids.org, code, name: { id: code }, level: 20, permissions: { create: Object.entries(grants).flatMap(([feature, actions]) => actions.map((action) => ({ feature, action }))) } },
    });
    return id;
  }

  const api = (who: string) => {
    const h = { Authorization: `Bearer ${tokens[who]}`, 'X-Property-Id': ids.property };
    return {
      get: (url: string) => request(app).get(url).set(h),
      post: (url: string, body: object = {}) => request(app).post(url).set(h).send(body),
      patch: (url: string, body: object = {}) => request(app).patch(url).set(h).send(body),
      put: (url: string, body: object = {}) => request(app).put(url).set(h).send(body),
    };
  };

  /** Saldo akun GL (debit − kredit) dari jurnal POSTED + REVERSED (reversal ikut terhitung) */
  async function glBalance(key: string) {
    const r = await prisma.journalLine.aggregate({ where: { accountId: acc[key]! }, _sum: { debit: true, credit: true } });
    return Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0);
  }

  return { ids, acc, trx, rooms, tokens, addUser, addRole, api, glBalance };
}
