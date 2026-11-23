/**
 * Seed hotel demo Kovalen HMS.
 *  - Organisasi KDG dengan 2 properti: HDK01 (40 kamar) dan HDK02 (10 kamar)
 *  - Departemen USALI, COA, pajak, kode transaksi + aturan posting, rate plan (BAR/BB/NRF, CORP kontrak) per properti
 *  - Perusahaan demo (TLKM, BJBTOUR, PEMKOT) + akun city ledger per hotel; TLKM punya kontrak CORP
 *  - 15 role default + user `owner` (wajib ganti password saat login pertama)
 *
 * Aman dijalankan ulang: jika organisasi KDG sudah ada, seed dilewati.
 * Jalankan: npm run db:seed
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { newId } from '../../src/core/db/id.js';
import { createPrismaClient } from '../../src/core/db/prisma.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { DEV_LICENSE_PRIVATE_KEY, DEV_LICENSE_PUBLIC_KEY, LICENSE_MODULES, privateKeyFrom, signLicense } from '../../src/core/license/license-format.js';
import { addDays } from '../../src/core/time/date.js';
import {
  ACCOUNTS,
  APPROVAL_LIMITS,
  DEPARTMENTS,
  HEADER_ACCOUNTS,
  HK_CHECKLIST,
  parentCodeOf,
  BASE_PRICES,
  COMPANIES,
  CONTRACTS,
  RATE_PLANS,
  ROLES,
  ROOM_TYPES_HDK01,
  ROOM_TYPES_HDK02,
  ROOMS_HDK01,
  ROOMS_HDK02,
  TAX_TYPES,
  TRANSACTION_CODES,
} from './data.js';

type Tx = Prisma.TransactionClient;

function devLicense(): string {
  const validFrom = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  return signLicense(
    {
      v: 1,
      id: 'DEV-SEED',
      customer: 'Kovalen Demo Group',
      organizationCode: ORG_CODE,
      properties: [
        { code: 'HDK01', maxRooms: 60 },
        { code: 'HDK02', maxRooms: 20 },
      ],
      model: 'SUBSCRIPTION',
      modules: [...LICENSE_MODULES],
      issuedAt: new Date().toISOString(),
      validFrom,
      expiresAt: addDays(validFrom, 364),
      graceDays: 14,
    },
    privateKeyFrom(DEV_LICENSE_PUBLIC_KEY, DEV_LICENSE_PRIVATE_KEY),
  );
}

const ORG_CODE = 'KDG';
const TAX_EFFECTIVE_FROM = new Date('2026-01-01T00:00:00Z');

/** Tanggal hari ini di zona waktu hotel, sebagai Date UTC tengah malam (format kolom DATE). */
function todayIn(timezone: string): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  return new Date(`${ymd}T00:00:00Z`);
}

