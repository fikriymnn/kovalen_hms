/**
 * City ledger (piutang usaha / AR).
 *  - Transfer CL dari folio → invoice AR (jurnal Dr City Ledger / Cr Guest Ledger dibuat oleh posting CL)
 *  - Pembayaran AR (Dr kas/bank / Cr City Ledger), dialokasikan ke invoice; sisa = kredit akun (unapplied)
 *  - Credit note (Dr allowance / Cr City Ledger), dibatasi approval limit `ar.adjust`
 *  - Statement per periode dan aging 30/60/90+ menurut business date
 *
 * Semua perubahan saldo satu akun dikunci bergiliran (advisory lock per akun) di dalam transaksi.
 */
import type { z } from 'zod';
import { reverseJournal } from '../../core/accounting/journal.service.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import type { ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { postTransaction } from '../../core/posting/posting.service.js';
import { addDays, fromDbDate, toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { shiftFor } from '../front-desk/ledger.js';
import type {
  allocateSchema,
  arAccountQuerySchema,
  arInvoiceQuerySchema,
  arPaymentQuerySchema,
  arPaymentSchema,
  createArAccountSchema,
  creditNoteSchema,
  updateArAccountSchema,
} from './city-ledger.schema.js';

type Tx = Prisma.TransactionClient;
type DbLike = Db | Tx;

const dayDiff = (from: string, to: string) => Math.round((toDbDate(to).getTime() - toDbDate(from).getTime()) / 86_400_000);

export async function lockArAccount(tx: Tx, accountId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ar:${accountId}`}, 0))`;
}

export interface AccountBalance {
  outstanding: Decimal;
  overdue: Decimal;
  unapplied: Decimal;
  openInvoices: number;
}

/** Saldo per akun AR: sisa invoice OPEN, bagian yang lewat jatuh tempo, dan pembayaran yang belum dialokasikan. */
export async function accountBalances(db: DbLike, propertyId: string, businessDate: string, accountIds?: string[]): Promise<Map<string, AccountBalance>> {
  const rows = await db.$queryRaw<{ id: string; outstanding: string; overdue: string; unapplied: string; open_invoices: number }[]>`
    SELECT a.id,
           COALESCE((SELECT sum(i.amount - i.settled_amount) FROM ar_invoices i WHERE i.ar_account_id = a.id AND i.status = 'OPEN'), 0)::text AS outstanding,
           COALESCE((SELECT sum(i.amount - i.settled_amount) FROM ar_invoices i
                      WHERE i.ar_account_id = a.id AND i.status = 'OPEN' AND i.due_date < ${businessDate}::date), 0)::text AS overdue,
           COALESCE((SELECT sum(p.amount - p.allocated_amount) FROM ar_payments p WHERE p.ar_account_id = a.id AND p.voided_at IS NULL), 0)::text AS unapplied,
           (SELECT count(*)::int FROM ar_invoices i WHERE i.ar_account_id = a.id AND i.status = 'OPEN') AS open_invoices
      FROM ar_accounts a
     WHERE a.property_id = ${propertyId}::uuid
       AND (${accountIds ?? null}::uuid[] IS NULL OR a.id = ANY(${accountIds ?? null}::uuid[]))`;
  return new Map(
    rows.map((r) => [
      r.id,
      { outstanding: new Decimal(r.outstanding), overdue: new Decimal(r.overdue), unapplied: new Decimal(r.unapplied), openInvoices: r.open_invoices },
    ]),
  );
}

const balanceOf = (b: AccountBalance | undefined) => (b ? b.outstanding.minus(b.unapplied) : ZERO);

/** Batas nilai per role (approval limit): null = tanpa batas; tidak ada baris = tidak boleh. */
export async function assertApprovalLimit(db: DbLike, actor: ActorInfo, action: string, amount: Decimal, code: string): Promise<void> {
  const limit = await db.approvalLimit.findUnique({ where: { roleId_action: { roleId: actor.property.role.id, action } } });
  if (limit && (limit.maxAmount === null || amount.lte(limit.maxAmount))) return;
  throw new AppError(403, code, undefined, { limit: limit?.maxAmount ? fmt(limit.maxAmount) : null }, { limit: limit?.maxAmount ? fmt(limit.maxAmount) : '0' });
}

const audit = (tx: Tx, actor: ActorInfo, action: string, entity: string, entityId: string, after: object, reason?: string, category: 'DATA' | 'APPROVAL' = 'DATA') =>
  recordAudit(tx, {
    category,
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity,
    entityId,
    after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
    ...(reason ? { reason } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

// ---------- Transfer folio → city ledger ----------
export interface CityLedgerTransfer {
  arAccountId: string;
  /** Lewati credit limit (butuh city_ledger:approve + approval limit ar.creditOverride) */
  overrideCreditLimit: boolean;
  canApprove: boolean;
}

/**
 * Cek akun AR sebelum transfer CL: aktif, tidak ditahan, dan saldo baru tidak melewati credit limit.
 * Panggil di dalam transaksi; akun terkunci sampai transaksi selesai.
 */
export async function assertTransferAllowed(tx: Tx, actor: ActorInfo, t: CityLedgerTransfer, amount: Decimal, businessDate: string) {
  const propertyId = actor.property.propertyId;
  const account = await tx.arAccount.findFirst({ where: { id: t.arAccountId, propertyId, isActive: true }, include: { company: { select: { name: true, isActive: true } } } });
  if (!account || !account.company.isActive) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'arAccountId' });
  if (account.creditHold) throw new AppError(409, 'AR_ACCOUNT_ON_HOLD', undefined, undefined, { account: account.code });
  await lockArAccount(tx, account.id);
  if (account.creditLimit !== null) {
    const balance = balanceOf((await accountBalances(tx, propertyId, businessDate, [account.id])).get(account.id));
    const after = balance.plus(amount);
    const excess = after.minus(account.creditLimit);
    if (excess.gt(0)) {
      const available = new Decimal(account.creditLimit).minus(balance);
      if (!t.overrideCreditLimit) {
        throw new AppError(409, 'AR_CREDIT_LIMIT_EXCEEDED', undefined, { available: fmt(available), limit: fmt(account.creditLimit) }, { account: account.code, available: fmt(available.isNegative() ? ZERO : available) });
      }
      if (!t.canApprove) throw new AppError(403, 'FORBIDDEN');
      await assertApprovalLimit(tx, actor, 'ar.creditOverride', excess, 'AR_CREDIT_OVERRIDE_LIMIT');
      await audit(tx, actor, 'ar.credit_override', 'ar_account', account.id, { amount: fmt(amount), limit: fmt(account.creditLimit), excess: fmt(excess) }, undefined, 'APPROVAL');
    }
  }
  return account;
}

/** Buat invoice AR dari baris pembayaran CL di folio. */
export async function createFolioInvoice(
  tx: Tx,
  actor: ActorInfo,
  input: { account: { id: string; termDays: number }; folio: { id: string; number: string; name: string }; room: string | null; lineId: string; amount: Decimal; businessDate: string; journalEntryId: string },
) {
  const propertyId = actor.property.propertyId;
  const { number } = await nextDocumentNumber(tx, propertyId, 'AR_INVOICE');
  const id = newId();
  const description = [input.folio.number, input.folio.name, input.room ? `Kamar ${input.room}` : null].filter(Boolean).join(' · ').slice(0, 200);
  await tx.arInvoice.create({
    data: {
      id,
      propertyId,
      arAccountId: input.account.id,
      number,
      folioId: input.folio.id,
      folioLineId: input.lineId,
      description,
      invoiceDate: toDbDate(input.businessDate),
      dueDate: toDbDate(addDays(input.businessDate, input.account.termDays)),
      amount: input.amount,
      journalEntryId: input.journalEntryId,
      createdBy: actor.userId,
    },
  });
  await audit(tx, actor, 'ar.invoice_create', 'ar_invoice', id, { number, account: input.account.id, folio: input.folio.number, amount: fmt(input.amount) });
  return { id, number };
}

/** Void transfer CL: invoice AR ikut VOID. Ditolak bila invoice sudah dibayar sebagian / diberi credit note. */
export async function voidFolioInvoice(tx: Tx, actor: ActorInfo, folioLineId: string): Promise<void> {
  const inv = await tx.arInvoice.findUnique({ where: { folioLineId } });
  if (!inv) return;
  await lockArAccount(tx, inv.arAccountId);
  const r = await tx.arInvoice.updateMany({
    where: { id: inv.id, status: 'OPEN', settledAmount: 0 },
    data: { status: 'VOID', voidedAt: new Date(), voidedBy: actor.userId },
  });
  if (r.count === 0) throw new AppError(409, 'AR_INVOICE_SETTLED', undefined, undefined, { invoice: inv.number });
  await audit(tx, actor, 'ar.invoice_void', 'ar_invoice', inv.id, { number: inv.number, folioLineId });
}

// ---------- Layanan ----------
export class ArService {
  constructor(private readonly db: Db) {}

  private bd(propertyId: string) {
    return getBusinessDate(this.db, propertyId).then((b) => b.businessDate);
  }

  // ----- Akun -----
  private presentAccount(
    a: Prisma.ArAccountGetPayload<{ include: { company: { select: { id: true; code: true; name: true; type: true } } } }>,
    b: AccountBalance | undefined,
  ) {
    const balance = balanceOf(b);
    const { createdBy: _c, updatedBy: _u, companyId: _co, creditLimit, ...rest } = a;
    return {
      ...rest,
      creditLimit: creditLimit === null ? null : fmt(creditLimit),
      outstanding: fmt(b?.outstanding ?? ZERO),
      overdue: fmt(b?.overdue ?? ZERO),
      unapplied: fmt(b?.unapplied ?? ZERO),
      balance: fmt(balance),
      available: creditLimit === null ? null : fmt(new Decimal(creditLimit).minus(balance)),
      openInvoices: b?.openInvoices ?? 0,
    };
  }

  private readonly companySelect = { company: { select: { id: true, code: true, name: true, type: true } } } as const;

  async listAccounts(propertyId: string, q: z.infer<typeof arAccountQuerySchema>) {
    const rows = await this.db.arAccount.findMany({
      where: {
        propertyId,
        ...(q.includeInactive ? {} : { isActive: true }),
        ...(q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { company: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
      },
      include: this.companySelect,
      orderBy: [{ company: { name: 'asc' } }],
    });
    const balances = await accountBalances(this.db, propertyId, await this.bd(propertyId), rows.map((r) => r.id));
    const list = rows.map((r) => this.presentAccount(r, balances.get(r.id)));
    return q.withBalance ? list.filter((a) => a.balance !== '0.00' || a.openInvoices > 0) : list;
  }

  async getAccount(propertyId: string, id: string) {
    const row = await this.db.arAccount.findFirst({ where: { id, propertyId }, include: this.companySelect });
    if (!row) throw new AppError(404, 'NOT_FOUND');
    const balances = await accountBalances(this.db, propertyId, await this.bd(propertyId), [id]);
    return this.presentAccount(row, balances.get(id));
  }

  async createAccount(actor: ActorInfo, body: z.infer<typeof createArAccountSchema>) {
    const { propertyId, organizationId } = actor.property;
    const company = await this.db.company.findFirst({ where: { id: body.companyId, organizationId, isActive: true } });
    if (!company) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'companyId' });
    if (await this.db.arAccount.findFirst({ where: { propertyId, companyId: company.id }, select: { id: true } })) {
      throw new AppError(409, 'AR_ACCOUNT_EXISTS', undefined, undefined, { company: company.name });
    }
    const id = newId();
    const { companyId, code, ...rest } = body;
    await this.db.$transaction(async (tx) => {
      await tx.arAccount.create({ data: { id, propertyId, companyId, code: code ?? company.code, ...rest, createdBy: actor.userId, updatedBy: actor.userId } });
      await audit(tx, actor, 'ar.account_create', 'ar_account', id, { ...body, code: code ?? company.code });
    });
    return this.getAccount(propertyId, id);
  }

  async updateAccount(actor: ActorInfo, id: string, body: z.infer<typeof updateArAccountSchema>) {
    const { propertyId } = actor.property;
    const current = await this.getAccount(propertyId, id);
    const { version, ...changes } = body;
    await this.db.$transaction(async (tx) => {
      const r = await tx.arAccount.updateMany({ where: { id, propertyId, version }, data: { ...changes, version: { increment: 1 }, updatedBy: actor.userId } });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, (current as Record<string, unknown>)[k]]));
      await recordAudit(tx, {
        category: 'DATA',
        action: 'ar.account_update',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'ar_account',
        entityId: id,
        before: JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue,
        after: JSON.parse(JSON.stringify(changes)) as Prisma.InputJsonValue,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return this.getAccount(propertyId, id);
  }

  private async account(propertyId: string, id: string) {
    const a = await this.db.arAccount.findFirst({ where: { id, propertyId }, include: { company: { select: { name: true } } } });
    if (!a) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'arAccountId' });
    return a;
  }

  // ----- Invoice -----
  private presentInvoice(
    i: Prisma.ArInvoiceGetPayload<{ include: { arAccount: { select: { id: true; code: true; company: { select: { name: true } } } }; folio: { select: { id: true; number: true; name: true } } } }>,
    bd: string,
  ) {
    const open = i.status === 'OPEN' ? new Decimal(i.amount).minus(i.settledAmount) : ZERO;
    const due = fromDbDate(i.dueDate);
    return {
      id: i.id,
      number: i.number,
      account: { id: i.arAccount.id, code: i.arAccount.code, companyName: i.arAccount.company.name },
      folio: i.folio,
      description: i.description,
      invoiceDate: fromDbDate(i.invoiceDate),
      dueDate: due,
      amount: fmt(i.amount),
      settledAmount: fmt(i.settledAmount),
      openAmount: fmt(open),
      status: i.status,
      daysOverdue: i.status === 'OPEN' && due < bd ? dayDiff(due, bd) : 0,
    };
  }

  private readonly invoiceInclude = {
    arAccount: { select: { id: true, code: true, company: { select: { name: true } } } },
    folio: { select: { id: true, number: true, name: true } },
  } as const;

  async listInvoices(propertyId: string, q: z.infer<typeof arInvoiceQuerySchema>) {
    const bd = await this.bd(propertyId);
    const where: Prisma.ArInvoiceWhereInput = {
      propertyId,
      ...(q.arAccountId ? { arAccountId: q.arAccountId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue ? { status: 'OPEN', dueDate: { lt: toDbDate(bd) } } : {}),
      ...(q.q
        ? {
            OR: [
              { number: { contains: q.q, mode: 'insensitive' } },
              { description: { contains: q.q, mode: 'insensitive' } },
              { folio: { number: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const rows = await this.db.arInvoice.findMany({ where, include: this.invoiceInclude, orderBy: [{ invoiceDate: 'desc' }, { number: 'desc' }], skip: q.offset, take: q.limit });
    const total = await this.db.arInvoice.count({ where });
    return { items: rows.map((r) => this.presentInvoice(r, bd)), total, limit: q.limit, offset: q.offset };
  }

  async getInvoice(propertyId: string, id: string) {
    const bd = await this.bd(propertyId);
    const i = await this.db.arInvoice.findFirst({ where: { id, propertyId }, include: this.invoiceInclude });
    if (!i) throw new AppError(404, 'NOT_FOUND');
    // rincian tagihan folio asal (tanpa pembayaran dan baris yang di-void)
    const lines = i.folioId ? await this.db.folioLine.findMany({ where: { folioId: i.folioId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : [];
    const voided = new Set(lines.flatMap((l) => (l.voidOfId ? [l.voidOfId, l.id] : [])));
    const charges = lines.filter((l) => !voided.has(l.id) && (l.kind === 'CHARGE' || l.kind === 'TRANSFER') && !l.amount.isZero());
    const allocations = await this.db.arAllocation.findMany({ where: { invoiceId: id }, include: { payment: { select: { id: true, number: true, paymentDate: true, voidedAt: true } } }, orderBy: { createdAt: 'asc' } });
    const notes = await this.db.arCreditNote.findMany({ where: { invoiceId: id }, orderBy: { createdAt: 'asc' } });
    return {
      ...this.presentInvoice(i, bd),
      voidedAt: i.voidedAt,
      createdAt: i.createdAt,
      folioLines: charges.map((l) => ({ businessDate: fromDbDate(l.businessDate), code: l.code, description: l.description, amount: fmt(l.amount) })),
      settlements: [
        ...allocations.map((a) => ({
          kind: 'PAYMENT' as const,
          id: a.payment.id,
          number: a.payment.number,
          date: fromDbDate(a.payment.paymentDate),
          amount: fmt(a.amount),
          voided: a.payment.voidedAt !== null,
        })),
        ...notes.map((n) => ({ kind: 'CREDIT_NOTE' as const, id: n.id, number: n.number, date: fromDbDate(n.noteDate), amount: fmt(n.amount), voided: false })),
      ],
    };
  }

  // ----- Pembayaran -----
  /** Alokasikan nilai ke invoice OPEN milik akun. Panggil di dalam transaksi setelah lockArAccount. */
  private async allocate(tx: Tx, actor: ActorInfo, payment: { id: string; arAccountId: string; remaining: Decimal }, items: { invoiceId: string; amount: string }[]) {
    const seen = new Set<string>();
    let total = ZERO;
    for (const item of items) {
      if (seen.has(item.invoiceId)) throw new AppError(400, 'AR_ALLOCATION_DUPLICATE');
      seen.add(item.invoiceId);
      const amount = new Decimal(item.amount);
      if (amount.lte(0)) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
      const inv = await tx.arInvoice.findFirst({ where: { id: item.invoiceId, arAccountId: payment.arAccountId } });
      if (!inv) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'invoiceId', invoiceId: item.invoiceId });
      const open = new Decimal(inv.amount).minus(inv.settledAmount);
      if (inv.status !== 'OPEN' || amount.gt(open)) {
        throw new AppError(409, 'AR_ALLOCATION_EXCEEDS_INVOICE', undefined, { invoiceId: inv.id, open: fmt(inv.status === 'OPEN' ? open : ZERO) }, { invoice: inv.number, open: fmt(inv.status === 'OPEN' ? open : ZERO) });
      }
      total = total.plus(amount);
      if (total.gt(payment.remaining)) throw new AppError(409, 'AR_ALLOCATION_EXCEEDS_PAYMENT', undefined, { remaining: fmt(payment.remaining) }, { remaining: fmt(payment.remaining) });
      const settled = new Decimal(inv.settledAmount).plus(amount);
      await tx.arAllocation.create({ data: { id: newId(), paymentId: payment.id, invoiceId: inv.id, amount, createdBy: actor.userId } });
      await tx.arInvoice.update({ where: { id: inv.id }, data: { settledAmount: settled, status: settled.equals(inv.amount) ? 'PAID' : 'OPEN' } });
    }
    return total;
  }

  async createPayment(actor: ActorInfo, body: z.infer<typeof arPaymentSchema>) {
    const { propertyId } = actor.property;
    const account = await this.account(propertyId, body.arAccountId);
    if (!account.isActive) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'arAccountId' });
    const code = await this.db.transactionCode.findFirst({ where: { id: body.transactionCodeId, propertyId, isActive: true } });
    if (!code || code.group !== 'AR_PAYMENT') throw new AppError(400, 'AR_PAYMENT_CODE_INVALID');
    const amount = new Decimal(body.amount);
    if (amount.lte(0)) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
    const bd = await this.bd(propertyId);
    // uang tunai masuk laci kasir → wajib tercatat di shift (bila setting finance.cashierShiftRequired)
    const shiftId = code.isCash ? await shiftFor(this.db, propertyId, actor.userId) : null;
    const id = newId();
    await this.db.$transaction(async (tx) => {
      await lockArAccount(tx, account.id);
      const { number } = await nextDocumentNumber(tx, propertyId, 'RECEIPT');
      const posted = await postTransaction(tx, {
        propertyId,
        code: code.code,
        amount,
        date: bd,
        description: `Pelunasan AR ${number} · ${account.company.name}`.slice(0, 200),
        sourceModule: 'ar',
        sourceId: id,
        createdBy: actor.userId,
      });
      await tx.arPayment.create({
        data: {
          id,
          propertyId,
          arAccountId: account.id,
          number,
          paymentDate: toDbDate(bd),
          transactionCodeId: code.id,
          amount,
          reference: body.reference ?? null,
          note: body.note ?? null,
          journalEntryId: posted.journal.id,
          shiftId,
          createdBy: actor.userId,
        },
      });
      const allocated = await this.allocate(tx, actor, { id, arAccountId: account.id, remaining: amount }, body.allocations);
      if (!allocated.isZero()) await tx.arPayment.update({ where: { id }, data: { allocatedAmount: allocated } });
      await audit(tx, actor, 'ar.payment', 'ar_payment', id, { number, account: account.code, code: code.code, amount: fmt(amount), allocated: fmt(allocated), journal: posted.journal.number });
    });
    return this.getPayment(propertyId, id);
  }

  async allocatePayment(actor: ActorInfo, id: string, body: z.infer<typeof allocateSchema>) {
    const { propertyId } = actor.property;
    const p = await this.db.arPayment.findFirst({ where: { id, propertyId } });
    if (!p) throw new AppError(404, 'NOT_FOUND');
    if (p.voidedAt) throw new AppError(409, 'AR_PAYMENT_VOIDED', undefined, undefined, { payment: p.number });
    await this.db.$transaction(async (tx) => {
      await lockArAccount(tx, p.arAccountId);
      const fresh = await tx.arPayment.findUniqueOrThrow({ where: { id } });
      const remaining = new Decimal(fresh.amount).minus(fresh.allocatedAmount);
      const allocated = await this.allocate(tx, actor, { id, arAccountId: p.arAccountId, remaining }, body.allocations);
      await tx.arPayment.update({ where: { id }, data: { allocatedAmount: new Decimal(fresh.allocatedAmount).plus(allocated) } });
      await audit(tx, actor, 'ar.allocate', 'ar_payment', id, { number: p.number, allocations: body.allocations });
    });
    return this.getPayment(propertyId, id);
  }

  /** Void pembayaran (misal transfer ditolak bank): jurnal pembalik di business date, alokasi dilepas, invoice kembali OPEN. */
  async voidPayment(actor: ActorInfo, id: string, reason: string) {
    const { propertyId } = actor.property;
    const p = await this.db.arPayment.findFirst({ where: { id, propertyId } });
    if (!p) throw new AppError(404, 'NOT_FOUND');
    if (p.voidedAt) throw new AppError(409, 'AR_PAYMENT_VOIDED', undefined, undefined, { payment: p.number });
    const bd = await this.bd(propertyId);
    await this.db.$transaction(async (tx) => {
      await lockArAccount(tx, p.arAccountId);
      const reversal = await reverseJournal(tx, { propertyId, entryId: p.journalEntryId, date: bd, reason: `Void ${p.number}: ${reason}`.slice(0, 200), createdBy: actor.userId });
      const allocations = await tx.arAllocation.findMany({ where: { paymentId: id } });
      for (const a of allocations) {
        const inv = await tx.arInvoice.findUniqueOrThrow({ where: { id: a.invoiceId } });
        await tx.arInvoice.update({ where: { id: inv.id }, data: { settledAmount: new Decimal(inv.settledAmount).minus(a.amount), status: 'OPEN' } });
      }
      const r = await tx.arPayment.updateMany({
        where: { id, voidedAt: null },
        data: { voidedAt: new Date(), voidedBy: actor.userId, voidDate: toDbDate(bd), voidReason: reason, voidJournalEntryId: reversal.id, allocatedAmount: 0 },
      });
      if (r.count === 0) throw new AppError(409, 'AR_PAYMENT_VOIDED', undefined, undefined, { payment: p.number });
      await audit(tx, actor, 'ar.payment_void', 'ar_payment', id, { number: p.number, amount: fmt(p.amount), journal: reversal.number }, reason, 'APPROVAL');
    });
    return this.getPayment(propertyId, id);
  }

  private presentPayment(
    p: Prisma.ArPaymentGetPayload<{ include: { arAccount: { select: { id: true; code: true; company: { select: { name: true } } } }; transactionCode: { select: { code: true } } } }>,
    users: Map<string, string>,
  ) {
    return {
      id: p.id,
      number: p.number,
      account: { id: p.arAccount.id, code: p.arAccount.code, companyName: p.arAccount.company.name },
      paymentDate: fromDbDate(p.paymentDate),
      transactionCode: p.transactionCode.code,
      amount: fmt(p.amount),
      allocatedAmount: fmt(p.allocatedAmount),
      unappliedAmount: fmt(p.voidedAt ? ZERO : new Decimal(p.amount).minus(p.allocatedAmount)),
      reference: p.reference,
      note: p.note,
      journalEntryId: p.journalEntryId,
      voided: p.voidedAt !== null,
      voidDate: p.voidDate ? fromDbDate(p.voidDate) : null,
      voidReason: p.voidReason,
      createdAt: p.createdAt,
      createdBy: users.get(p.createdBy) ?? null,
    };
  }

  private readonly paymentInclude = {
    arAccount: { select: { id: true, code: true, company: { select: { name: true } } } },
    transactionCode: { select: { code: true } },
  } as const;

  private async userNames(ids: string[]) {
    const rows = await this.db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, fullName: true } });
    return new Map(rows.map((u) => [u.id, u.fullName]));
  }

  async listPayments(propertyId: string, q: z.infer<typeof arPaymentQuerySchema>) {
    const where: Prisma.ArPaymentWhereInput = { propertyId, ...(q.arAccountId ? { arAccountId: q.arAccountId } : {}), ...(q.unapplied ? { voidedAt: null } : {}) };
    let rows = await this.db.arPayment.findMany({ where, include: this.paymentInclude, orderBy: [{ paymentDate: 'desc' }, { number: 'desc' }], skip: q.offset, take: q.limit });
    if (q.unapplied) rows = rows.filter((p) => new Decimal(p.amount).gt(p.allocatedAmount));
    const total = await this.db.arPayment.count({ where });
    const users = await this.userNames(rows.map((r) => r.createdBy));
    return { items: rows.map((r) => this.presentPayment(r, users)), total, limit: q.limit, offset: q.offset };
  }

  async getPayment(propertyId: string, id: string) {
    const p = await this.db.arPayment.findFirst({ where: { id, propertyId }, include: this.paymentInclude });
    if (!p) throw new AppError(404, 'NOT_FOUND');
    const allocations = await this.db.arAllocation.findMany({ where: { paymentId: id }, include: { invoice: { select: { number: true } } }, orderBy: { createdAt: 'asc' } });
    const users = await this.userNames([p.createdBy]);
    return {
      ...this.presentPayment(p, users),
      allocations: allocations.map((a) => ({ invoiceId: a.invoiceId, invoiceNumber: a.invoice.number, amount: fmt(a.amount), createdAt: a.createdAt })),
    };
  }

  // ----- Credit note -----
  async creditNote(actor: ActorInfo, body: z.infer<typeof creditNoteSchema>) {
    const { propertyId } = actor.property;
    const inv = await this.db.arInvoice.findFirst({ where: { id: body.invoiceId, propertyId } });
    if (!inv) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'invoiceId' });
    const code = await this.db.transactionCode.findFirst({ where: { id: body.transactionCodeId, propertyId, isActive: true } });
    if (!code || code.group !== 'AR_ADJUSTMENT') throw new AppError(400, 'AR_ADJUSTMENT_CODE_INVALID');
    const amount = new Decimal(body.amount);
    if (amount.lte(0)) throw new AppError(400, 'TRANSACTION_AMOUNT_ZERO');
    await assertApprovalLimit(this.db, actor, 'ar.adjust', amount, 'AR_ADJUST_LIMIT_EXCEEDED');
    const bd = await this.bd(propertyId);
    const id = newId();
    let number = '';
    await this.db.$transaction(async (tx) => {
      await lockArAccount(tx, inv.arAccountId);
      const fresh = await tx.arInvoice.findUniqueOrThrow({ where: { id: inv.id } });
      const open = new Decimal(fresh.amount).minus(fresh.settledAmount);
      if (fresh.status !== 'OPEN' || amount.gt(open)) {
        throw new AppError(409, 'AR_ALLOCATION_EXCEEDS_INVOICE', undefined, { open: fmt(fresh.status === 'OPEN' ? open : ZERO) }, { invoice: fresh.number, open: fmt(fresh.status === 'OPEN' ? open : ZERO) });
      }
      number = (await nextDocumentNumber(tx, propertyId, 'CREDIT_NOTE')).number;
      const posted = await postTransaction(tx, {
        propertyId,
        code: code.code,
        amount,
        date: bd,
        description: `Credit note ${number} invoice ${fresh.number}`,
        sourceModule: 'ar',
        sourceId: id,
        createdBy: actor.userId,
      });
      await tx.arCreditNote.create({
        data: { id, propertyId, arAccountId: fresh.arAccountId, invoiceId: fresh.id, number, noteDate: toDbDate(bd), transactionCodeId: code.id, amount, reason: body.reason, journalEntryId: posted.journal.id, createdBy: actor.userId },
      });
      const settled = new Decimal(fresh.settledAmount).plus(amount);
      await tx.arInvoice.update({ where: { id: fresh.id }, data: { settledAmount: settled, status: settled.equals(fresh.amount) ? 'PAID' : 'OPEN' } });
      await audit(tx, actor, 'ar.credit_note', 'ar_invoice', fresh.id, { number, invoice: fresh.number, amount: fmt(amount), journal: posted.journal.number }, body.reason, 'APPROVAL');
    });
    const n = await this.db.arCreditNote.findUniqueOrThrow({ where: { id } });
    return { id: n.id, number, invoiceId: n.invoiceId, noteDate: fromDbDate(n.noteDate), amount: fmt(n.amount), reason: n.reason, journalEntryId: n.journalEntryId };
  }

  // ----- Statement -----
  async statement(propertyId: string, id: string, from: string, to: string) {
    if (to < from || dayDiff(from, to) > 366) throw new AppError(400, 'DATE_RANGE_INVALID', undefined, undefined, { max: 366 });
    const a = await this.getAccount(propertyId, id);
    const before = toDbDate(from);
    const end = toDbDate(to);
    // saldo awal = invoice − credit note − pembayaran (+ void pembayaran) sebelum `from`
    const [open] = await this.db.$queryRaw<{ opening: string }[]>`
      SELECT (
        COALESCE((SELECT sum(amount) FROM ar_invoices WHERE ar_account_id = ${id}::uuid AND status <> 'VOID' AND invoice_date < ${before}), 0)
      - COALESCE((SELECT sum(amount) FROM ar_credit_notes WHERE ar_account_id = ${id}::uuid AND note_date < ${before}), 0)
      - COALESCE((SELECT sum(amount) FROM ar_payments WHERE ar_account_id = ${id}::uuid AND payment_date < ${before}), 0)
      + COALESCE((SELECT sum(amount) FROM ar_payments WHERE ar_account_id = ${id}::uuid AND void_date < ${before}), 0)
      )::text AS opening`;
    const range = { gte: before, lte: end };
    const invoices = await this.db.arInvoice.findMany({ where: { arAccountId: id, status: { not: 'VOID' }, invoiceDate: range } });
    const notes = await this.db.arCreditNote.findMany({ where: { arAccountId: id, noteDate: range }, include: { invoice: { select: { number: true } } } });
    const payments = await this.db.arPayment.findMany({ where: { arAccountId: id, paymentDate: range } });
    const voids = await this.db.arPayment.findMany({ where: { arAccountId: id, voidDate: range } });
    type Row = { date: string; at: Date; kind: 'INVOICE' | 'PAYMENT' | 'PAYMENT_VOID' | 'CREDIT_NOTE'; number: string; description: string; dueDate: string | null; debit: Decimal; credit: Decimal };
    const rows: Row[] = [
      ...invoices.map((i) => ({ date: fromDbDate(i.invoiceDate), at: i.createdAt, kind: 'INVOICE' as const, number: i.number, description: i.description, dueDate: fromDbDate(i.dueDate), debit: new Decimal(i.amount), credit: ZERO })),
      ...notes.map((n) => ({ date: fromDbDate(n.noteDate), at: n.createdAt, kind: 'CREDIT_NOTE' as const, number: n.number, description: `${n.invoice.number} · ${n.reason}`.slice(0, 200), dueDate: null, debit: ZERO, credit: new Decimal(n.amount) })),
      ...payments.map((p) => ({ date: fromDbDate(p.paymentDate), at: p.createdAt, kind: 'PAYMENT' as const, number: p.number, description: p.reference ?? p.note ?? '', dueDate: null, debit: ZERO, credit: new Decimal(p.amount) })),
      ...voids.map((p) => ({ date: fromDbDate(p.voidDate!), at: p.voidedAt!, kind: 'PAYMENT_VOID' as const, number: p.number, description: p.voidReason ?? '', dueDate: null, debit: new Decimal(p.amount), credit: ZERO })),
    ].sort((x, y) => (x.date === y.date ? x.at.getTime() - y.at.getTime() : x.date < y.date ? -1 : 1));
    let balance = new Decimal(open?.opening ?? 0);
    const opening = balance;
    return {
      account: { id: a.id, code: a.code, company: a.company, creditLimit: a.creditLimit, termDays: a.termDays, billingEmail: a.billingEmail, billingAddress: a.billingAddress },
      from,
      to,
      opening: fmt(opening),
      rows: rows.map((r) => {
        balance = balance.plus(r.debit).minus(r.credit);
        return { date: r.date, kind: r.kind, number: r.number, description: r.description, dueDate: r.dueDate, debit: fmt(r.debit), credit: fmt(r.credit), balance: fmt(balance) };
      }),
      closing: fmt(balance),
    };
  }

  // ----- Aging -----
  async aging(propertyId: string) {
    const bd = await this.bd(propertyId);
    const rows = await this.db.$queryRaw<
      { id: string; code: string; company_name: string; credit_limit: string | null; current: string; d1to30: string; d31to60: string; d61to90: string; over90: string; unapplied: string }[]
    >`
      WITH open_inv AS (
        SELECT ar_account_id, amount - settled_amount AS open, ${bd}::date - due_date AS late
          FROM ar_invoices WHERE property_id = ${propertyId}::uuid AND status = 'OPEN'
      ), unapplied AS (
        SELECT ar_account_id, sum(amount - allocated_amount) AS amount
          FROM ar_payments WHERE property_id = ${propertyId}::uuid AND voided_at IS NULL GROUP BY ar_account_id
      )
      SELECT a.id, a.code, c.name AS company_name, a.credit_limit::text AS credit_limit,
             COALESCE(sum(o.open) FILTER (WHERE o.late <= 0), 0)::text AS current,
             COALESCE(sum(o.open) FILTER (WHERE o.late BETWEEN 1 AND 30), 0)::text AS d1to30,
             COALESCE(sum(o.open) FILTER (WHERE o.late BETWEEN 31 AND 60), 0)::text AS d31to60,
             COALESCE(sum(o.open) FILTER (WHERE o.late BETWEEN 61 AND 90), 0)::text AS d61to90,
             COALESCE(sum(o.open) FILTER (WHERE o.late > 90), 0)::text AS over90,
             COALESCE(max(u.amount), 0)::text AS unapplied
        FROM ar_accounts a
        JOIN companies c ON c.id = a.company_id
        LEFT JOIN open_inv o ON o.ar_account_id = a.id
        LEFT JOIN unapplied u ON u.ar_account_id = a.id
       WHERE a.property_id = ${propertyId}::uuid
       GROUP BY a.id, a.code, c.name, a.credit_limit
      HAVING COALESCE(sum(o.open), 0) <> 0 OR COALESCE(max(u.amount), 0) <> 0
       ORDER BY c.name`;
    const keys = ['current', 'd1to30', 'd31to60', 'd61to90', 'over90'] as const;
    const totals = { current: ZERO, d1to30: ZERO, d31to60: ZERO, d61to90: ZERO, over90: ZERO, outstanding: ZERO, unapplied: ZERO, balance: ZERO };
    const list = rows.map((r) => {
      const outstanding = keys.reduce((s, k) => s.plus(r[k]), ZERO);
      const unapplied = new Decimal(r.unapplied);
      const values = { ...Object.fromEntries(keys.map((k) => [k, new Decimal(r[k])])), outstanding, unapplied, balance: outstanding.minus(unapplied) } as Record<keyof typeof totals, Decimal>;
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = totals[k].plus(values[k]);
      return {
        account: { id: r.id, code: r.code, companyName: r.company_name },
        creditLimit: r.credit_limit === null ? null : fmt(r.credit_limit),
        ...(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, fmt(v)])) as Record<keyof typeof totals, string>),
      };
    });
    return { asOf: bd, rows: list, totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, fmt(v)])) as Record<keyof typeof totals, string> };
  }
}
