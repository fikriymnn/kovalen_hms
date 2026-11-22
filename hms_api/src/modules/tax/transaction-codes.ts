/** Transaction code: pajak yang melekat, posting rule per komponen, dan preview posting. */
import { Router } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { requirePermission } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { recordAudit } from '../../core/audit/audit.service.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { getBusinessDate } from '../../core/business-date/business-date.service.js';
import { actorInfo, assertReference, CrudService, crudPaths, crudRoutes, type ActorInfo, type CrudResource, type CrudRow, type Tx } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { planTransaction, presentPlan } from '../../core/posting/posting.service.js';
import {
  createTrxBodySchema,
  previewBodySchema,
  previewResultSchema,
  putRulesBodySchema,
  putTaxesBodySchema,
  TRX_GROUPS,
  trxViewSchema,
  UNTAXED_GROUPS,
  updateTrxBodySchema,
} from './tax.schema.js';

const accountRef = { select: { id: true, code: true, name: true } } as const;

type TrxRow = CrudRow & {
  taxes: { taxType: { id: string; code: string; name: unknown; sequence: number; isActive: boolean } }[];
  postingRules: { component: string; debitAccount: unknown; creditAccount: unknown; departmentId: string | null }[];
};

function presentTrx(row: CrudRow) {
  const r = row as TrxRow;
  const taxes = r.taxes.map((t) => t.taxType).sort((a, b) => a.sequence - b.sequence);
  const components = ['BASE', ...taxes.filter((t) => t.isActive).map((t) => t.code)];
  const ruleComponents = new Set(r.postingRules.map((p) => p.component));
  return {
    ...r,
    taxes: taxes.map(({ id, code, name, sequence }) => ({ id, code, name, sequence })),
    postingRules: r.postingRules.map(({ component, debitAccount, creditAccount, departmentId }) => ({ component, debitAccount, creditAccount, departmentId })),
    missingRules: components.filter((c) => !ruleComponents.has(c)),
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const transactionCodeResource: CrudResource<any, any, any> = {
  /* eslint-enable @typescript-eslint/no-explicit-any */
  entity: 'transaction_code',
  feature: 'transaction_code',
  path: '/transaction-codes',
  tag: 'Tax & Posting',
  label: 'transaction code',
  delegate: (db: Db | Tx) => db.transactionCode,
  createSchema: createTrxBodySchema,
  updateSchema: updateTrxBodySchema,
  querySchema: z.object({ group: z.enum(TRX_GROUPS).optional() }),
  viewSchema: trxViewSchema,
  orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  include: {
    taxes: { include: { taxType: { select: { id: true, code: true, name: true, sequence: true, isActive: true } } } },
    postingRules: { orderBy: { component: 'asc' }, include: { debitAccount: accountRef, creditAccount: accountRef } },
  },
  where: (q: { group?: string }) => (q.group ? { group: q.group } : {}),
  present: presentTrx,
  validate: async ({ db, property }, data, current) => {
    await assertReference(db.department, data.departmentId, property.propertyId, 'departmentId', current?.departmentId);
    const group = (data.group ?? current?.group) as string | undefined;
    const arTransfer = (data.arTransfer ?? current?.arTransfer) as boolean | undefined;
    if (arTransfer && group !== 'PAYMENT') throw new AppError(400, 'AR_TRANSFER_GROUP_INVALID');
    if (current && data.group && UNTAXED_GROUPS.has(data.group)) {
      const taxed = await db.transactionCodeTax.count({ where: { transactionCodeId: current.id as string } });
      if (taxed > 0) throw new AppError(409, 'TAX_NOT_ALLOWED', undefined, { group: data.group }, { group: data.group });
    }
  },
};

/** Naikkan version transaction code dalam transaksi (optimistic lock untuk ubah pajak / rule). */
async function bumpVersion(tx: Tx, actor: ActorInfo, id: string, version: number) {
  const r = await tx.transactionCode.updateMany({
    where: { id, propertyId: actor.property.propertyId, version },
    data: { version: { increment: 1 } },
  });
  if (r.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
}

export function transactionCodeRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new CrudService(db, transactionCodeResource);
  return crudRoutes(transactionCodeResource, service, {
    tokens,
    access,
    extend: (router) => {
      router.put('/:id/taxes', requirePermission('transaction_code', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = z.object({ id: z.uuid() }).parse(req.params);
        const body = putTaxesBodySchema.parse(req.body);
        const current = await service.get(actor.property, id);
        const taxTypeIds = [...new Set(body.taxTypeIds)];
        if (taxTypeIds.length && UNTAXED_GROUPS.has(current.group as string)) {
          throw new AppError(409, 'TAX_NOT_ALLOWED', undefined, { group: current.group }, { group: current.group as string });
        }
        const found = await db.taxType.count({ where: { id: { in: taxTypeIds }, propertyId, isActive: true } });
        if (found !== taxTypeIds.length) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'taxTypeIds' });

        await db.$transaction(async (tx) => {
          await bumpVersion(tx, actor, id, body.version);
          await tx.transactionCodeTax.deleteMany({ where: { transactionCodeId: id } });
          if (taxTypeIds.length) await tx.transactionCodeTax.createMany({ data: taxTypeIds.map((taxTypeId) => ({ transactionCodeId: id, taxTypeId })) });
          await recordAudit(tx, {
            category: 'DATA',
            action: 'transaction_code.set_taxes',
            propertyId,
            userId: actor.userId,
            deviceId: actor.deviceId,
            entity: 'transaction_code',
            entityId: id,
            before: { taxTypeIds: (current.taxes as { taxType: { id: string } }[]).map((t) => t.taxType.id) },
            after: { taxTypeIds },
            ...(actor.ip ? { ip: actor.ip } : {}),
          });
        });
        queueEvent(res, { type: 'transaction_code.updated', propertyId, feature: 'transaction_code', payload: { id } });
        res.json(await service.view(actor.property, id));
      });

      router.put('/:id/posting-rules', requirePermission('posting_rule', 'update'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = z.object({ id: z.uuid() }).parse(req.params);
        const body = putRulesBodySchema.parse(req.body);
        const current = (await service.get(actor.property, id)) as TrxRow;

        const allowed = new Set(['BASE', ...current.taxes.map((t) => t.taxType.code)]);
        const seen = new Set<string>();
        for (const r of body.rules) {
          if (!allowed.has(r.component)) throw new AppError(400, 'POSTING_RULE_COMPONENT_INVALID', undefined, { component: r.component, allowed: [...allowed] });
          if (seen.has(r.component)) throw new AppError(400, 'POSTING_RULE_COMPONENT_INVALID', undefined, { component: r.component, reason: 'duplikat' });
          seen.add(r.component);
          if (r.debitAccountId === r.creditAccountId) throw new AppError(400, 'POSTING_RULE_SAME_ACCOUNT', undefined, { component: r.component });
        }
        const accountIds = [...new Set(body.rules.flatMap((r) => [r.debitAccountId, r.creditAccountId]))];
        const accounts = await db.account.count({ where: { id: { in: accountIds }, propertyId, isPostable: true, isActive: true } });
        if (accounts !== accountIds.length) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'accountId' });
        for (const r of body.rules) await assertReference(db.department, r.departmentId, propertyId, 'departmentId');

        await db.$transaction(async (tx) => {
          await bumpVersion(tx, actor, id, body.version);
          await tx.postingRule.deleteMany({ where: { transactionCodeId: id } });
          await tx.postingRule.createMany({
            data: body.rules.map((r) => ({
              id: newId(),
              transactionCodeId: id,
              component: r.component,
              debitAccountId: r.debitAccountId,
              creditAccountId: r.creditAccountId,
              departmentId: r.departmentId ?? null,
            })),
          });
          await recordAudit(tx, {
            category: 'DATA',
            action: 'transaction_code.set_posting_rules',
            propertyId,
            userId: actor.userId,
            deviceId: actor.deviceId,
            entity: 'transaction_code',
            entityId: id,
            after: { rules: body.rules },
            ...(actor.ip ? { ip: actor.ip } : {}),
          });
        });
        queueEvent(res, { type: 'transaction_code.updated', propertyId, feature: 'transaction_code', payload: { id } });
        res.json(await service.view(actor.property, id));
      });

      // Simulasi: hitung pajak dan jurnal tanpa menyimpan
      router.post('/:id/preview', requirePermission('transaction_code', 'read'), async (req, res) => {
        const actor = actorInfo(req);
        const propertyId = actor.property.propertyId;
        const { id } = z.object({ id: z.uuid() }).parse(req.params);
        const body = previewBodySchema.parse(req.body);
        const current = await service.get(actor.property, id);
        if (!current.isActive) throw new AppError(400, 'TRANSACTION_CODE_INVALID', undefined, undefined, { code: current.code as string });
        const date = body.date ?? (await getBusinessDate(db, propertyId)).businessDate;
        const plan = await planTransaction(db, { propertyId, code: current.code as string, amount: body.amount, date });
        res.json(presentPlan(plan));
      });
    },
  });
}

