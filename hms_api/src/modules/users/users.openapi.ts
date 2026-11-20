import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import {
  createUserBodySchema,
  createUserResponseSchema,
  resetPasswordResponseSchema,
  setRoleBodySchema,
  updateUserBodySchema,
  userDetailSchema,
  userIdParamSchema,
  userSummarySchema,
} from './users.schema.js';

const rules =
  'Aturan: hanya user dengan semua role **di bawah** level Anda yang bisa dikelola (bukan diri sendiri); ' +
  'role yang diberikan harus berlevel di bawah Anda dan semua izinnya Anda miliki.';
const params = { header: propertyHeaderParams, path: userIdParamSchema };
const detail = (description: string) => ({ description, content: jsonContent(userDetailSchema) });
const userErrors = {
  ...protectedErrors,
  '403': errorResponse('FORBIDDEN, USER_LEVEL_FORBIDDEN, USER_SELF_FORBIDDEN, ROLE_LEVEL_FORBIDDEN atau PERMISSION_ESCALATION'),
  '404': errorResponse('USER_NOT_FOUND atau ROLE_NOT_FOUND'),
};

export const usersPaths: ZodOpenApiPathsObject = {
  '/api/v1/users': {
    get: {
      tags: ['Users'],
      summary: 'Daftar user yang punya akses ke hotel aktif',
      description: 'Butuh izin `user:read`.',
      requestParams: { header: propertyHeaderParams },
      responses: { '200': { description: 'Daftar user', content: jsonContent(z.array(userSummarySchema)) }, ...protectedErrors },
    },
    post: {
      tags: ['Users'],
      summary: 'Buat user',
      description: `Butuh izin \`user:create\`. User baru wajib ganti password saat login pertama. ${rules}`,
      requestParams: { header: propertyHeaderParams },
      requestBody: { content: jsonContent(createUserBodySchema) },
      responses: {
        '201': { description: 'User dibuat', content: jsonContent(createUserResponseSchema) },
        ...userErrors,
        '400': errorResponse('VALIDATION_FAILED atau PASSWORD_POLICY'),
        '409': errorResponse('USERNAME_TAKEN atau ROLE_INACTIVE'),
      },
    },
  },
  '/api/v1/users/{id}': {
    get: {
      tags: ['Users'],
      summary: 'Detail user dan semua aksesnya',
      requestParams: params,
      responses: { '200': detail('Detail user'), ...userErrors },
    },
    patch: {
      tags: ['Users'],
      summary: 'Ubah data user / nonaktifkan',
      description: `Butuh izin \`user:update\` dan \`version\`. Menonaktifkan user langsung mencabut semua sesinya. ${rules}`,
      requestParams: params,
      requestBody: { content: jsonContent(updateUserBodySchema) },
      responses: { '200': detail('User diubah'), ...userErrors, '409': errorResponse('VERSION_CONFLICT') },
    },
  },
  '/api/v1/users/{id}/property-role': {
    put: {
      tags: ['Users'],
      summary: 'Set / cabut role user di hotel aktif',
      requestParams: params,
      requestBody: { content: jsonContent(setRoleBodySchema) },
      responses: { '200': detail('Akses diubah'), ...userErrors },
    },
  },
  '/api/v1/users/{id}/organization-role': {
    put: {
      tags: ['Users'],
      summary: 'Set / cabut role tingkat organisasi (semua hotel)',
      description: 'Hanya untuk user yang sendiri memegang role tingkat organisasi (misal Owner).',
      requestParams: params,
      requestBody: { content: jsonContent(setRoleBodySchema) },
      responses: { '200': detail('Akses diubah'), ...userErrors },
    },
  },
  '/api/v1/users/{id}/reset-password': {
    post: {
      tags: ['Users'],
      summary: 'Reset password user (oleh atasan)',
      description: 'Membuat password sementara, membuka kunci akun, mencabut semua sesi. User wajib ganti password saat login.',
      requestParams: params,
      responses: { '200': { description: 'Password sementara', content: jsonContent(resetPasswordResponseSchema) }, ...userErrors },
    },
  },
};
