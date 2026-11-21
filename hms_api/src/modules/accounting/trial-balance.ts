/**
 * Neraca saldo (trial balance) periode from..to.
 * - Akun neraca (aset, kewajiban, ekuitas): saldo awal kumulatif sejak awal.
 * - Akun laba rugi: saldo awal hanya sejak 1 Januari tahun `from` (year-to-date).
 *   Laba rugi tahun-tahun sebelumnya yang belum dijurnal tutup buku ditampilkan sebagai
 *   satu baris "laba ditahan" hitungan sistem, supaya neraca saldo tetap seimbang.
 */
import { Router } from 'express';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { Prisma, type Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { toDbDate } from '../../core/time/date.js';
import { trialBalanceQuerySchema } from './accounting.schema.js';
import { PNL_TYPES } from './accounts.resource.js';

interface Row {
  id: string;
  code: string;
  name: { id: string; en?: string };
  type: string;
  normal_balance: 'DEBIT' | 'CREDIT';
  opening: Prisma.Decimal | null;
  debit: Prisma.Decimal | null;
  credit: Prisma.Decimal | null;
}

export async function trialBalance(db: Db, propertyId: string, from: string, to: string, includeZero: boolean) {
  const yearStart = `${from.slice(0, 4)}-01-01`;
  const pnl = Prisma.join(PNL_TYPES.map((t) => Prisma.sql`${t}::account_type`));

  const rows = await db.$queryRaw<Row[]>`
    SELECT a.id, a.code, a.name, a.type::text AS type, a.normal_balance::text AS normal_balance,
           sum(CASE WHEN x.business_date < ${toDbDate(from)}::date
                     AND (a.type NOT IN (${pnl}) OR x.business_date >= ${toDbDate(yearStart)}::date)
                    THEN x.debit - x.credit END) AS opening,
           sum(CASE WHEN x.business_date >= ${toDbDate(from)}::date THEN x.debit END) AS debit,
           sum(CASE WHEN x.business_date >= ${toDbDate(from)}::date THEN x.credit END) AS credit
      FROM accounts a
      LEFT JOIN (
            SELECT l.account_id, e.business_date, l.debit, l.credit
              FROM journal_lines l
              JOIN journal_entries e ON e.id = l.entry_id
             WHERE e.property_id = ${propertyId}::uuid AND e.business_date <= ${toDbDate(to)}::date
           ) x ON x.account_id = a.id
     WHERE a.property_id = ${propertyId}::uuid AND a.is_postable
     GROUP BY a.id
     ORDER BY a.code`;

  const [prior] = await db.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
    SELECT sum(l.debit - l.credit) AS amount
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.entry_id
      JOIN accounts a ON a.id = l.account_id
     WHERE e.property_id = ${propertyId}::uuid AND a.type IN (${pnl}) AND e.business_date < ${toDbDate(yearStart)}::date`;

  const out = rows.map((r) => {
    const opening = r.opening ?? ZERO;
    const debit = r.debit ?? ZERO;
    const credit = r.credit ?? ZERO;
    return { accountId: r.id as string | null, code: r.code, name: r.name, type: r.type, normalBalance: r.normal_balance, opening, debit, credit };
  });
  const priorAmount = prior?.amount ?? ZERO;
  if (!priorAmount.isZero()) {
    out.push({
      accountId: null,
      code: '—',
      name: { id: 'Laba ditahan tahun sebelumnya (belum dijurnal tutup buku)', en: 'Prior years retained earnings (not yet closed)' },
      type: 'EQUITY',
      normalBalance: 'CREDIT',
      opening: priorAmount,
      debit: ZERO,
      credit: ZERO,
    });
  }

  let tOpening = ZERO;
  let tDebit = ZERO;
  let tCredit = ZERO;
  const result = out
    .map((r) => {
      const closing = r.opening.plus(r.debit).minus(r.credit);
      tOpening = tOpening.plus(r.opening);
      tDebit = tDebit.plus(r.debit);
      tCredit = tCredit.plus(r.credit);
      return { ...r, closing };
    })
    .filter((r) => includeZero || !(r.opening.isZero() && r.debit.isZero() && r.credit.isZero()))
    .map((r) => ({ ...r, opening: fmt(r.opening), debit: fmt(r.debit), credit: fmt(r.credit), closing: fmt(r.closing) }));
  const tClosing: Decimal = tOpening.plus(tDebit).minus(tCredit);

  return {
    from,
    to,
    rows: result,
    totals: { opening: fmt(tOpening), debit: fmt(tDebit), credit: fmt(tCredit), closing: fmt(tClosing) },
    balanced: tOpening.isZero() && tClosing.isZero() && tDebit.equals(tCredit),
  };
}

export function reportRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/trial-balance', requirePermission('journal', 'read'), async (req, res) => {
    const q = trialBalanceQuerySchema.parse(req.query);
    const propertyId = propertyOf(req).propertyId;
    const bd = (await getBusinessDate(db, propertyId)).businessDate;
    const to = q.to ?? bd;
    const from = q.from ?? `${to.slice(0, 7)}-01`;
    if (from > to) throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'from', message: 'from harus ≤ to' }]);
    res.json(await trialBalance(db, propertyId, from, to, q.includeZero));
  });
  return router;
}
