/**
 * Mesin posting jurnal double-entry. Semua jurnal (manual maupun dari folio, POS, AP, ...)
 * masuk lewat postJournal() agar aturannya sama:
 *  - minimal 2 baris, tiap baris tepat satu sisi (debit atau kredit) > 0
 *  - total debit = total kredit
 *  - akun postable & aktif milik hotel; departemen/cost center konsisten
 *  - periode fiskal OPEN
 *  - nomor dari format JOURNAL hotel
 * Database juga menjaga aturan ini (trigger), sebagai lapis kedua.
 * Panggil di dalam transaksi bersama dokumen sumbernya.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { newId } from '../db/id.js';
import { AppError } from '../errors/app-error.js';
import { Decimal, fmt, ZERO, type DecimalValue } from '../money.js';
import { nextDocumentNumber } from '../numbering/numbering.service.js';
import { toDbDate } from '../time/date.js';
import { assertPeriodOpen } from './fiscal-period.js';

type Tx = Prisma.TransactionClient;

export interface JournalLineInput {
  accountId: string;
  debit?: DecimalValue;
  credit?: DecimalValue;
  departmentId?: string | null;
  costCenterId?: string | null;
  memo?: string | null;
}

export interface PostJournalInput {
  propertyId: string;
  date: string; // YYYY-MM-DD
  description: string;
  sourceModule: string; // MANUAL, FOLIO, POS, ...
  sourceId?: string | null;
  createdBy: string;
  lines: JournalLineInput[];
  reversalOfId?: string;
  /** Untuk reversal: akun yang sudah dinonaktifkan tetap boleh dipakai */
  allowInactiveAccounts?: boolean;
}

export interface PostedJournal {
  id: string;
  number: string;
}

export async function postJournal(tx: Tx, input: PostJournalInput): Promise<PostedJournal> {
  const lines = normalizeLines(input.lines);
  await assertPeriodOpen(tx, input.propertyId, input.date);
  await validateReferences(tx, input.propertyId, lines, input.allowInactiveAccounts ?? false);

  const id = newId();
  const { number } = await nextDocumentNumber(tx, input.propertyId, 'JOURNAL');
  await tx.journalEntry.create({
    data: {
      id,
      propertyId: input.propertyId,
      number,
      businessDate: toDbDate(input.date),
      sourceModule: input.sourceModule,
      sourceId: input.sourceId ?? null,
      description: input.description,
      createdBy: input.createdBy,
      ...(input.reversalOfId ? { reversalOfId: input.reversalOfId } : {}),
    },
  });
  await tx.journalLine.createMany({
    data: lines.map((l, i) => ({
      id: newId(),
      entryId: id,
      lineNo: i + 1,
      accountId: l.accountId,
      departmentId: l.departmentId,
      costCenterId: l.costCenterId,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo,
    })),
  });
  return { id, number };
}

interface NormalizedLine {
  accountId: string;
  debit: Decimal;
  credit: Decimal;
  departmentId: string | null;
  costCenterId: string | null;
  memo: string | null;
}

function normalizeLines(input: JournalLineInput[]): NormalizedLine[] {
  if (input.length < 2) throw new AppError(400, 'JOURNAL_LINE_INVALID', undefined, { reason: 'Minimal 2 baris' });
  let debit = ZERO;
  let credit = ZERO;
  const lines = input.map((l, i) => {
    const d = new Decimal(l.debit ?? 0);
    const c = new Decimal(l.credit ?? 0);
    const oneSide = (d.isZero() && c.gt(0)) || (c.isZero() && d.gt(0));
    if (!oneSide || d.isNegative() || c.isNegative() || d.decimalPlaces() > 2 || c.decimalPlaces() > 2) {
      throw new AppError(400, 'JOURNAL_LINE_INVALID', undefined, { line: i + 1, reason: 'Isi tepat satu sisi (debit atau kredit) dengan nilai > 0' });
    }
    debit = debit.plus(d);
    credit = credit.plus(c);
    return {
      accountId: l.accountId,
      debit: d,
      credit: c,
      departmentId: l.departmentId ?? null,
      costCenterId: l.costCenterId ?? null,
      memo: l.memo ?? null,
    };
  });
  if (!debit.equals(credit)) {
    throw new AppError(400, 'JOURNAL_UNBALANCED', undefined, { debit: fmt(debit), credit: fmt(credit) }, { debit: fmt(debit), credit: fmt(credit) });
  }
  return lines;
}

