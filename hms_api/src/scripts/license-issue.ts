/**
 * Terbitkan lisensi (untuk pengembangan dan uji skenario).
 *
 *   npm run license:issue -- --org KDG --property HDK01:60 --property HDK02:20
 *   npm run license:issue -- --org KDG --property HDK01:60 --model PERPETUAL --days 365 --install
 *   npm run license:issue -- --org KDG --property HDK01:60 --from 2025-01-01 --days 30 --install   (sudah lewat → uji read-only)
 *
 * Default memakai key DEV (hanya berlaku di server development). Untuk key lain isi
 * LICENSE_SIGNING_KEY="<public>:<private>" (base64url). Di production, lisensi diterbitkan Kovalen Cloud Hub.
 * --install langsung memasang ke database DATABASE_URL.
 */
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '../core/db/prisma.js';
import {
  DEV_LICENSE_PRIVATE_KEY,
  DEV_LICENSE_PUBLIC_KEY,
  LICENSE_MODULES,
  privateKeyFrom,
  signLicense,
  type LicensePayload,
} from '../core/license/license-format.js';
import { addDays, todayIn } from '../core/time/date.js';

const { values } = parseArgs({
  options: {
    org: { type: 'string' },
    property: { type: 'string', multiple: true },
    model: { type: 'string', default: 'SUBSCRIPTION' },
    from: { type: 'string' },
    days: { type: 'string', default: '365' },
    grace: { type: 'string', default: '14' },
    customer: { type: 'string' },
    modules: { type: 'string', default: LICENSE_MODULES.join(',') },
    install: { type: 'boolean', default: false },
  },
});

if (!values.org || !values.property?.length) {
  console.error('Pakai: npm run license:issue -- --org KDG --property HDK01:60 [--property HDK02:20] [--model SUBSCRIPTION|PERPETUAL] [--from YYYY-MM-DD] [--days 365] [--grace 14] [--install]');
  process.exit(1);
}

const validFrom = values.from ?? todayIn('Asia/Jakarta');
const payload: LicensePayload = {
  v: 1,
  id: `DEV-${randomUUID().slice(0, 8).toUpperCase()}`,
  customer: values.customer ?? `Demo ${values.org}`,
  organizationCode: values.org,
  properties: values.property.map((p) => {
    const [code, max] = p.split(':');
    if (!code || !max || !/^\d+$/.test(max)) throw new Error(`--property harus KODE:JUMLAH_KAMAR, contoh HDK01:60 (bukan "${p}")`);
    return { code, maxRooms: Number(max) };
  }),
  model: values.model as LicensePayload['model'],
  modules: values.modules.split(',').map((m) => m.trim()) as LicensePayload['modules'],
  issuedAt: new Date().toISOString(),
  validFrom,
  expiresAt: addDays(validFrom, Number(values.days) - 1),
  graceDays: Number(values.grace),
};

const [pub, priv] = process.env.LICENSE_SIGNING_KEY?.split(':') ?? [DEV_LICENSE_PUBLIC_KEY, DEV_LICENSE_PRIVATE_KEY];
const license = signLicense(payload, privateKeyFrom(pub!, priv!));

console.log(`Lisensi ${payload.id}: ${payload.model}, ${payload.validFrom} s/d ${payload.expiresAt}, ${payload.properties.map((p) => `${p.code}≤${p.maxRooms} kamar`).join(', ')}`);

if (values.install) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL belum diisi');
  const prisma = createPrismaClient(databaseUrl);
  try {
    const now = new Date();
    await prisma.licenseState.upsert({
      where: { id: 1 },
      create: { id: 1, licenseRaw: license, installedAt: now, lastSeenAt: now, lastCheckAt: now },
      update: { licenseRaw: license, installedAt: now, lastSeenAt: now, lastCheckAt: now },
    });
    console.log('Terpasang ke database. Server membaca ulang dalam 30 detik.');
  } finally {
    await prisma.$disconnect();
  }
} else {
  console.log(`\n${license}\n`);
}
