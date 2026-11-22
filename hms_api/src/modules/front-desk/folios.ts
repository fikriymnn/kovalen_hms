/**
 * Folio: tagihan, pembayaran, void dan pindah tagihan antar folio.
 *  - Semua baris append-only; koreksi = baris pembalik (void) dengan jurnal pembalik
 *  - Void hanya di business date yang sama dan dibatasi nilai per role (approval limit `folio.void`)
 *  - Pembayaran tercatat di shift kasir user
 *  - Pembayaran kode CL (arTransfer) memindahkan saldo ke city ledger: invoice AR dibuat di transaksi yang sama
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import { permissionKey } from '../../core/auth/permissions.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, idParamSchema, type ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { Decimal, fmt, ZERO } from '../../core/money.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { assertTransferAllowed, createFolioInvoice, voidFolioInvoice } from '../city-ledger/ar.service.js';
import {
  chargeSchema,
  closeFolioSchema,
  createFolioSchema,
  folioListSchema,
  folioQuerySchema,
  folioViewSchema,
  paymentSchema,
  refundSchema,
  transferSchema,
  voidSchema,
} from './front-desk.schema.js';
import { folioBalance, postFolioLine, routeFor, shiftFor } from './ledger.js';
import { emitAr } from '../city-ledger/city-ledger.routes.js';

type Tx = Prisma.TransactionClient;

const CHARGE_GROUPS = new Set(['ROOM', 'FNB', 'OTHER_REVENUE', 'PAID_OUT']);
const PAYMENT_GROUPS = new Set(['PAYMENT']);

export const auditFolio = (tx: Tx, actor: ActorInfo, action: string, folioId: string, after: object, reason?: string) =>
  recordAudit(tx, {
    category: action.endsWith('void') ? 'APPROVAL' : 'DATA',
    action,
    propertyId: actor.property.propertyId,
    userId: actor.userId,
    deviceId: actor.deviceId,
    entity: 'folio',
    entityId: folioId,
    after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
    ...(reason ? { reason } : {}),
    ...(actor.ip ? { ip: actor.ip } : {}),
  });

/** Buat folio baru untuk satu kamar (dipanggil saat check-in atau manual). */
export async function createFolio(
  tx: Tx,
  actor: ActorInfo,
  input: { reservationId: string; reservationRoomId: string; guestId: string; name: string; companyId?: string | null },
): Promise<{ id: string; number: string }> {
  const id = newId();
  const { number } = await nextDocumentNumber(tx, actor.property.propertyId, 'FOLIO');
  await tx.folio.create({
    data: { id, propertyId: actor.property.propertyId, number, ...input, createdBy: actor.userId },
  });
  return { id, number };
}

export class FolioService {
  constructor(private readonly db: Db) {}

  private async folio(propertyId: string, id: string) {
    const f = await this.db.folio.findFirst({ where: { id, propertyId } });
    if (!f) throw new AppError(404, 'NOT_FOUND');
    return f;
  }

  private assertOpen(f: { status: string; number: string }) {
    if (f.status !== 'OPEN') throw new AppError(409, 'FOLIO_CLOSED', undefined, undefined, { folio: f.number });
  }

