/**
 * Status kamar yang dipakai modul lain (ketersediaan, assign, check-in, night audit).
 * Sengaja tanpa import pricing.ts supaya bisa dipakai di sana tanpa import melingkar.
 */
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';

type DbLike = Db | Prisma.TransactionClient;
export type HkSource = 'HK' | 'FO' | 'NIGHT_AUDIT' | 'SYSTEM';

/**
 * Sumber + catatan perubahan status untuk riwayat (trigger rooms_status_log).
 * Wajib dipanggil di dalam transaksi yang sama dengan update `hk_status`.
 */
export async function setHkSource(tx: Prisma.TransactionClient, source: HkSource, note?: string | null) {
  await tx.$queryRaw`SELECT set_config('hms.hk_source', ${source}, true), set_config('hms.hk_note', ${note ?? ''}, true)`;
}

/** Status kamar kosong yang boleh dijual / check-in. Setting housekeeping.requireInspection: hanya INS. */
export async function readyStatuses(db: DbLike, propertyId: string): Promise<Set<string>> {
  return (await getSetting(db, propertyId, SETTINGS.requireInspection)) ? new Set(['INSPECTED']) : new Set(['VACANT_CLEAN', 'INSPECTED']);
}

/** Kamar OOO aktif per tipe per malam pada [from, to). Key: `${roomTypeId}|${date}` */
export async function oooByNight(db: DbLike, propertyId: string, from: string, to: string, roomTypeIds?: string[]): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ room_type_id: string; date: Date; n: number }[]>`
    SELECT rm.room_type_id, d::date AS date, count(*)::int AS n
      FROM generate_series(${from}::date, ${to}::date - 1, interval '1 day') AS d
      JOIN room_blocks b ON b.property_id = ${propertyId}::uuid AND b.status = 'ACTIVE' AND b.kind = 'OOO'
                        AND b.from_date <= d::date AND b.to_date > d::date
      JOIN rooms rm ON rm.id = b.room_id AND rm.is_active
     WHERE (${roomTypeIds ?? null}::uuid[] IS NULL OR rm.room_type_id = ANY(${roomTypeIds ?? null}::uuid[]))
     GROUP BY rm.room_type_id, d`;
  return new Map(rows.map((r) => [`${r.room_type_id}|${fromDbDate(r.date)}`, r.n]));
}

/** Blok OOO/OOS aktif yang bertabrakan dengan [from, to) di kamar ini. */
export async function overlappingBlock(db: DbLike, roomId: string, from: string, to: string) {
  return db.roomBlock.findFirst({
    where: { roomId, status: 'ACTIVE', fromDate: { lt: toDbDate(to) }, toDate: { gt: toDbDate(from) } },
    orderBy: { fromDate: 'asc' },
  });
}

/** Tolak assign / check-in / pindah ke kamar yang diblok selama [from, to). */
export async function assertRoomNotBlocked(db: DbLike, room: { id: string; number: string }, from: string, to: string, details: Record<string, unknown> = {}) {
  const b = await overlappingBlock(db, room.id, from, to);
  if (b) {
    throw new AppError(409, 'ROOM_BLOCKED', undefined, { ...details, roomBlockId: b.id }, { room: room.number, kind: b.kind, from: fromDbDate(b.fromDate), to: fromDbDate(b.toDate) });
  }
}
