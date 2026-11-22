/**
 * Pencatatan ke folio. Setiap baris tagihan/pembayaran sekaligus membuat jurnal
 * lewat posting engine, di transaksi yang sama.
 */
import type { ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, ZERO, type DecimalValue } from '../../core/money.js';
import { postTransaction } from '../../core/posting/posting.service.js';
import { SETTINGS } from '../../core/settings/catalog.js';
import { getSetting } from '../../core/settings/settings.service.js';
import { toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/** Shift kasir terbuka milik user. Wajib bila setting finance.cashierShiftRequired aktif. */
export async function shiftFor(db: Db | Tx, propertyId: string, userId: string): Promise<string | null> {
  const shift = await db.cashierShift.findFirst({ where: { propertyId, userId, status: 'OPEN' }, select: { id: true } });
  if (shift) return shift.id;
  if (await getSetting(db, propertyId, SETTINGS.cashierShiftRequired)) throw new AppError(409, 'SHIFT_REQUIRED');
  return null;
}

export async function folioBalance(db: Db | Tx, folioId: string): Promise<Decimal> {
  const r = await db.folioLine.aggregate({ where: { folioId }, _sum: { amount: true } });
  return new Decimal(r._sum.amount ?? 0);
}

export interface PostLineInput {
  folioId: string;
  propertyId: string;
  businessDate: string;
  kind: 'CHARGE' | 'PAYMENT';
  code: { id: string; code: string };
  /** Nilai ke posting engine; negatif = pembalik (void) */
  inputAmount: DecimalValue;
  description: string;
  actor: ActorInfo;
  shiftId?: string | null;
  reference?: string | null;
  voidOfId?: string;
  reservationDepositId?: string;
  reservationRoomId?: string;
  nightDate?: string;
  sourceId?: string;
}

/** Posting satu baris folio + jurnalnya. CHARGE menambah saldo, PAYMENT mengurangi. */
export async function postFolioLine(tx: Tx, input: PostLineInput) {
  const amount = new Decimal(input.inputAmount);
  if (amount.isZero()) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
  const id = newId();
  const posted = await postTransaction(tx, {
    propertyId: input.propertyId,
    code: input.code.code,
    amount,
    date: input.businessDate,
    description: `${input.description}`.slice(0, 200),
    sourceModule: 'folio',
    sourceId: input.sourceId ?? input.folioId,
    createdBy: input.actor.userId,
  });
  const total = posted.plan.breakdown.total;
  const tax = posted.plan.breakdown.taxes.reduce((s, t) => s.plus(t.amount), ZERO);
  await tx.folioLine.create({
    data: {
      id,
      folioId: input.folioId,
      propertyId: input.propertyId,
      businessDate: toDbDate(input.businessDate),
      kind: input.kind,
      transactionCodeId: input.code.id,
      code: input.code.code,
      description: input.description,
      inputAmount: amount,
      baseAmount: posted.plan.breakdown.base,
      taxAmount: tax,
      amount: input.kind === 'CHARGE' ? total : total.negated(),
      journalEntryId: posted.journal.id,
      voidOfId: input.voidOfId ?? null,
      shiftId: input.shiftId ?? null,
      reference: input.reference ?? null,
      reservationDepositId: input.reservationDepositId ?? null,
      reservationRoomId: input.reservationRoomId ?? null,
      nightDate: input.nightDate ? toDbDate(input.nightDate) : null,
      createdBy: input.actor.userId,
    },
  });
  return { id, total, journal: posted.journal };
}
