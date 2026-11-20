import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import {
  businessDateViewSchema,
  docTypeParamSchema,
  numberingViewSchema,
  previewBodySchema,
  previewResultSchema,
  putNextNumberBodySchema,
  putNumberingBodySchema,
  putSettingBodySchema,
  settingHistorySchema,
  settingKeyParamSchema,
  settingListQuerySchema,
  settingViewSchema,
} from './settings.schema.js';

const header = { header: propertyHeaderParams };
const withKey = { header: propertyHeaderParams, path: settingKeyParamSchema };
const withDoc = { header: propertyHeaderParams, path: docTypeParamSchema };
const notFound = { '404': errorResponse('SETTING_NOT_FOUND') };
const tokens =
  'Token format: `{PROP}` kode hotel, `{YYYY}`/`{YY}` tahun, `{MM}` bulan, `{DD}` tanggal, `{SEQ}` atau `{SEQ:5}` nomor urut. ' +
  'Teks lain (huruf, angka, `/ - _ .` spasi) ditulis apa adanya. Tanggal memakai business date. ' +
  'Reset bulanan wajib memuat tahun dan `{MM}`, reset harian wajib memuat tahun, `{MM}`, `{DD}`, agar nomor tidak kembar.';

export const settingsPaths: ZodOpenApiPathsObject = {
  '/api/v1/settings': {
    get: {
      tags: ['Settings'],
      summary: 'Semua setting hotel aktif',
      description: 'Nilai yang belum diubah memakai default (`isDefault: true`). Butuh izin `setting:read`.',
      requestParams: { ...header, query: settingListQuerySchema },
      responses: { '200': { description: 'Daftar setting', content: jsonContent(z.array(settingViewSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/settings/{key}': {
    get: {
      tags: ['Settings'],
      summary: 'Detail setting',
      requestParams: withKey,
      responses: { '200': { description: 'Setting', content: jsonContent(settingViewSchema) }, ...protectedErrors, ...notFound },
    },
    put: {
      tags: ['Settings'],
      summary: 'Ubah setting',
      description: 'Nilai divalidasi sesuai tipe setting. Perubahan tercatat di riwayat dan audit log. Butuh izin `setting:update`.',
      requestParams: withKey,
      requestBody: { content: jsonContent(putSettingBodySchema) },
      responses: { '200': { description: 'Setting', content: jsonContent(settingViewSchema) }, ...protectedErrors, ...notFound },
    },
    delete: {
      tags: ['Settings'],
      summary: 'Kembalikan setting ke default',
      requestParams: withKey,
      responses: { '200': { description: 'Setting', content: jsonContent(settingViewSchema) }, ...protectedErrors, ...notFound },
    },
  },
  '/api/v1/settings/{key}/history': {
    get: {
      tags: ['Settings'],
      summary: 'Riwayat perubahan setting (50 terakhir)',
      requestParams: withKey,
      responses: { '200': { description: 'Riwayat', content: jsonContent(z.array(settingHistorySchema)) }, ...protectedErrors, ...notFound },
    },
  },
  '/api/v1/numbering': {
    get: {
      tags: ['Numbering'],
      summary: 'Format dan counter semua jenis dokumen',
      description: `Termasuk contoh nomor berikutnya. Butuh izin \`setting:read\`.\n\n${tokens}`,
      requestParams: header,
      responses: { '200': { description: 'Daftar', content: jsonContent(z.array(numberingViewSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/numbering/preview': {
    post: {
      tags: ['Numbering'],
      summary: 'Uji format tanpa menyimpan',
      description: tokens,
      requestParams: header,
      requestBody: { content: jsonContent(previewBodySchema) },
      responses: { '200': { description: 'Hasil uji', content: jsonContent(previewResultSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/numbering/{docType}': {
    get: {
      tags: ['Numbering'],
      summary: 'Format dan counter satu jenis dokumen',
      requestParams: withDoc,
      responses: { '200': { description: 'Numbering', content: jsonContent(numberingViewSchema) }, ...protectedErrors },
    },
    put: {
      tags: ['Numbering'],
      summary: 'Ubah format nomor',
      description: `Butuh izin \`setting:update\`. Counter periode berjalan tidak berubah.\n\n${tokens}`,
      requestParams: withDoc,
      requestBody: { content: jsonContent(putNumberingBodySchema) },
      responses: { '200': { description: 'Numbering', content: jsonContent(numberingViewSchema) }, ...protectedErrors },
    },
    delete: {
      tags: ['Numbering'],
      summary: 'Kembalikan format ke default',
      requestParams: withDoc,
      responses: { '200': { description: 'Numbering', content: jsonContent(numberingViewSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/numbering/{docType}/next-number': {
    put: {
      tags: ['Numbering'],
      summary: 'Lanjutkan nomor dari sistem lama',
      description: 'Atur nomor urut berikutnya untuk periode berjalan. Hanya boleh naik, supaya tidak ada nomor kembar. Butuh izin `setting:update`.',
      requestParams: withDoc,
      requestBody: { content: jsonContent(putNextNumberBodySchema) },
      responses: {
        '200': { description: 'Numbering', content: jsonContent(numberingViewSchema) },
        ...protectedErrors,
        '409': errorResponse('NEXT_NUMBER_TOO_LOW'),
      },
    },
  },
  '/api/v1/business-date': {
    get: {
      tags: ['Settings'],
      summary: 'Business date hotel aktif',
      description:
        'Tanggal operasional hotel, terpisah dari jam komputer. Hanya maju satu hari lewat night audit. Butuh izin `business_date:read`.',
      requestParams: header,
      responses: { '200': { description: 'Business date', content: jsonContent(businessDateViewSchema) }, ...protectedErrors },
    },
  },
};
