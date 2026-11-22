/**
 * Test outbox sinkronisasi: antre dalam transaksi, urutan, retry dengan jeda,
 * tidak ada kiriman ganda, pengirim HTTP, dan worker BullMQ.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALL, FEATURES } from '../src/core/auth/permissions.js';
import { hashPassword } from '../src/core/auth/password.js';
import { newId } from '../src/core/db/id.js';
import { createPrismaClient, type Db } from '../src/core/db/prisma.js';
import { HttpCloudSender } from '../src/core/outbox/cloud-sender.js';
import { enqueueOutbox, flushOutbox, retryDelayMs, type OutboxItem, type OutboxSender } from '../src/core/outbox/outbox.js';
import { startOutboxWorker } from '../src/core/outbox/outbox.worker.js';
import { buildTestApp } from './helpers/app.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const databaseUrl = testDatabaseUrl();

class FakeSender implements OutboxSender {
  batches: OutboxItem[][] = [];
  fail: string | null = null;
  delayMs = 0;
  async send(items: OutboxItem[]) {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.fail) throw new Error(this.fail);
    this.batches.push(items);
  }
  get sentIds() {
    return this.batches.flat().map((i) => i.entityId);
  }
}

describe('retryDelayMs', () => {
  it('jeda bertambah dua kali lipat, maksimal 1 jam', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(retryDelayMs(50)).toBe(3_600_000);
  });
});

describe.skipIf(!databaseUrl)('outbox (integrasi)', () => {
  let prisma: Db;
  const enqueue = (entityId: string) =>
    prisma.$transaction((tx) => enqueueOutbox(tx, { propertyId: null, entity: 'test', entityId, operation: 'UPSERT', payload: { entityId } }));

  beforeAll(() => {
    prisma = createPrismaClient(databaseUrl!);
  });
  // Antrean dari test lain dianggap sudah terkirim agar tiap test mulai bersih
  beforeEach(async () => {
    await prisma.syncOutbox.updateMany({ where: { sentAt: null }, data: { sentAt: new Date() } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('antrean ikut batal bila transaksinya batal', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueueOutbox(tx, { propertyId: null, entity: 'test', entityId: 'batal', operation: 'UPSERT', payload: {} });
        throw new Error('batal');
      }),
    ).rejects.toThrow('batal');
    expect(await prisma.syncOutbox.count({ where: { entityId: 'batal' } })).toBe(0);
  });

  it('kirim sesuai urutan dan tandai terkirim', async () => {
    for (const id of ['a', 'b', 'c']) await enqueue(id);
    const sender = new FakeSender();
    expect(await flushOutbox(prisma, sender, { batchSize: 2 })).toEqual({ sent: 2, failed: 0 });
    expect(await flushOutbox(prisma, sender, { batchSize: 2 })).toEqual({ sent: 1, failed: 0 });
    expect(await flushOutbox(prisma, sender)).toEqual({ sent: 0, failed: 0 });
    expect(sender.sentIds).toEqual(['a', 'b', 'c']);
  });

  it('gagal: dicoba lagi setelah jeda, lalu terkirim', async () => {
    await enqueue('retry');
    const sender = new FakeSender();
    sender.fail = 'Cloud Hub membalas HTTP 503';
    const t0 = new Date();
    expect(await flushOutbox(prisma, sender, { now: () => t0 })).toMatchObject({ sent: 0, failed: 1, error: 'Cloud Hub membalas HTTP 503' });
    const row = await prisma.syncOutbox.findFirstOrThrow({ where: { entityId: 'retry' } });
    expect(row).toMatchObject({ attempts: 1, lastError: 'Cloud Hub membalas HTTP 503', sentAt: null });
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 30_000);

    sender.fail = null;
    expect(await flushOutbox(prisma, sender, { now: () => new Date(t0.getTime() + 10_000) })).toEqual({ sent: 0, failed: 0 }); // belum jatuh tempo
    expect(await flushOutbox(prisma, sender, { now: () => new Date(t0.getTime() + 31_000) })).toEqual({ sent: 1, failed: 0 });
    expect(await prisma.syncOutbox.findFirstOrThrow({ where: { entityId: 'retry' } })).toMatchObject({ attempts: 2, lastError: null });
  });

  it('dua worker bersamaan tidak mengirim baris yang sama', async () => {
    for (let i = 0; i < 10; i++) await enqueue(`c${i}`);
    const a = new FakeSender();
    const b = new FakeSender();
    a.delayMs = b.delayMs = 100;
    await Promise.all([flushOutbox(prisma, a, { batchSize: 5 }), flushOutbox(prisma, b, { batchSize: 5 })]);
    const all = [...a.sentIds, ...b.sentIds].sort();
    expect(all).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`).sort());
  });

  it('ubah profil hotel mencatat outbox; gagal tidak mencatat', async () => {
    const org = newId();
    const prop = newId();
    const role = newId();
    await prisma.organization.create({ data: { id: org, code: `O${org.slice(-6)}`, name: 'Org Outbox' } });
    await prisma.property.create({ data: { id: prop, organizationId: org, code: `O1${org.slice(-6)}`, name: 'Hotel Outbox' } });
    await prisma.role.create({
      data: { id: role, organizationId: org, code: 'OWNER', name: { id: 'Owner' }, level: 1, isSystem: true, permissions: { create: FEATURES.flatMap((f) => ALL.map((a) => ({ feature: f, action: a }))) } },
    });
    const userId = newId();
    await prisma.user.create({
      data: { id: userId, organizationId: org, username: `ob_${org.slice(-6)}`, fullName: 'x', passwordHash: await hashPassword('PasswordAwal123'), mustChangePassword: false },
    });
    await prisma.userOrgRole.create({ data: { userId, organizationId: org, roleId: role } });
    const app = buildTestApp({ prisma });
    const token = (await request(app).post('/api/v1/auth/login').send({ username: `ob_${org.slice(-6)}`, password: 'PasswordAwal123' })).body.accessToken;
    const h = { Authorization: `Bearer ${token}`, 'X-Property-Id': prop };

    expect((await request(app).patch('/api/v1/property').set(h).send({ version: 1, city: 'Bandung' })).status).toBe(200);
    expect((await request(app).patch('/api/v1/property').set(h).send({ version: 1, city: 'Garut' })).status).toBe(409);
    const rows = await prisma.syncOutbox.findMany({ where: { entityId: prop } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'property', operation: 'UPSERT', payload: { city: 'Bandung', version: 2 } });

    const status = await request(app).get('/api/v1/sync/status').set(h);
    expect(status.body).toMatchObject({ configured: false, pending: 1, failing: 0 });
  });

  it('pengirim HTTP: header lisensi, error non-2xx, tanpa lisensi ditunda', async () => {
    const received: { headers: Record<string, unknown>; body: unknown }[] = [];
    let statusCode = 200;
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body: JSON.parse(body) });
        res.writeHead(statusCode).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const item: OutboxItem = { id: 'x', propertyId: null, entity: 'test', entityId: 'x', operation: 'UPSERT', payload: {}, createdAt: new Date() };
      await new HttpCloudSender(url, async () => 'LIC-1').send([item]);
      expect(received[0]).toMatchObject({ headers: { 'x-license-id': 'LIC-1' }, body: { items: [{ entityId: 'x' }] } });
      statusCode = 500;
      await expect(new HttpCloudSender(url, async () => 'LIC-1').send([item])).rejects.toThrow('HTTP 500');
      await expect(new HttpCloudSender(url, async () => null).send([item])).rejects.toThrow('Lisensi belum terpasang');
    } finally {
      server.close();
    }
  });

  it.skipIf(!process.env.REDIS_URL)('worker BullMQ mengirim antrean secara terjadwal', async () => {
    await enqueue('bullmq');
    const sender = new FakeSender();
    const worker = await startOutboxWorker({ redisUrl: process.env.REDIS_URL!, db: prisma, sender, intervalSeconds: 5, logger: pino({ level: 'silent' }) });
    try {
      const deadline = Date.now() + 8000;
      while (!sender.sentIds.includes('bullmq') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      expect(sender.sentIds).toContain('bullmq');
    } finally {
      await worker.queue.removeJobScheduler('flush');
      await worker.close();
    }
  });
});
