/** Route + OpenAPI city ledger (AR). Semua data dibatasi ke hotel aktif (X-Property-Id). */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { actorInfo, idParamSchema } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { ArService } from './ar.service.js';
import {
  agingSchema,
  allocateSchema,
  arAccountQuerySchema,
  arAccountViewSchema,
  arInvoiceListSchema,
  arInvoiceQuerySchema,
  arInvoiceViewSchema,
  arPaymentListSchema,
  arPaymentQuerySchema,
  arPaymentSchema,
  arPaymentViewSchema,
  createArAccountSchema,
  creditNoteSchema,
  creditNoteViewSchema,
  statementQuerySchema,
  statementSchema,
  updateArAccountSchema,
  voidPaymentSchema,
} from './city-ledger.schema.js';

const pid = (req: Request) => propertyOf(req).propertyId;

/** Event realtime: layar city ledger dan saldo akun disegarkan. */
export function emitAr(res: Response, req: Request, payload: { accountId: string; id?: string }) {
  queueEvent(res, { type: 'ar.updated', propertyId: pid(req), feature: 'city_ledger', payload });
}

export function cityLedgerRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new ArService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const id = (req: Request) => idParamSchema.parse(req.params).id;

  // akun
  router.get('/accounts', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.listAccounts(pid(req), arAccountQuerySchema.parse(req.query)));
  });
  router.get('/accounts/:id', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.getAccount(pid(req), id(req)));
  });
  router.get('/accounts/:id/statement', requirePermission('city_ledger', 'read'), async (req, res) => {
    const q = statementQuerySchema.parse(req.query);
    res.json(await service.statement(pid(req), id(req), q.from, q.to));
  });
  router.post('/accounts', requirePermission('city_ledger', 'create'), async (req, res) => {
    const a = await service.createAccount(actorInfo(req), createArAccountSchema.parse(req.body));
    emitAr(res, req, { accountId: a.id });
    res.status(201).json(a);
  });
  router.patch('/accounts/:id', requirePermission('city_ledger', 'update'), async (req, res) => {
    const a = await service.updateAccount(actorInfo(req), id(req), updateArAccountSchema.parse(req.body));
    emitAr(res, req, { accountId: a.id });
    res.json(a);
  });

  // invoice
  router.get('/invoices', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.listInvoices(pid(req), arInvoiceQuerySchema.parse(req.query)));
  });
  router.get('/invoices/:id', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.getInvoice(pid(req), id(req)));
  });

  // pembayaran
  router.get('/payments', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.listPayments(pid(req), arPaymentQuerySchema.parse(req.query)));
  });
  router.get('/payments/:id', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.getPayment(pid(req), id(req)));
  });
  router.post('/payments', requirePermission('city_ledger', 'create'), async (req, res) => {
    const p = await service.createPayment(actorInfo(req), arPaymentSchema.parse(req.body));
    emitAr(res, req, { accountId: p.account.id, id: p.id });
    res.status(201).json(p);
  });
  router.post('/payments/:id/allocations', requirePermission('city_ledger', 'create'), async (req, res) => {
    const p = await service.allocatePayment(actorInfo(req), id(req), allocateSchema.parse(req.body));
    emitAr(res, req, { accountId: p.account.id, id: p.id });
    res.json(p);
  });
  router.post('/payments/:id/void', requirePermission('city_ledger', 'approve'), async (req, res) => {
    const p = await service.voidPayment(actorInfo(req), id(req), voidPaymentSchema.parse(req.body).reason);
    emitAr(res, req, { accountId: p.account.id, id: p.id });
    res.json(p);
  });

  // credit note
  router.post('/credit-notes', requirePermission('city_ledger', 'update'), async (req, res) => {
    const body = creditNoteSchema.parse(req.body);
    const n = await service.creditNote(actorInfo(req), body);
    const inv = await service.getInvoice(pid(req), n.invoiceId);
    emitAr(res, req, { accountId: inv.account.id, id: inv.id });
    res.status(201).json(n);
  });

  router.get('/aging', requirePermission('city_ledger', 'read'), async (req, res) => {
    res.json(await service.aging(pid(req)));
  });
  return router;
}