async function validateReferences(tx: Tx, propertyId: string, lines: NormalizedLine[], allowInactive: boolean): Promise<void> {
  const unique = <T>(xs: (T | null)[]) => [...new Set(xs.filter((x): x is T => x !== null))];
  const accountIds = unique(lines.map((l) => l.accountId));
  const accounts = await tx.account.findMany({
    where: { id: { in: accountIds }, propertyId, isPostable: true, ...(allowInactive ? {} : { isActive: true }) },
    select: { id: true },
  });
  const okAccounts = new Set(accounts.map((a) => a.id));

  const costCenterIds = unique(lines.map((l) => l.costCenterId));
  const costCenters = await tx.costCenter.findMany({
    where: { id: { in: costCenterIds }, propertyId, ...(allowInactive ? {} : { isActive: true }) },
    select: { id: true, departmentId: true },
  });
  const ccDept = new Map(costCenters.map((c) => [c.id, c.departmentId]));

  // Cost center tanpa departemen: departemen diambil dari cost center
  for (const l of lines) if (l.costCenterId && !l.departmentId) l.departmentId = ccDept.get(l.costCenterId) ?? null;

  const departmentIds = unique(lines.map((l) => l.departmentId));
  const departments = await tx.department.findMany({
    where: { id: { in: departmentIds }, propertyId, ...(allowInactive ? {} : { isActive: true }) },
    select: { id: true },
  });
  const okDepartments = new Set(departments.map((d) => d.id));

  lines.forEach((l, i) => {
    const line = i + 1;
    if (!okAccounts.has(l.accountId)) throw new AppError(400, 'INVALID_REFERENCE', undefined, { line, field: 'accountId' });
    if (l.costCenterId && !ccDept.has(l.costCenterId)) throw new AppError(400, 'INVALID_REFERENCE', undefined, { line, field: 'costCenterId' });
    if (l.departmentId && !okDepartments.has(l.departmentId)) throw new AppError(400, 'INVALID_REFERENCE', undefined, { line, field: 'departmentId' });
    if (l.costCenterId && l.departmentId !== ccDept.get(l.costCenterId)) {
      throw new AppError(400, 'JOURNAL_LINE_INVALID', undefined, { line, reason: 'Cost center bukan milik departemen ini' });
    }
  });
}

/**
 * Balik jurnal: jurnal asal menjadi REVERSED, dibuat jurnal baru dengan debit/kredit ditukar.
 * Jurnal tidak pernah diedit atau dihapus (standar audit).
 */
export async function reverseJournal(
  tx: Tx,
  input: { propertyId: string; entryId: string; date: string; reason: string; createdBy: string },
): Promise<PostedJournal> {
  const entry = await tx.journalEntry.findFirst({
    where: { id: input.entryId, propertyId: input.propertyId },
    include: { lines: { orderBy: { lineNo: 'asc' } } },
  });
  if (!entry) throw new AppError(404, 'NOT_FOUND');
  if (entry.reversalOfId) throw new AppError(409, 'JOURNAL_IS_REVERSAL');

  const marked = await tx.journalEntry.updateMany({ where: { id: entry.id, status: 'POSTED' }, data: { status: 'REVERSED' } });
  if (marked.count === 0) throw new AppError(409, 'JOURNAL_ALREADY_REVERSED');

  return postJournal(tx, {
    propertyId: input.propertyId,
    date: input.date,
    description: `Reversal ${entry.number}: ${input.reason}`,
    sourceModule: entry.sourceModule,
    sourceId: entry.sourceId,
    createdBy: input.createdBy,
    reversalOfId: entry.id,
    allowInactiveAccounts: true,
    lines: entry.lines.map((l) => ({
      accountId: l.accountId,
      departmentId: l.departmentId,
      costCenterId: l.costCenterId,
      debit: l.credit,
      credit: l.debit,
      memo: l.memo,
    })),
  });
}
