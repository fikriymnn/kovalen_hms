import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../errors/app-error.js';
import { toDbDate } from '../time/date.js';
import type { TaxSpec } from './tax-engine.js';

type DbLike = Pick<Prisma.TransactionClient, 'taxRate'>;

/** Tarif yang berlaku pada tanggal tertentu untuk sejumlah tipe pajak. */
export async function resolveTaxSpecs(
  db: DbLike,
  taxTypes: { id: string; code: string; sequence: number }[],
  date: string,
): Promise<TaxSpec[]> {
  if (taxTypes.length === 0) return [];
  const d = toDbDate(date);
  const rates = await db.taxRate.findMany({
    where: {
      taxTypeId: { in: taxTypes.map((t) => t.id) },
      effectiveFrom: { lte: d },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  return taxTypes.map((t) => {
    const r = rates.find((x) => x.taxTypeId === t.id);
    if (!r) throw new AppError(409, 'TAX_RATE_MISSING', undefined, { tax: t.code, date }, { tax: t.code, date });
    return { code: t.code, sequence: t.sequence, rate: r.rate, base: r.base, rounding: r.rounding, scale: r.scale };
  });
}
