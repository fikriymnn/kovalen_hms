import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { crudPaths, idParamSchema } from '../../core/crud/crud.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import {
  createJournalBodySchema,
  fiscalPeriodSchema,
  journalDetailSchema,
  journalListQuerySchema,
  journalPageSchema,
  openYearBodySchema,
  periodActionBodySchema,
  periodListQuerySchema,
  reopenBodySchema,
  reverseJournalBodySchema,
  trialBalanceQuerySchema,
  trialBalanceSchema,
} from './accounting.schema.js';
import { accountResource } from './accounts.resource.js';

const tag = ['Accounting'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const period = (description: string) => ({ description, content: jsonContent(fiscalPeriodSchema) });

export const accountingPaths: ZodOpenApiPathsObject = {
  ...crudPaths(accountResource),
  '/api/v1/fiscal-periods': {
    get: {
      tags: tag,
      summary: 'Daftar periode fiskal',
      description: 'Butuh izin `fiscal_period:read`.',
      requestParams: { ...header, query: periodListQuerySchema },
      responses: { '200': { description: 'Periode', content: jsonContent(z.array(fiscalPeriodSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/fiscal-periods/years': {
    post: {
      tags: tag,
      summary: 'Buka tahun buku (12 periode)',
      description: 'Butuh izin `fiscal_period:update`.',
      requestParams: header,
      requestBody: { content: jsonContent(openYearBodySchema) },
      responses: {
        '201': { description: '12 periode OPEN', content: jsonContent(z.array(fiscalPeriodSchema)) },
        ...protectedErrors,
        '409': errorResponse('PERIOD_EXISTS'),
      },
    },
  },
  '/api/v1/fiscal-periods/{id}/close': {
    post: {
      tags: tag,
      summary: 'Tutup buku bulanan',
      description: 'Berurutan: periode sebelumnya harus sudah ditutup, dan bulannya sudah lewat menurut business date. Butuh izin `fiscal_period:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(periodActionBodySchema) },
      responses: { '200': period('Periode CLOSED'), ...protectedErrors, '409': errorResponse('PERIOD_ORDER, PERIOD_NOT_ENDED, PERIOD_STATUS_INVALID, VERSION_CONFLICT') },
    },
  },
  '/api/v1/fiscal-periods/{id}/reopen': {
    post: {
      tags: tag,
      summary: 'Buka kembali periode yang ditutup',
      description: 'Hanya periode tertutup terakhir; wajib alasan; tercatat di audit. Butuh izin `fiscal_period:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(reopenBodySchema) },
      responses: { '200': period('Periode OPEN'), ...protectedErrors, '409': errorResponse('PERIOD_ORDER, PERIOD_STATUS_INVALID') },
    },
  },
  '/api/v1/fiscal-periods/{id}/lock': {
    post: {
      tags: tag,
      summary: 'Kunci periode permanen',
      description: 'Setelah audit. Tidak bisa dibuka lagi. Berurutan. Butuh izin `fiscal_period:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(periodActionBodySchema) },
      responses: { '200': period('Periode LOCKED'), ...protectedErrors, '409': errorResponse('PERIOD_ORDER, PERIOD_STATUS_INVALID') },
    },
  },
  '/api/v1/journals': {
    get: {
      tags: tag,
      summary: 'Daftar jurnal',
      description: 'Butuh izin `journal:read`.',
      requestParams: { ...header, query: journalListQuerySchema },
      responses: { '200': { description: 'Halaman jurnal', content: jsonContent(journalPageSchema) }, ...protectedErrors },
    },
    post: {
      tags: tag,
      summary: 'Buat jurnal manual',
      description:
        'Debit = kredit, minimal 2 baris, akun postable. Nomor otomatis dari format JOURNAL. ' +
        'Jurnal yang sudah dibuat tidak bisa diubah atau dihapus; koreksi lewat reversal. Butuh izin `journal:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createJournalBodySchema) },
      responses: {
        '201': { description: 'Jurnal', content: jsonContent(journalDetailSchema) },
        ...protectedErrors,
        '400': errorResponse('JOURNAL_UNBALANCED, JOURNAL_LINE_INVALID, INVALID_REFERENCE, DATE_AFTER_BUSINESS_DATE'),
        '409': errorResponse('PERIOD_NOT_OPEN'),
      },
    },
  },
  '/api/v1/journals/{id}': {
    get: {
      tags: tag,
      summary: 'Detail jurnal',
      requestParams: withId,
      responses: { '200': { description: 'Jurnal', content: jsonContent(journalDetailSchema) }, ...protectedErrors, '404': errorResponse('NOT_FOUND') },
    },
  },
  '/api/v1/journals/{id}/reverse': {
    post: {
      tags: tag,
      summary: 'Reversal jurnal manual',
      description:
        'Membuat jurnal balik (debit/kredit ditukar) dan menandai jurnal asal REVERSED. ' +
        'Jurnal dari modul lain dikoreksi lewat modulnya. Butuh izin `journal:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(reverseJournalBodySchema) },
      responses: {
        '201': { description: 'Jurnal reversal', content: jsonContent(journalDetailSchema) },
        ...protectedErrors,
        '409': errorResponse('JOURNAL_ALREADY_REVERSED, JOURNAL_IS_REVERSAL, JOURNAL_NOT_MANUAL, PERIOD_NOT_OPEN'),
      },
    },
  },
  '/api/v1/reports/trial-balance': {
    get: {
      tags: tag,
      summary: 'Neraca saldo (trial balance)',
      description:
        'Saldo awal, mutasi debit/kredit dan saldo akhir per akun. Akun laba rugi dihitung sejak awal tahun. Butuh izin `journal:read`.',
      requestParams: { ...header, query: trialBalanceQuerySchema },
      responses: { '200': { description: 'Trial balance', content: jsonContent(trialBalanceSchema) }, ...protectedErrors },
    },
  },
};
