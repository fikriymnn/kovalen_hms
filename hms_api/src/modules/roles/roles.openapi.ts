import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { z } from 'zod';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import { createRoleBodySchema, permissionCatalogSchema, roleDetailSchema, roleIdParamSchema, roleSummarySchema, updateRoleBodySchema } from './roles.schema.js';

const rules =
  'Aturan: hanya role dengan level **lebih besar** dari level Anda yang bisa dibuat/diubah/dihapus; ' +
  'izin yang diberikan harus Anda miliki sendiri; role Owner tidak bisa diubah.';

export const rolesPaths: ZodOpenApiPathsObject = {
  '/api/v1/roles/catalog': {
    get: {
      tags: ['Roles'],
      summary: 'Katalog fitur, aksi dan aksi approval',
      description: 'Untuk menyusun layar matriks izin. Butuh izin `role:read`.',
      requestParams: { header: propertyHeaderParams },
      responses: { '200': { description: 'Katalog', content: jsonContent(permissionCatalogSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/roles': {
    get: {
      tags: ['Roles'],
      summary: 'Daftar role organisasi',
      description: 'Butuh izin `role:read`.',
      requestParams: { header: propertyHeaderParams },
      responses: { '200': { description: 'Daftar role', content: jsonContent(z.array(roleSummarySchema)) }, ...protectedErrors },
    },
    post: {
      tags: ['Roles'],
      summary: 'Buat role',
      description: `Butuh izin \`role:create\`. ${rules}`,
      requestParams: { header: propertyHeaderParams },
      requestBody: { content: jsonContent(createRoleBodySchema) },
      responses: {
        '201': { description: 'Role dibuat', content: jsonContent(roleDetailSchema) },
        ...protectedErrors,
        '403': errorResponse('FORBIDDEN, ROLE_LEVEL_FORBIDDEN atau PERMISSION_ESCALATION'),
        '409': errorResponse('ROLE_CODE_TAKEN'),
      },
    },
  },
  '/api/v1/roles/{id}': {
    get: {
      tags: ['Roles'],
      summary: 'Detail role: izin dan batas approval',
      requestParams: { header: propertyHeaderParams, path: roleIdParamSchema },
      responses: {
        '200': { description: 'Detail role', content: jsonContent(roleDetailSchema) },
        ...protectedErrors,
        '404': errorResponse('ROLE_NOT_FOUND'),
      },
    },
    patch: {
      tags: ['Roles'],
      summary: 'Ubah role',
      description: `Butuh izin \`role:update\` dan \`version\` terakhir (optimistic lock). ${rules}`,
      requestParams: { header: propertyHeaderParams, path: roleIdParamSchema },
      requestBody: { content: jsonContent(updateRoleBodySchema) },
      responses: {
        '200': { description: 'Role diubah', content: jsonContent(roleDetailSchema) },
        ...protectedErrors,
        '403': errorResponse('FORBIDDEN, ROLE_PROTECTED, ROLE_LEVEL_FORBIDDEN atau PERMISSION_ESCALATION'),
        '404': errorResponse('ROLE_NOT_FOUND'),
        '409': errorResponse('VERSION_CONFLICT'),
      },
    },
    delete: {
      tags: ['Roles'],
      summary: 'Hapus role',
      description: 'Hanya role buatan sendiri yang tidak dipakai user. Role bawaan cukup dinonaktifkan.',
      requestParams: { header: propertyHeaderParams, path: roleIdParamSchema },
      responses: {
        '204': { description: 'Role dihapus' },
        ...protectedErrors,
        '404': errorResponse('ROLE_NOT_FOUND'),
        '409': errorResponse('ROLE_IN_USE atau ROLE_SYSTEM_UNDELETABLE'),
      },
    },
  },
};
