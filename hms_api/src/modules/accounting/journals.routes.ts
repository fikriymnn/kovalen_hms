import { Router } from 'express';
import { queueEvent } from '../../core/events/event-bus.js';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { postJournal, reverseJournal } from '../../core/accounting/journal.service.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, idParamSchema } from '../../core/crud/crud.js';
import { Prisma, type Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { fmt, ZERO } from '../../core/money.js';
import { fromDbDate, toDbDate } from '../../core/time/date.js';
import { createJournalBodySchema, journalListQuerySchema, reverseJournalBodySchema } from './accounting.schema.js';

const detailInclude = {
  lines: {
    orderBy: { lineNo: 'asc' },
    include: {
      account: { select: { id: true, code: true, name: true } },
      department: { select: { id: true, code: true } },
      costCenter: { select: { id: true, code: true } },
    },
  },
  reversalOf: { select: { id: true, number: true } },
  reversedBy: { select: { id: true, number: true } },
} satisfies Prisma.JournalEntryInclude;

type Detail = Prisma.JournalEntryGetPayload<{ include: typeof detailInclude }>;

function present(e: Detail) {
  const total = e.lines.reduce((sum, l) => sum.plus(l.debit), ZERO);
  return {
    id: e.id,
    number: e.number,
    businessDate: fromDbDate(e.businessDate),
    sourceModule: e.sourceModule,
    sourceId: e.sourceId,
    description: e.description,
    status: e.status,
    total: fmt(total),
    reversalOf: e.reversalOf,
    reversedBy: e.reversedBy,
    createdAt: e.createdAt,
    createdBy: e.createdBy,
    lines: e.lines.map((l) => ({
      lineNo: l.lineNo,
      account: l.account,
      department: l.department,
      costCenter: l.costCenter,
      debit: fmt(l.debit),
      credit: fmt(l.credit),
      memo: l.memo,
    })),
  };
}

/** Tanggal jurnal manual: default business date, tidak boleh melewatinya. */
async function journalDate(db: Db, propertyId: string, requested?: string): Promise<string> {
  const bd = (await getBusinessDate(db, propertyId)).businessDate;
  if (!requested) return bd;
  if (requested > bd) throw new AppError(400, 'DATE_AFTER_BUSINESS_DATE', undefined, { businessDate: bd }, { businessDate: bd });
  return requested;
}

export function journalRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));

  const load = async (propertyId: string, id: string) => {
    const e = await db.journalEntry.findFirst({ where: { id, propertyId }, include: detailInclude });
    if (!e) throw new AppError(404, 'NOT_FOUND');
    return present(e);
  };

  router.get('/', requirePermission('journal', 'read'), async (req, res) => {
    const q = journalListQuerySchema.parse(req.query);
    const where: Prisma.JournalEntryWhereInput = {
      propertyId: propertyOf(req).propertyId,
      ...(q.from || q.to ? { businessDate: { ...(q.from ? { gte: toDbDate(q.from) } : {}), ...(q.to ? { lte: toDbDate(q.to) } : {}) } } : {}),
      ...(q.sourceModule ? { sourceModule: q.sourceModule.toUpperCase() } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.accountId ? { lines: { some: { accountId: q.accountId } } } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [total, entries] = await Promise.all([
      db.journalEntry.count({ where }),
      db.journalEntry.findMany({
        where,
        orderBy: [{ businessDate: 'desc' }, { number: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: detailInclude,
      }),
    ]);
    res.json({
      items: entries.map((e) => {
        const { lines: _lines, ...summary } = present(e);
        return summary;
      }),
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });

  router.get('/:id', requirePermission('journal', 'read'), async (req, res) => {
    res.json(await load(propertyOf(req).propertyId, idParamSchema.parse(req.params).id));
  });

  router.post('/', requirePermission('journal', 'create'), async (req, res) => {
    const actor = actorInfo(req);
    const propertyId = actor.property.propertyId;
    const body = createJournalBodySchema.parse(req.body);
    const date = await journalDate(db, propertyId, body.date);
    const posted = await db.$transaction(async (tx) => {
      const j = await postJournal(tx, {
        propertyId,
        date,
        description: body.description,
        sourceModule: 'MANUAL',
        createdBy: actor.userId,
        lines: body.lines,
      });
      await recordAudit(tx, {
        category: 'DATA',
        action: 'journal.create',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'journal_entry',
        entityId: j.id,
        after: { number: j.number, date },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return j;
    });
    queueEvent(res, { type: 'journal.created', propertyId, feature: 'journal', payload: { id: posted.id, number: posted.number } });
    res.status(201).json(await load(propertyId, posted.id));
  });

  router.post('/:id/reverse', requirePermission('journal', 'approve'), async (req, res) => {
    const actor = actorInfo(req);
    const propertyId = actor.property.propertyId;
    const { id } = idParamSchema.parse(req.params);
    const body = reverseJournalBodySchema.parse(req.body);
    const original = await db.journalEntry.findFirst({ where: { id, propertyId }, select: { sourceModule: true, businessDate: true } });
    if (!original) throw new AppError(404, 'NOT_FOUND');
    // jurnal dari modul lain (folio, POS, ...) dikoreksi lewat modulnya agar dokumen sumber ikut konsisten
    if (original.sourceModule !== 'MANUAL') throw new AppError(409, 'JOURNAL_NOT_MANUAL', undefined, { sourceModule: original.sourceModule });
    const date = await journalDate(db, propertyId, body.date);
    if (date < fromDbDate(original.businessDate)) throw new AppError(400, 'DATE_BEFORE_ORIGINAL');

    const reversal = await db.$transaction(async (tx) => {
      const j = await reverseJournal(tx, { propertyId, entryId: id, date, reason: body.reason, createdBy: actor.userId });
      await recordAudit(tx, {
        category: 'APPROVAL',
        action: 'journal.reverse',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'journal_entry',
        entityId: id,
        after: { reversalId: j.id, number: j.number, date },
        reason: body.reason,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return j;
    });
    queueEvent(res, { type: 'journal.reversed', propertyId, feature: 'journal', payload: { id, reversalId: reversal.id } });
    res.status(201).json(await load(propertyId, reversal.id));
  });

  return router;
}