const tags = ['City Ledger'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const account = { description: 'Akun', content: jsonContent(arAccountViewSchema) };
const payment = { description: 'Pembayaran', content: jsonContent(arPaymentViewSchema) };

export const cityLedgerPaths: ZodOpenApiPathsObject = {
  '/api/v1/ar/accounts': {
    get: {
      tags,
      summary: 'Daftar akun city ledger',
      description: 'Saldo dihitung saat dibaca: `balance` = sisa invoice − pembayaran belum dialokasikan. Butuh izin `city_ledger:read`.',
      requestParams: { ...header, query: arAccountQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(z.array(arAccountViewSchema)) }, ...protectedErrors },
    },
    post: {
      tags,
      summary: 'Buka akun city ledger untuk perusahaan',
      description: 'Satu akun per perusahaan per hotel. Butuh izin `city_ledger:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createArAccountSchema) },
      responses: { '201': account, ...protectedErrors, '409': errorResponse('AR_ACCOUNT_EXISTS, DUPLICATE_VALUE') },
    },
  },
  '/api/v1/ar/accounts/{id}': {
    get: { tags, summary: 'Detail akun city ledger', requestParams: withId, responses: { '200': account, ...protectedErrors, '404': errorResponse('NOT_FOUND') } },
    patch: {
      tags,
      summary: 'Ubah credit limit, termin, tahan kredit, nonaktifkan',
      description: 'Butuh izin `city_ledger:update` dan `version` terakhir.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateArAccountSchema) },
      responses: { '200': account, ...protectedErrors, '409': errorResponse('VERSION_CONFLICT') },
    },
  },
  '/api/v1/ar/accounts/{id}/statement': {
    get: {
      tags,
      summary: 'Statement akun per periode',
      description: 'Saldo awal, mutasi (invoice, pembayaran, void pembayaran, credit note) dan saldo akhir.',
      requestParams: { ...withId, query: statementQuerySchema },
      responses: { '200': { description: 'Statement', content: jsonContent(statementSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/ar/invoices': {
    get: {
      tags,
      summary: 'Daftar invoice city ledger',
      description: 'Invoice lahir dari transfer folio dengan kode pembayaran CL (`POST /folios/{id}/payments` + `arAccountId`).',
      requestParams: { ...header, query: arInvoiceQuerySchema },
      responses: { '200': { description: 'Daftar', content: jsonContent(arInvoiceListSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/ar/invoices/{id}': {
    get: {
      tags,
      summary: 'Detail invoice + rincian folio + pelunasan',
      requestParams: withId,
      responses: { '200': { description: 'Invoice', content: jsonContent(arInvoiceViewSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
  },
  '/api/v1/ar/payments': {
    get: { tags, summary: 'Daftar pembayaran city ledger', requestParams: { ...header, query: arPaymentQuerySchema }, responses: { '200': { description: 'Daftar', content: jsonContent(arPaymentListSchema) }, ...protectedErrors } },
    post: {
      tags,
      summary: 'Terima pembayaran city ledger',
      description:
        'Transaction code grup AR_PAYMENT; jurnal Dr kas/bank, Cr City Ledger. Alokasi opsional; sisa menjadi kredit akun. ' +
        'Pembayaran tunai tercatat di shift kasir Anda. Butuh izin `city_ledger:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(arPaymentSchema) },
      responses: {
        '201': payment,
        ...protectedErrors,
        '409': errorResponse('AR_ALLOCATION_EXCEEDS_INVOICE, AR_ALLOCATION_EXCEEDS_PAYMENT, SHIFT_REQUIRED, PERIOD_NOT_OPEN'),
      },
    },
  },
  '/api/v1/ar/payments/{id}': {
    get: { tags, summary: 'Detail pembayaran + alokasi', requestParams: withId, responses: { '200': payment, ...protectedErrors, '404': errorResponse('NOT_FOUND') } },
  },
  '/api/v1/ar/payments/{id}/allocations': {
    post: {
      tags,
      summary: 'Alokasikan sisa pembayaran ke invoice',
      requestParams: withId,
      requestBody: { content: jsonContent(allocateSchema) },
      responses: { '200': payment, ...protectedErrors, '409': errorResponse('AR_ALLOCATION_EXCEEDS_INVOICE, AR_ALLOCATION_EXCEEDS_PAYMENT, AR_PAYMENT_VOIDED') },
    },
  },
  '/api/v1/ar/payments/{id}/void': {
    post: {
      tags,
      summary: 'Void pembayaran city ledger',
      description: 'Jurnal pembalik di business date, alokasi dilepas dan invoice kembali OPEN. Butuh izin `city_ledger:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(voidPaymentSchema) },
      responses: { '200': payment, ...protectedErrors, '409': errorResponse('AR_PAYMENT_VOIDED, PERIOD_NOT_OPEN') },
    },
  },
  '/api/v1/ar/credit-notes': {
    post: {
      tags,
      summary: 'Credit note invoice',
      description: 'Transaction code grup AR_ADJUSTMENT; jurnal Dr allowance, Cr City Ledger. Dibatasi approval limit `ar.adjust`. Butuh izin `city_ledger:update`.',
      requestParams: header,
      requestBody: { content: jsonContent(creditNoteSchema) },
      responses: {
        '201': { description: 'Credit note', content: jsonContent(creditNoteViewSchema) },
        ...protectedErrors,
        '403': errorResponse('AR_ADJUST_LIMIT_EXCEEDED'),
        '409': errorResponse('AR_ALLOCATION_EXCEEDS_INVOICE'),
      },
    },
  },
  '/api/v1/ar/aging': {
    get: {
      tags,
      summary: 'Aging piutang (umur dari jatuh tempo)',
      description: 'Per akun: belum jatuh tempo, 1–30, 31–60, 61–90, >90 hari menurut business date.',
      requestParams: header,
      responses: { '200': { description: 'Aging', content: jsonContent(agingSchema) }, ...protectedErrors },
    },
  },
};
