/**
 * Business date = tanggal operasional hotel. Terpisah dari jam komputer:
 * transaksi jam 01.00 sebelum night audit tetap masuk tanggal kemarin.
 * Hanya maju satu hari lewat night audit (dijaga juga oleh trigger database).
 */
import { AppError } from '../errors/app-error.js';
import type { Db } from '../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDbDate, todayIn, toDbDate } from '../time/date.js';

type DbLike = Db | Prisma.TransactionClient;

export interface BusinessDateView {
  propertyId: string;
  businessDate: string;
  lastNightAuditAt: Date | null;
}

/** Business date hotel. Dibuat otomatis (tanggal hari ini di zona hotel) bila belum ada. */
export async function getBusinessDate(db: DbLike, propertyId: string): Promise<BusinessDateView> {
  let row = await db.businessDate.findUnique({ where: { propertyId } });
  if (!row) {
    const property = await db.property.findUnique({ where: { id: propertyId }, select: { timezone: true } });
    if (!property) throw new AppError(404, 'NOT_FOUND');
    row = await db.businessDate.upsert({
      where: { propertyId },
      create: { propertyId, currentDate: toDbDate(todayIn(property.timezone)) },
      update: {},
    });
  }
  return { propertyId, businessDate: fromDbDate(row.currentDate), lastNightAuditAt: row.lastNightAuditAt };
}

/**
 * Majukan business date satu hari. Dipanggil oleh night audit di dalam transaksinya.
 * `expected` mencegah dua night audit berjalan bersamaan memajukan tanggal dua kali.
 */
export async function advanceBusinessDate(tx: Prisma.TransactionClient, propertyId: string, expected: string): Promise<string> {
  const next = addDays(expected, 1);
  const r = await tx.businessDate.updateMany({
    where: { propertyId, currentDate: toDbDate(expected) },
    data: { currentDate: toDbDate(next), lastNightAuditAt: new Date() },
  });
  if (r.count === 0) throw new AppError(409, 'BUSINESS_DATE_CHANGED');
  return next;
}