  async list(propertyId: string, q: z.infer<typeof folioQuerySchema>) {
    if (!q.reservationId && !q.reservationRoomId && !q.groupId) {
      throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'reservationId', message: 'Isi reservationId, reservationRoomId atau groupId' }]);
    }
    const rows = await this.db.folio.findMany({
      where: {
        propertyId,
        ...(q.reservationId ? { reservationId: q.reservationId } : {}),
        ...(q.reservationRoomId ? { reservationRoomId: q.reservationRoomId } : {}),
        ...(q.groupId ? { groupId: q.groupId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      orderBy: { number: 'asc' },
    });
    const balances = await this.balances(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      type: r.type,
      name: r.name,
      status: r.status,
      balance: fmt(balances.get(r.id) ?? ZERO),
      reservationRoomId: r.reservationRoomId,
      invoiceNumber: r.invoiceNumber,
    }));
  }

  async balances(ids: string[]): Promise<Map<string, Decimal>> {
    if (!ids.length) return new Map();
    const rows = await this.db.folioLine.groupBy({ by: ['folioId'], where: { folioId: { in: ids } }, _sum: { amount: true } });
    return new Map(rows.map((r) => [r.folioId, new Decimal(r._sum.amount ?? 0)]));
  }

  async view(propertyId: string, id: string) {
    const f = await this.folio(propertyId, id);
    const lines = await this.db.folioLine.findMany({ where: { folioId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const lineIds = lines.map((l) => l.id);
    const voids = await this.db.folioLine.findMany({ where: { voidOfId: { in: lineIds } }, select: { id: true, voidOfId: true } });
    const voidedBy = new Map(voids.map((v) => [v.voidOfId!, v.id]));
    const transferred = new Set(
      (await this.db.folioLine.findMany({ where: { kind: 'TRANSFER', transferId: { in: lineIds }, amount: { lt: 0 } }, select: { transferId: true } })).map((t) => t.transferId!),
    );
    const users = new Map(
      (await this.db.user.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.createdBy))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]),
    );
    const room = f.reservationRoomId
      ? await this.db.reservationRoom.findUnique({ where: { id: f.reservationRoomId }, select: { room: { select: { number: true } } } })
      : null;
    const group = f.groupId ? await this.db.reservationGroup.findUnique({ where: { id: f.groupId }, select: { id: true, number: true, name: true } }) : null;
    const invoices = new Map(
      (await this.db.arInvoice.findMany({ where: { folioLineId: { in: lineIds } }, select: { id: true, number: true, folioLineId: true } })).map((i) => [i.folioLineId!, { id: i.id, number: i.number }]),
    );
    let charges = ZERO;
    let payments = ZERO;
    for (const l of lines) {
      if (l.amount.isPositive()) charges = charges.plus(l.amount);
      else payments = payments.plus(l.amount.negated());
    }
    return {
      id: f.id,
      number: f.number,
      type: f.type,
      name: f.name,
      status: f.status,
      invoiceNumber: f.invoiceNumber,
      group,
      reservationId: f.reservationId,
      reservationRoomId: f.reservationRoomId,
      room: room?.room?.number ?? null,
      version: f.version,
      closedAt: f.closedAt,
      totals: { charges: fmt(charges), payments: fmt(payments), balance: fmt(charges.minus(payments)) },
      lines: lines.map((l) => ({
        id: l.id,
        businessDate: fromDbDate(l.businessDate),
        kind: l.kind,
        code: l.code,
        description: l.description,
        baseAmount: fmt(l.baseAmount),
        taxAmount: fmt(l.taxAmount),
        amount: fmt(l.amount),
        reference: l.reference,
        voidOfId: l.voidOfId,
        voidedBy: voidedBy.get(l.id) ?? null,
        transferred: transferred.has(l.id),
        nightDate: l.nightDate ? fromDbDate(l.nightDate) : null,
        arInvoice: invoices.get(l.id) ?? null,
        createdAt: l.createdAt,
        createdBy: users.get(l.createdBy) ?? null,
      })),
    };
  }

  async create(actor: ActorInfo, body: z.infer<typeof createFolioSchema>) {
    const propertyId = actor.property.propertyId;
    const line = await this.db.reservationRoom.findFirst({
      where: { id: body.reservationRoomId, propertyId },
      include: { reservation: { select: { guestId: true } } },
    });
    if (!line) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'reservationRoomId' });
    if (line.status !== 'CHECKED_IN') throw new AppError(409, 'STAY_NOT_IN_HOUSE');
    const folio = await this.db.$transaction(async (tx) => {
      const f = await createFolio(tx, actor, { reservationId: line.reservationId, reservationRoomId: line.id, guestId: line.reservation.guestId, name: body.name });
      await auditFolio(tx, actor, 'folio.create', f.id, { number: f.number, name: body.name });
      return f;
    });
    return this.view(propertyId, folio.id);
  }

  private async code(propertyId: string, id: string, groups: Set<string>, error: string) {
    const code = await this.db.transactionCode.findFirst({ where: { id, propertyId, isActive: true } });
    if (!code || !groups.has(code.group)) throw new AppError(400, error);
    return code;
  }

  async charge(actor: ActorInfo, id: string, body: z.infer<typeof chargeSchema>) {
    const propertyId = actor.property.propertyId;
    const f = await this.folio(propertyId, id);
    this.assertOpen(f);
    const code = await this.code(propertyId, body.transactionCodeId, CHARGE_GROUPS, 'CHARGE_CODE_INVALID');
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    let description = body.description?.trim() || (code.name as { id: string }).id;
    // routing instruction: tagihan kamar ini otomatis ke folio lain (master folio, folio perusahaan, kamar lain)
    const target = await routeFor(this.db, f.reservationRoomId, f.id, code);
    if (target) {
      const room = (await this.db.reservationRoom.findUnique({ where: { id: f.reservationRoomId! }, select: { room: { select: { number: true } } } }))?.room?.number;
      description = `${room ? `Kamar ${room}` : f.number} · ${description}`.slice(0, 200);
    }
    const folioId = target?.id ?? id;
    await this.db.$transaction(async (tx) => {
      const line = await postFolioLine(tx, {
        folioId,
        propertyId,
        businessDate: bd,
        kind: 'CHARGE',
        code,
        inputAmount: body.amount,
        description,
        actor,
        reference: body.reference ?? null,
      });
      await auditFolio(tx, actor, 'folio.charge', folioId, { line: line.id, code: code.code, amount: fmt(line.total), ...(target ? { routedFrom: f.number } : {}) });
    });
    return this.view(propertyId, folioId);
  }

  async payment(actor: ActorInfo, id: string, body: z.infer<typeof paymentSchema>, canApprove = false) {
    const propertyId = actor.property.propertyId;
    const f = await this.folio(propertyId, id);
    this.assertOpen(f);
    const code = await this.code(propertyId, body.transactionCodeId, PAYMENT_GROUPS, 'PAYMENT_CODE_INVALID');
    if (code.arTransfer && !body.arAccountId) throw new AppError(400, 'AR_ACCOUNT_REQUIRED');
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const shiftId = await shiftFor(this.db, propertyId, actor.userId);
    const room = code.arTransfer && f.reservationRoomId
      ? (await this.db.reservationRoom.findUnique({ where: { id: f.reservationRoomId }, select: { room: { select: { number: true } } } }))?.room?.number ?? null
      : null;
    await this.db.$transaction(async (tx) => {
      const account = code.arTransfer
        ? await assertTransferAllowed(tx, actor, { arAccountId: body.arAccountId!, overrideCreditLimit: body.overrideCreditLimit, canApprove }, new Decimal(body.amount), bd)
        : null;
      const line = await postFolioLine(tx, {
        folioId: id,
        propertyId,
        businessDate: bd,
        kind: 'PAYMENT',
        code,
        inputAmount: body.amount,
        description: (code.name as { id: string }).id,
        actor,
        shiftId,
        reference: body.reference ?? null,
      });
      const invoice = account
        ? await createFolioInvoice(tx, actor, { account, folio: f, room, lineId: line.id, amount: line.total, businessDate: bd, journalEntryId: line.journal.id })
        : null;
      await auditFolio(tx, actor, 'folio.payment', id, { line: line.id, code: code.code, amount: fmt(line.total), ...(invoice ? { arInvoice: invoice.number } : {}) });
    });
    return this.view(propertyId, id);
  }

  /** Tutup master folio / folio non-tamu. Folio kamar ditutup lewat check-out. */
  async close(actor: ActorInfo, id: string, version: number) {
    const propertyId = actor.property.propertyId;
    const f = await this.folio(propertyId, id);
    this.assertOpen(f);
    if (f.type === 'GUEST') throw new AppError(409, 'FOLIO_CLOSE_VIA_CHECKOUT');
    const bal = await folioBalance(this.db, id);
    if (!bal.isZero()) throw new AppError(409, 'FOLIO_BALANCE_NOT_ZERO', undefined, { folioId: f.id, balance: fmt(bal) }, { folio: f.number, balance: fmt(bal) });
    await this.db.$transaction(async (tx) => {
      const hasLines = await tx.folioLine.count({ where: { folioId: id } });
      const invoice = hasLines ? (await nextDocumentNumber(tx, propertyId, 'INVOICE')).number : null;
      const r = await tx.folio.updateMany({
        where: { id, version, status: 'OPEN' },
        data: { status: 'CLOSED', invoiceNumber: invoice, closedAt: new Date(), closedBy: actor.userId, version: { increment: 1 } },
      });
      if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      await auditFolio(tx, actor, 'folio.close', id, { number: f.number, invoice });
    });
    return this.view(propertyId, id);
  }

  /** Batas nilai per role (approval limit): null = tanpa batas; tidak ada baris = tidak boleh. */
  private async assertLimit(actor: ActorInfo, action: 'folio.void' | 'folio.refund', amount: Decimal) {
    const limit = await this.db.approvalLimit.findUnique({ where: { roleId_action: { roleId: actor.property.role.id, action } } });
    if (limit && (limit.maxAmount === null || amount.lte(limit.maxAmount))) return;
    const shown = limit?.maxAmount ? fmt(limit.maxAmount) : '0';
    throw new AppError(403, action === 'folio.void' ? 'VOID_LIMIT_EXCEEDED' : 'REFUND_LIMIT_EXCEEDED', undefined, { limit: limit?.maxAmount ? fmt(limit.maxAmount) : null }, { limit: shown });
  }

  /** Refund: kembalikan saldo kredit (kelebihan bayar / sisa deposit). Jurnal pembalik pembayaran: Dr Guest Ledger / Cr kas/bank. */
  async refund(actor: ActorInfo, id: string, body: z.infer<typeof refundSchema>) {
    const propertyId = actor.property.propertyId;
    const f = await this.folio(propertyId, id);
    this.assertOpen(f);
    const code = await this.code(propertyId, body.transactionCodeId, PAYMENT_GROUPS, 'PAYMENT_CODE_INVALID');
    if (code.arTransfer) throw new AppError(400, 'PAYMENT_CODE_INVALID');
    const amount = new Decimal(body.amount);
    const credit = (await folioBalance(this.db, id)).negated();
    if (amount.lte(0) || amount.gt(credit)) throw new AppError(409, 'REFUND_EXCEEDS_CREDIT', undefined, { credit: fmt(credit) }, { credit: fmt(credit.isNegative() ? ZERO : credit) });
    await this.assertLimit(actor, 'folio.refund', amount);
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const shiftId = await shiftFor(this.db, propertyId, actor.userId);
    await this.db.$transaction(async (tx) => {
      const line = await postFolioLine(tx, {
        folioId: id,
        propertyId,
        businessDate: bd,
        kind: 'PAYMENT',
        code,
        inputAmount: amount.negated(),
        description: `Refund · ${(code.name as { id: string }).id}`,
        actor,
        shiftId,
        reference: body.reason.slice(0, 60),
      });
      await recordAudit(tx, {
        category: 'APPROVAL',
        action: 'folio.refund',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'folio',
        entityId: id,
        after: { line: line.id, code: code.code, amount: fmt(amount) },
        reason: body.reason,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return this.view(propertyId, id);
  }

  async voidLine(actor: ActorInfo, lineId: string, reason: string) {
    const propertyId = actor.property.propertyId;
    const line = await this.db.folioLine.findFirst({ where: { id: lineId, propertyId } });
    if (!line) throw new AppError(404, 'NOT_FOUND');
    const f = await this.folio(propertyId, line.folioId);
    this.assertOpen(f);
    if (line.kind === 'TRANSFER' || line.voidOfId || line.reservationDepositId) throw new AppError(409, 'VOID_NOT_ALLOWED');
    if (await this.db.folioLine.findFirst({ where: { OR: [{ voidOfId: line.id }, { transferId: line.id }] }, select: { id: true } })) {
      throw new AppError(409, 'VOID_NOT_ALLOWED');
    }
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    if (fromDbDate(line.businessDate) !== bd) throw new AppError(409, 'VOID_PAST_DATE', undefined, undefined, { date: fromDbDate(line.businessDate) });
    await this.assertLimit(actor, 'folio.void', line.amount.abs());
    const shiftId = line.kind === 'PAYMENT' ? await shiftFor(this.db, propertyId, actor.userId) : null;
    const arInvoice = line.kind === 'PAYMENT' ? await this.db.arInvoice.findUnique({ where: { folioLineId: line.id }, select: { arAccountId: true } }) : null;

    await this.db.$transaction(async (tx) => {
      // transfer CL: invoice AR ikut void (ditolak bila sudah ada pelunasan)
      if (arInvoice) await voidFolioInvoice(tx, actor, line.id);
      const v = await postFolioLine(tx, {
        folioId: line.folioId,
        propertyId,
        businessDate: bd,
        kind: line.kind as 'CHARGE' | 'PAYMENT',
        code: { id: line.transactionCodeId!, code: line.code },
        inputAmount: new Decimal(line.inputAmount).negated(),
        description: `VOID ${line.description}`.slice(0, 200),
        actor,
        shiftId,
        voidOfId: line.id,
        reference: reason.slice(0, 60),
      });
      await auditFolio(tx, actor, 'folio.void', line.folioId, { line: line.id, void: v.id, code: line.code, amount: fmt(line.amount) }, reason);
    });
    return { ...(await this.view(propertyId, line.folioId)), arAccountId: arInvoice?.arAccountId ?? null };
  }

  /** Pindahkan tagihan ke folio lain (misal ke folio perusahaan). Tanpa jurnal: keduanya guest ledger. */
  async transfer(actor: ActorInfo, lineId: string, toFolioId: string) {
    const propertyId = actor.property.propertyId;
    const line = await this.db.folioLine.findFirst({ where: { id: lineId, propertyId } });
    if (!line) throw new AppError(404, 'NOT_FOUND');
    if (line.folioId === toFolioId) throw new AppError(400, 'TRANSFER_SAME_FOLIO');
    const from = await this.folio(propertyId, line.folioId);
    const to = await this.folio(propertyId, toFolioId);
    this.assertOpen(from);
    this.assertOpen(to);
    const movable = line.kind === 'CHARGE' || (line.kind === 'TRANSFER' && line.amount.isPositive());
    if (!movable || line.voidOfId) throw new AppError(409, 'TRANSFER_NOT_ALLOWED');
    if (await this.db.folioLine.findFirst({ where: { OR: [{ voidOfId: line.id }, { transferId: line.id }] }, select: { id: true } })) {
      throw new AppError(409, 'TRANSFER_NOT_ALLOWED');
    }
    const bd = (await getBusinessDate(this.db, propertyId)).businessDate;
    const base = { propertyId, businessDate: toDbDate(bd), kind: 'TRANSFER' as const, transactionCodeId: line.transactionCodeId, code: line.code, transferId: line.id, createdBy: actor.userId };
    await this.db.$transaction(async (tx) => {
      await tx.folioLine.create({
        data: {
          ...base,
          id: newId(),
          folioId: from.id,
          description: `→ ${to.number} · ${line.description}`.slice(0, 200),
          inputAmount: ZERO,
          baseAmount: new Decimal(line.baseAmount).negated(),
          taxAmount: new Decimal(line.taxAmount).negated(),
          amount: new Decimal(line.amount).negated(),
        },
      });
      await tx.folioLine.create({
        data: {
          ...base,
          id: newId(),
          folioId: to.id,
          description: `← ${from.number} · ${line.description}`.slice(0, 200),
          inputAmount: ZERO,
          baseAmount: line.baseAmount,
          taxAmount: line.taxAmount,
          amount: line.amount,
        },
      });
      await auditFolio(tx, actor, 'folio.transfer', from.id, { line: line.id, to: to.number, amount: fmt(line.amount) });
    });
    return this.view(propertyId, from.id);
  }
}

// ---------- Route ----------
function emit(res: Parameters<typeof queueEvent>[0], req: Request, folio: { id: string; reservationId: string | null }) {
  queueEvent(res, { type: 'folio.updated', propertyId: propertyOf(req).propertyId, feature: 'folio', payload: { id: folio.id, reservationId: folio.reservationId } });
}

export function folioRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new FolioService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/', requirePermission('folio', 'read'), async (req, res) => {
    res.json(await service.list(propertyOf(req).propertyId, folioQuerySchema.parse(req.query)));
  });
  router.get('/:id', requirePermission('folio', 'read'), async (req, res) => {
    res.json(await service.view(propertyOf(req).propertyId, idParamSchema.parse(req.params).id));
  });
  router.post('/', requirePermission('folio', 'create'), async (req, res) => {
    const f = await service.create(actorInfo(req), createFolioSchema.parse(req.body));
    emit(res, req, f);
    res.status(201).json(f);
  });
  router.post('/:id/charges', requirePermission('folio', 'create'), async (req, res) => {
    const f = await service.charge(actorInfo(req), idParamSchema.parse(req.params).id, chargeSchema.parse(req.body));
    emit(res, req, f);
    res.status(201).json(f);
  });
  router.post('/:id/refunds', requirePermission('folio', 'update'), async (req, res) => {
    const f = await service.refund(actorInfo(req), idParamSchema.parse(req.params).id, refundSchema.parse(req.body));
    emit(res, req, f);
    res.status(201).json(f);
  });
  router.post('/:id/payments', requirePermission('folio', 'create'), async (req, res) => {
    const body = paymentSchema.parse(req.body);
    const canApprove = propertyOf(req).permissions.has(permissionKey('city_ledger', 'approve'));
    const f = await service.payment(actorInfo(req), idParamSchema.parse(req.params).id, body, canApprove);
    emit(res, req, f);
    if (body.arAccountId && f.lines.some((l) => l.arInvoice)) emitAr(res, req, { accountId: body.arAccountId });
    res.status(201).json(f);
  });
  router.post('/:id/close', requirePermission('folio', 'update'), async (req, res) => {
    const f = await service.close(actorInfo(req), idParamSchema.parse(req.params).id, closeFolioSchema.parse(req.body).version);
    emit(res, req, f);
    res.json(f);
  });
  return router;
}

