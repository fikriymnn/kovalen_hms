/**
 * Posting engine: satu transaksi hotel (room charge, F&B, pembayaran, deposit, ...)
 * → hitung service & pajak → jurnal double-entry otomatis.
 *
 * Transaction code menentukan pajak yang melekat dan posting rule per komponen:
 *   BASE   = harga dasar           (misal Dr Guest Ledger / Cr Pendapatan Kamar)
 *   <PAJAK> = tiap komponen pajak  (misal Dr Guest Ledger / Cr Utang PBJT)
 * Baris dengan akun, departemen dan sisi yang sama digabung, sehingga
 * room charge 1.000.000 menjadi: Dr Guest Ledger 1.210.000 / Cr Kamar 1.000.000,
 * Cr Service 100.000, Cr PBJT 110.000.
 * Nilai negatif (koreksi/rebate) membalik sisi debit-kredit.
 * Departemen hanya dipasang di baris akun laba rugi (pendapatan/biaya), sesuai USALI.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { postJournal, type JournalLineInput, type PostedJournal } from '../accounting/journal.service.js';
import { AppError } from '../errors/app-error.js';
import { Decimal, fmt, ZERO, type DecimalValue } from '../money.js';
import { computeCharge, type ChargeBreakdown } from '../tax/tax-engine.js';
import { resolveTaxSpecs } from '../tax/tax-rates.js';

type Tx = Prisma.TransactionClient;
type DbLike = Pick<Tx, 'transactionCode' | 'transactionCodeTax' | 'taxType' | 'postingRule' | 'account' | 'taxRate'>;

const PNL = new Set(['REVENUE', 'CONTRA_REVENUE', 'COST_OF_SALES', 'EXPENSE']);
const accountSelect = { id: true, code: true, name: true, type: true, isPostable: true, isActive: true } as const;

export interface TransactionInput {
  propertyId: string;
  /** Kode transaksi, misal "RM" */
  code: string;
  amount: DecimalValue;
  /** Tanggal transaksi (business date) YYYY-MM-DD; menentukan tarif pajak dan periode */
  date: string;
}

export interface PlannedLine {
  accountId: string;
  accountCode: string;
  accountName: unknown;
  departmentId: string | null;
  debit: Decimal;
  credit: Decimal;
  memo: string;
}

export interface TransactionPlan {
  code: { id: string; code: string; name: unknown; group: string; priceIncludesTax: boolean };
  breakdown: ChargeBreakdown;
  lines: PlannedLine[];
}

/** Hitung pajak dan susun baris jurnal tanpa menyimpan apa pun. */
export async function planTransaction(db: DbLike, input: TransactionInput): Promise<TransactionPlan> {
  // Query berurutan, tanpa include bertingkat: di dalam transaksi Prisma menjalankan
  // sub-query include secara paralel pada satu koneksi (ditolak pg@9).
  const code = await db.transactionCode.findFirst({ where: { propertyId: input.propertyId, code: input.code, isActive: true } });
  if (!code) throw new AppError(400, 'TRANSACTION_CODE_INVALID', undefined, { code: input.code }, { code: input.code });
  const taxLinks = await db.transactionCodeTax.findMany({ where: { transactionCodeId: code.id }, select: { taxTypeId: true } });
  const taxTypes = await db.taxType.findMany({ where: { id: { in: taxLinks.map((t) => t.taxTypeId) }, isActive: true } });
  const rules = await db.postingRule.findMany({ where: { transactionCodeId: code.id } });
  const accounts = await db.account.findMany({
    where: { id: { in: [...new Set(rules.flatMap((r) => [r.debitAccountId, r.creditAccountId]))] } },
    select: accountSelect,
  });
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const specs = await resolveTaxSpecs(db, taxTypes, input.date);
  const breakdown = computeCharge({ amount: input.amount, priceIncludesTax: code.priceIncludesTax, taxes: specs });

  const components: [string, Decimal][] = [['BASE', breakdown.base], ...breakdown.taxes.map((t): [string, Decimal] => [t.code, t.amount])];
  const merged = new Map<string, PlannedLine>();

  for (const [component, amount] of components) {
    if (amount.isZero()) continue;
    const rule = rules.find((r) => r.component === component);
    if (!rule) throw new AppError(409, 'POSTING_RULE_MISSING', undefined, { code: code.code, component }, { code: code.code, component });
    const debitAccount = accountById.get(rule.debitAccountId)!;
    const creditAccount = accountById.get(rule.creditAccountId)!;
    const departmentId = rule.departmentId ?? code.departmentId;
    const positive = amount.isPositive();
    const value = amount.abs();
    // nilai positif: Dr akun debit / Cr akun kredit; negatif: dibalik
    const sides: [typeof debitAccount, 'debit' | 'credit'][] = [
      [debitAccount, positive ? 'debit' : 'credit'],
      [creditAccount, positive ? 'credit' : 'debit'],
    ];
    for (const [account, side] of sides) {
      if (!account.isPostable || !account.isActive) {
        throw new AppError(409, 'POSTING_RULE_ACCOUNT_INVALID', undefined, { code: code.code, component, account: account.code });
      }
      const dept = PNL.has(account.type) ? departmentId : null;
      const key = `${account.id}|${dept ?? ''}|${side}`;
      const line = merged.get(key) ?? {
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        departmentId: dept,
        debit: ZERO,
        credit: ZERO,
        memo: '',
      };
      line[side] = line[side].plus(value);
      line.memo = line.memo ? `${line.memo}+${component}` : component;
      merged.set(key, line);
    }
  }

  return {
    code: { id: code.id, code: code.code, name: code.name, group: code.group, priceIncludesTax: code.priceIncludesTax },
    breakdown,
    lines: [...merged.values()],
  };
}

export interface PostTransactionInput extends TransactionInput {
  description: string;
  sourceModule: string;
  sourceId?: string | null;
  createdBy: string;
}

export interface PostedTransaction {
  journal: PostedJournal;
  plan: TransactionPlan;
}

/** Posting transaksi ke jurnal. Panggil di dalam transaksi bersama dokumen sumbernya (folio, bill POS, ...). */
export async function postTransaction(tx: Tx, input: PostTransactionInput): Promise<PostedTransaction> {
  const plan = await planTransaction(tx, input);
  if (plan.lines.length === 0) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
  const lines: JournalLineInput[] = plan.lines.map((l) => ({
    accountId: l.accountId,
    departmentId: l.departmentId,
    debit: l.debit,
    credit: l.credit,
    memo: `${plan.code.code} ${l.memo}`,
  }));
  const journal = await postJournal(tx, {
    propertyId: input.propertyId,
    date: input.date,
    description: input.description,
    sourceModule: input.sourceModule,
    sourceId: input.sourceId ?? null,
    createdBy: input.createdBy,
    lines,
  });
  return { journal, plan };
}

/** Bentuk JSON rencana posting untuk API. */
export function presentPlan(plan: TransactionPlan) {
  return {
    transactionCode: plan.code,
    breakdown: {
      base: fmt(plan.breakdown.base),
      taxes: plan.breakdown.taxes.map((t) => ({ code: t.code, taxable: fmt(t.taxable), rate: t.rate.toString(), amount: fmt(t.amount) })),
      total: fmt(plan.breakdown.total),
    },
    lines: plan.lines.map((l) => ({
      accountId: l.accountId,
      accountCode: l.accountCode,
      accountName: l.accountName,
      departmentId: l.departmentId,
      debit: fmt(l.debit),
      credit: fmt(l.credit),
      memo: l.memo,
    })),
  };
}