const withId = { header: propertyHeaderParams, path: z.object({ id: z.uuid() }) };

export const transactionCodePaths: ZodOpenApiPathsObject = {
  ...crudPaths(transactionCodeResource),
  '/api/v1/transaction-codes/{id}/taxes': {
    put: {
      tags: ['Tax & Posting'],
      summary: 'Atur pajak yang melekat',
      description: 'Ganti seluruh daftar pajak. Grup pembayaran/deposit/transfer tidak boleh berpajak. Butuh izin `transaction_code:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(putTaxesBodySchema) },
      responses: { '200': { description: 'Transaction code', content: jsonContent(trxViewSchema) }, ...protectedErrors, '409': errorResponse('TAX_NOT_ALLOWED, VERSION_CONFLICT') },
    },
  },
  '/api/v1/transaction-codes/{id}/posting-rules': {
    put: {
      tags: ['Tax & Posting'],
      summary: 'Atur posting rule (akun debit/kredit per komponen)',
      description:
        'Ganti seluruh rule. Komponen: `BASE` (harga dasar) dan kode tiap pajak yang melekat. ' +
        'Nilai negatif (koreksi) otomatis membalik sisi debit/kredit. Butuh izin `posting_rule:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(putRulesBodySchema) },
      responses: { '200': { description: 'Transaction code', content: jsonContent(trxViewSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/transaction-codes/{id}/preview': {
    post: {
      tags: ['Tax & Posting'],
      summary: 'Simulasi pajak dan jurnal',
      description: 'Hitung service, pajak dan baris jurnal untuk nilai tertentu tanpa menyimpan. Butuh izin `transaction_code:read`.',
      requestParams: withId,
      requestBody: { content: jsonContent(previewBodySchema) },
      responses: {
        '200': { description: 'Rincian', content: jsonContent(previewResultSchema) },
        ...protectedErrors,
        '409': errorResponse('POSTING_RULE_MISSING atau TAX_RATE_MISSING'),
      },
    },
  },
};