export function folioLineRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new FolioService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.post('/:id/void', requirePermission('folio', 'update'), async (req, res) => {
    const { arAccountId, ...f } = await service.voidLine(actorInfo(req), idParamSchema.parse(req.params).id, voidSchema.parse(req.body).reason);
    emit(res, req, f);
    if (arAccountId) emitAr(res, req, { accountId: arAccountId });
    res.json(f);
  });
  router.post('/:id/transfer', requirePermission('folio', 'update'), async (req, res) => {
    const body = transferSchema.parse(req.body);
    const f = await service.transfer(actorInfo(req), idParamSchema.parse(req.params).id, body.toFolioId);
    emit(res, req, f);
    queueEvent(res, { type: 'folio.updated', propertyId: propertyOf(req).propertyId, feature: 'folio', payload: { id: body.toFolioId } });
    res.json(f);
  });
  return router;
}

const tags = ['Folio'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const view = { description: 'Folio', content: jsonContent(folioViewSchema) };

export const folioPaths: ZodOpenApiPathsObject = {
  '/api/v1/folios': {
    get: {
      tags,
      summary: 'Daftar folio reservasi / kamar / grup',
      requestParams: { ...header, query: folioQuerySchema },
      responses: { '200': { description: 'Folio', content: jsonContent(folioListSchema) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Tambah folio untuk kamar in-house',
      description: 'Folio tambahan, misal tagihan perusahaan terpisah dari tagihan pribadi tamu. Butuh izin `folio:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createFolioSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('STAY_NOT_IN_HOUSE') },
    },
  },
  '/api/v1/folios/{id}': {
    get: { tags, summary: 'Detail folio', requestParams: withId, responses: { '200': view, ...protectedErrors, '404': errorResponse('NOT_FOUND') } },
  },
  '/api/v1/folios/{id}/charges': {
    post: {
      tags,
      summary: 'Posting tagihan',
      description:
        'Transaction code grup ROOM, FNB, OTHER_REVENUE atau PAID_OUT. Service & pajak dihitung otomatis dan jurnal dibuat. ' +
        'Bila kamar folio ini punya routing yang cocok, tagihan masuk ke folio tujuan dan respons berisi folio tujuan. Butuh izin `folio:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(chargeSchema) },
      responses: { '201': view, ...protectedErrors, '409': errorResponse('FOLIO_CLOSED, PERIOD_NOT_OPEN') },
    },
  },
  '/api/v1/folios/{id}/payments': {
    post: {
      tags,
      summary: 'Terima pembayaran',
      description:
        'Transaction code grup PAYMENT (tunai, kartu, QRIS, transfer, city ledger). Tercatat di shift kasir Anda. ' +
        'Kode transfer city ledger (CL) wajib `arAccountId`: invoice AR dibuat otomatis dan saldo dicek terhadap credit limit akun. Butuh izin `folio:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(paymentSchema) },
      responses: {
        '201': view,
        ...protectedErrors,
        '403': errorResponse('AR_CREDIT_OVERRIDE_LIMIT'),
        '409': errorResponse('FOLIO_CLOSED, SHIFT_REQUIRED, AR_ACCOUNT_ON_HOLD, AR_CREDIT_LIMIT_EXCEEDED'),
      },
    },
  },
  '/api/v1/folios/{id}/close': {
    post: {
      tags,
      summary: 'Tutup master folio / folio non-tamu',
      description: 'Saldo harus nol (lunasi atau transfer ke city ledger). Folio kamar ditutup lewat check-out. Butuh izin `folio:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(closeFolioSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('FOLIO_BALANCE_NOT_ZERO, FOLIO_CLOSE_VIA_CHECKOUT, VERSION_CONFLICT') },
    },
  },
  '/api/v1/folios/{id}/refunds': {
    post: {
      tags,
      summary: 'Refund saldo kredit ke tamu',
      description:
        'Untuk kelebihan bayar atau sisa deposit (saldo folio minus). Tidak boleh melebihi saldo kredit. ' +
        'Dibatasi approval limit `folio.refund` role Anda dan tercatat di shift kasir. Butuh izin `folio:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(refundSchema) },
      responses: { '201': view, ...protectedErrors, '403': errorResponse('REFUND_LIMIT_EXCEEDED'), '409': errorResponse('REFUND_EXCEEDS_CREDIT, SHIFT_REQUIRED') },
    },
  },
  '/api/v1/folio-lines/{id}/void': {
    post: {
      tags,
      summary: 'Void baris folio',
      description:
        'Membuat baris + jurnal pembalik. Hanya di business date yang sama (setelah night audit gunakan adjustment). ' +
        'Void transfer CL ikut membatalkan invoice AR-nya (ditolak bila sudah ada pelunasan). ' +
        'Nilai dibatasi approval limit `folio.void` role Anda. Butuh izin `folio:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(voidSchema) },
      responses: { '200': view, ...protectedErrors, '403': errorResponse('VOID_LIMIT_EXCEEDED'), '409': errorResponse('VOID_NOT_ALLOWED, VOID_PAST_DATE, FOLIO_CLOSED') },
    },
  },
  '/api/v1/folio-lines/{id}/transfer': {
    post: {
      tags,
      summary: 'Pindahkan tagihan ke folio lain',
      requestParams: withId,
      requestBody: { content: jsonContent(transferSchema) },
      responses: { '200': view, ...protectedErrors, '409': errorResponse('TRANSFER_NOT_ALLOWED, FOLIO_CLOSED') },
    },
  },
};

export { folioBalance };
