/**
 * Outbox sinkronisasi ke Kovalen Cloud Hub.
 *
 * Perubahan yang perlu diketahui Cloud Hub dicatat dengan enqueueOutbox(tx, ...) di dalam
 * transaksi yang sama dengan perubahan datanya: kalau transaksi batal, antrean ikut batal;
 * kalau server mati setelah commit, antrean tetap ada. Pengiriman dilakukan worker terpisah
 * saat internet tersedia (lihat outbox.worker.ts), dengan jeda yang bertambah setiap gagal.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { newId } from '../db/id.js';
import type { Db } from '../db/prisma.js';

type Tx = Prisma.TransactionClient;

export interface OutboxInput {
  propertyId: string | null;
  /** misal "property", "license" */
  entity: string;
  entityId: string;
  operation: 'UPSERT' | 'DELETE';
  payload: Prisma.InputJsonValue;
}

export async function enqueueOutbox(tx: Tx, input: OutboxInput): Promise<void> {
  await tx.syncOutbox.create({ data: { id: newId(), ...input } });
}

export interface OutboxItem {
  id: string;
  propertyId: string | null;
  entity: string;
  entityId: string;
  operation: string;
  payload: unknown;
  createdAt: Date;
}

/** Pengirim ke Cloud Hub. Lempar error bila gagal; seluruh batch dicoba ulang. */
export interface OutboxSender {
  send(items: OutboxItem[]): Promise<void>;
}

/** Jeda percobaan ulang: 30 dtk, 1, 2, 4, ... menit, maksimal 1 jam */
export function retryDelayMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 60 * 60_000);
}

export interface FlushResult {
  sent: number;
  failed: number;
  error?: string;
}

/**
 * Ambil satu batch antrean yang jatuh tempo (urut waktu dibuat) dan kirim.
 * Baris dikunci FOR UPDATE SKIP LOCKED sehingga dua worker tidak mengirim baris yang sama.
 */
export async function flushOutbox(db: Db, sender: OutboxSender, options: { batchSize?: number; now?: () => Date } = {}): Promise<FlushResult> {
  const batchSize = options.batchSize ?? 100;
  const now = options.now ?? (() => new Date());
  return db.$transaction(
    async (tx) => {
      const at = now();
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM sync_outbox
         WHERE sent_at IS NULL AND next_attempt_at <= ${at}
         ORDER BY created_at, id
         LIMIT ${batchSize}
         FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return { sent: 0, failed: 0 };
      const ids = rows.map((r) => r.id);
      const items = await tx.syncOutbox.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

      try {
        await sender.send(
          items.map((i) => ({
            id: i.id,
            propertyId: i.propertyId,
            entity: i.entity,
            entityId: i.entityId,
            operation: i.operation,
            payload: i.payload,
            createdAt: i.createdAt,
          })),
        );
      } catch (err) {
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        for (const item of items) {
          await tx.syncOutbox.update({
            where: { id: item.id },
            data: { attempts: { increment: 1 }, lastError: message, nextAttemptAt: new Date(at.getTime() + retryDelayMs(item.attempts + 1)) },
          });
        }
        return { sent: 0, failed: items.length, error: message };
      }

      await tx.syncOutbox.updateMany({ where: { id: { in: ids } }, data: { sentAt: at, attempts: { increment: 1 }, lastError: null } });
      return { sent: items.length, failed: 0 };
    },
    { timeout: 60_000 },
  );
}

export async function outboxSummary(db: Db) {
  const [pending, failing, oldest, lastSent, lastError] = await Promise.all([
    db.syncOutbox.count({ where: { sentAt: null } }),
    db.syncOutbox.count({ where: { sentAt: null, attempts: { gt: 0 } } }),
    db.syncOutbox.findFirst({ where: { sentAt: null }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    db.syncOutbox.findFirst({ where: { sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } }),
    db.syncOutbox.findFirst({ where: { sentAt: null, lastError: { not: null } }, orderBy: { nextAttemptAt: 'desc' }, select: { lastError: true, nextAttemptAt: true } }),
  ]);
  return {
    pending,
    failing,
    oldestPendingAt: oldest?.createdAt ?? null,
    lastSentAt: lastSent?.sentAt ?? null,
    lastError: lastError?.lastError ?? null,
    nextAttemptAt: lastError?.nextAttemptAt ?? null,
  };
}
