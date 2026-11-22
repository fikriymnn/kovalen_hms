/**
 * Worker pengirim outbox (BullMQ). Satu job terjadwal "flush" berjalan setiap N detik;
 * tiap job mengirim batch sampai antrean jatuh tempo habis. Hanya aktif bila CLOUD_HUB_URL diisi.
 */
import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { Db } from '../db/prisma.js';
import { flushOutbox, type OutboxSender } from './outbox.js';

const QUEUE = 'hms-outbox';
const MAX_BATCHES_PER_RUN = 20;

export interface OutboxWorkerOptions {
  redisUrl: string;
  db: Db;
  sender: OutboxSender;
  intervalSeconds: number;
  logger: Logger;
}

export async function startOutboxWorker(options: OutboxWorkerOptions): Promise<{ close: () => Promise<void>; queue: Queue }> {
  const connection = { url: options.redisUrl, maxRetriesPerRequest: null };
  const queue = new Queue(QUEUE, { connection });
  await queue.upsertJobScheduler('flush', { every: options.intervalSeconds * 1000 }, { name: 'flush', opts: { removeOnComplete: 100, removeOnFail: 100 } });

  const worker = new Worker(
    QUEUE,
    async () => {
      let sent = 0;
      for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
        const r = await flushOutbox(options.db, options.sender);
        sent += r.sent;
        if (r.failed) {
          options.logger.warn({ failed: r.failed, error: r.error }, 'Sinkronisasi ke Cloud Hub gagal, dicoba lagi nanti');
          break;
        }
        if (r.sent === 0) break;
      }
      if (sent) options.logger.info({ sent }, 'Outbox terkirim ke Cloud Hub');
      return { sent };
    },
    { connection, concurrency: 1 },
  );
  worker.on('error', (err) => options.logger.warn({ err: err.message }, 'Worker outbox error'));

  return {
    queue,
    close: async () => {
      await worker.close();
      await queue.close();
    },
  };
}
