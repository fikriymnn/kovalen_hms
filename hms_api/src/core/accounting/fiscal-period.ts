import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../errors/app-error.js';

type DbLike = Pick<Prisma.TransactionClient, 'fiscalPeriod'>;

export const periodLabel = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;

/** Pastikan tanggal (YYYY-MM-DD) jatuh di periode fiskal yang OPEN. */
export async function assertPeriodOpen(db: DbLike, propertyId: string, date: string): Promise<void> {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const period = await db.fiscalPeriod.findUnique({ where: { propertyId_year_month: { propertyId, year: y, month: m } } });
  if (!period || period.status !== 'OPEN') {
    throw new AppError(409, 'PERIOD_NOT_OPEN', undefined, { period: periodLabel(y, m), status: period?.status ?? null }, {
      period: periodLabel(y, m),
    });
  }
}