async function seedProperty(
  tx: Tx,
  organizationId: string,
  input: {
    code: string;
    name: string;
    city: string;
    roomTypes: typeof ROOM_TYPES_HDK01;
    rooms: [number, number, number, string][];
  },
): Promise<string> {
  const timezone = 'Asia/Jakarta';
  const propertyId = newId();

  await tx.property.create({
    data: {
      id: propertyId,
      organizationId,
      code: input.code,
      name: input.name,
      legalName: 'PT Kovalen Demo Hospitality',
      city: input.city,
      timezone,
      address: `Jl. Contoh No. 1, ${input.city}`,
    },
  });

  const businessDate = todayIn(timezone);
  await tx.businessDate.create({ data: { propertyId, currentDate: businessDate } });

  // Periode fiskal tahun berjalan
  const year = businessDate.getUTCFullYear();
  await tx.fiscalPeriod.createMany({
    data: Array.from({ length: 12 }, (_, i) => ({ id: newId(), propertyId, year, month: i + 1 })),
  });

  // Gedung dan lantai
  const buildingId = newId();
  await tx.building.create({ data: { id: buildingId, propertyId, code: 'MAIN', name: 'Gedung Utama' } });
  const floorNumbers = [...new Set(input.rooms.map(([floor]) => floor))];
  const floorIds = new Map<number, string>();
  for (const floor of floorNumbers) {
    const id = newId();
    floorIds.set(floor, id);
    await tx.floor.create({
      data: { id, propertyId, buildingId, code: String(floor), name: `Lantai ${floor}`, sortOrder: floor },
    });
  }

  // Room type dan kamar
  const roomTypeIds = new Map<string, string>();
  for (const [index, rt] of input.roomTypes.entries()) {
    const id = newId();
    roomTypeIds.set(rt.code, id);
    await tx.roomType.create({
      data: { id, propertyId, code: rt.code, name: rt.name, maxAdults: rt.maxAdults, maxChildren: rt.maxChildren, sortOrder: index },
    });
  }
  const rooms: Prisma.RoomCreateManyInput[] = [];
  for (const [floor, from, to, typeCode] of input.rooms) {
    for (let number = from; number <= to; number++) {
      rooms.push({
        id: newId(),
        propertyId,
        floorId: floorIds.get(floor)!,
        roomTypeId: roomTypeIds.get(typeCode)!,
        number: String(number),
        hkStatus: 'VACANT_CLEAN',
      });
    }
  }
  await tx.room.createMany({ data: rooms });

  // Template checklist housekeeping umum
  await tx.hkChecklistItem.createMany({
    data: HK_CHECKLIST.map((label, i) => ({ id: newId(), propertyId, roomTypeId: null, label, sortOrder: i + 1 })),
  });

  // Departemen USALI
  const departmentIds = new Map<string, string>();
  for (const [index, d] of DEPARTMENTS.entries()) {
    const id = newId();
    departmentIds.set(d.code, id);
    await tx.department.create({ data: { id, propertyId, code: d.code, name: d.name, category: d.category, sortOrder: index } });
  }

  // Chart of accounts: header dulu (induk sebelum anak), lalu akun detail
  const accountIds = new Map<string, string>();
  const allAccounts = [
    ...HEADER_ACCOUNTS.map((acc) => ({ acc, isPostable: false })),
    ...ACCOUNTS.map((acc) => ({ acc, isPostable: true })),
  ];
  for (const { acc } of allAccounts) accountIds.set(acc.code, newId());
  for (const { acc, isPostable } of allAccounts) {
    const parentCode = parentCodeOf(acc.code);
    await tx.account.create({
      data: {
        id: accountIds.get(acc.code)!,
        propertyId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        normalBalance: acc.normal,
        usaliSection: acc.section ?? null,
        departmentId: acc.dept ? departmentIds.get(acc.dept)! : null,
        parentId: parentCode ? accountIds.get(parentCode)! : null,
        isPostable,
      },
    });
  }

  // Pajak
  const taxTypeIds = new Map<string, string>();
  for (const t of TAX_TYPES) {
    const id = newId();
    taxTypeIds.set(t.code, id);
    await tx.taxType.create({
      data: {
        id,
        propertyId,
        code: t.code,
        name: t.name,
        sequence: t.sequence,
        rates: { create: { id: newId(), rate: t.rate, base: t.base, effectiveFrom: TAX_EFFECTIVE_FROM } },
      },
    });
  }

  // Kode transaksi + aturan posting
  const trxIds = new Map<string, string>();
  for (const [index, trx] of TRANSACTION_CODES.entries()) {
    const departmentId = trx.dept ? departmentIds.get(trx.dept)! : null;
    const trxId = newId();
    trxIds.set(trx.code, trxId);
    await tx.transactionCode.create({
      data: {
        id: trxId,
        propertyId,
        code: trx.code,
        name: trx.name,
        group: trx.group,
        isCash: trx.isCash ?? false,
        arTransfer: trx.arTransfer ?? false,
        departmentId,
        sortOrder: index,
        taxes: { create: trx.taxes.map((code) => ({ taxTypeId: taxTypeIds.get(code)! })) },
        postingRules: {
          create: Object.entries(trx.rules).map(([component, [debit, credit]]) => ({
            id: newId(),
            component,
            debitAccountId: accountIds.get(debit)!,
            creditAccountId: accountIds.get(credit)!,
            departmentId,
          })),
        },
      },
    });
  }

  // Rate plan demo: harga per tipe kamar, hari kerja dan akhir pekan
  for (const [index, plan] of RATE_PLANS.entries()) {
    await tx.ratePlan.create({
      data: {
        id: newId(),
        propertyId,
        code: plan.code,
        name: plan.name,
        transactionCodeId: trxIds.get('RM')!,
        includesBreakfast: plan.includesBreakfast,
        freeCancelDays: plan.freeCancelDays,
        cancelPenalty: plan.cancelPenalty,
        noShowPenalty: 'noShowPenalty' in plan ? plan.noShowPenalty : 'FIRST_NIGHT',
        deposit: plan.deposit,
        restricted: 'restricted' in plan ? plan.restricted : false,
        sortOrder: index,
        prices: {
          create: input.roomTypes.map((rt) => ({
            roomTypeId: roomTypeIds.get(rt.code)!,
            weekdayAmount: String(plan.price(BASE_PRICES[rt.code]!.weekday)),
            weekendAmount: String(plan.price(BASE_PRICES[rt.code]!.weekend)),
            extraAdultAmount: '200000',
          })),
        },
      },
    });
  }

  return propertyId;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL belum diisi (cek hms_api/.env)');

  const prisma = createPrismaClient(databaseUrl);
  try {
    const existing = await prisma.organization.findUnique({ where: { code: ORG_CODE } });
    if (existing) {
      console.log(`Seed dilewati: organisasi ${ORG_CODE} sudah ada.`);
      return;
    }

    // `||` bukan `??`: SEED_OWNER_PASSWORD= (kosong) di .env harus tetap menghasilkan password acak
    const ownerPassword = process.env.SEED_OWNER_PASSWORD || randomBytes(12).toString('base64url');
    const passwordHash = await hash(ownerPassword);

    const summary = await prisma.$transaction(
      async (tx) => {
        const organizationId = newId();
        await tx.organization.create({ data: { id: organizationId, code: ORG_CODE, name: 'Kovalen Demo Group' } });

        const hdk01 = await seedProperty(tx, organizationId, {
          code: 'HDK01',
          name: 'Hotel Demo Kovalen Bandung',
          city: 'Bandung',
          roomTypes: ROOM_TYPES_HDK01,
          rooms: ROOMS_HDK01,
        });
        const hdk02 = await seedProperty(tx, organizationId, {
          code: 'HDK02',
          name: 'Hotel Demo Kovalen Lembang',
          city: 'Lembang',
          roomTypes: ROOM_TYPES_HDK02,
          rooms: ROOMS_HDK02,
        });

        // Perusahaan demo (berlaku untuk organisasi) + akun city ledger di tiap hotel
        for (const c of COMPANIES) {
          const companyId = newId();
          await tx.company.create({
            data: { id: companyId, organizationId, code: c.code, name: c.name, type: c.type, city: c.city, contactName: c.contactName, phone: c.phone, email: c.email },
          });
          for (const propertyId of [hdk01, hdk02]) {
            await tx.arAccount.create({
              data: { id: newId(), propertyId, companyId, code: c.code, creditLimit: c.creditLimit, termDays: c.termDays, billingEmail: c.email },
            });
            for (const k of CONTRACTS.filter((x) => x.company === c.code)) {
              const plan = await tx.ratePlan.findFirstOrThrow({ where: { propertyId, code: k.ratePlan }, select: { id: true } });
              await tx.companyRatePlan.create({ data: { companyId, ratePlanId: plan.id } });
            }
          }
        }

        // Role default + izin
        const roleIds = new Map<string, string>();
        for (const role of ROLES) {
          const id = newId();
          roleIds.set(role.code, id);
          await tx.role.create({
            data: {
              id,
              organizationId,
              code: role.code,
              name: role.name,
              level: role.level,
              isSystem: true,
              permissions: {
                create: Object.entries(role.grants).flatMap(([feature, actions]) =>
                  (actions ?? []).map((action) => ({ feature, action })),
                ),
              },
              approvalLimits: { create: (APPROVAL_LIMITS[role.code] ?? []).map((l) => ({ id: newId(), ...l })) },
            },
          });
        }

        // User owner dengan akses tingkat organisasi
        const ownerId = newId();
        await tx.user.create({
          data: {
            id: ownerId,
            organizationId,
            username: 'owner',
            fullName: 'Owner Demo',
            passwordHash,
            mustChangePassword: true,
            orgRoles: { create: { organizationId, roleId: roleIds.get('OWNER')! } },
          },
        });

        // Lisensi demo (key DEV, hanya berlaku di server development): subscription 1 tahun
        await tx.licenseState.upsert({
          where: { id: 1 },
          create: { id: 1, licenseRaw: devLicense(), installedAt: new Date(), lastSeenAt: new Date() },
          update: { licenseRaw: devLicense(), installedAt: new Date(), lastSeenAt: new Date() },
        });

        await tx.auditLog.create({
          data: { id: newId(), category: 'SYSTEM', action: 'seed.demo', after: { organization: ORG_CODE, properties: ['HDK01', 'HDK02'] } },
        });

        return { hdk01, hdk02 };
      },
      { timeout: 60_000 },
    );

    const [rooms, accounts, roles] = await Promise.all([prisma.room.count(), prisma.account.count(), prisma.role.count()]);
    console.log('Seed hotel demo selesai');
    console.log(`  Properti : HDK01 (${summary.hdk01}), HDK02 (${summary.hdk02})`);
    console.log(`  Kamar    : ${rooms}`);
    console.log(`  Akun COA : ${accounts}`);
    console.log(`  Role     : ${roles}`);
    console.log('  Lisensi  : demo subscription 1 tahun (key dev; npm run license:issue untuk skenario lain)');
    console.log('  Login    : username "owner"');
    if (!process.env.SEED_OWNER_PASSWORD) {
      console.log(`  Password : ${ownerPassword}   ← catat sekarang; wajib diganti saat login pertama`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
