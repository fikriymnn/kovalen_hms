import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { errorResponseSchema, jsonContent } from '../../core/openapi/schemas.js';
import {
  changePasswordBodySchema,
  loginBodySchema,
  loginResponseSchema,
  refreshBodySchema,
  tokenPairSchema,
  userProfileSchema,
} from './auth.schema.js';

const error = (description: string) => ({ description, content: jsonContent(errorResponseSchema) });

export const authPaths: ZodOpenApiPathsObject = {
  '/api/v1/auth/login': {
    post: {
      tags: ['Auth'],
      summary: 'Login',
      description:
        'Mengembalikan access token (15 menit) dan refresh token (30 hari), plus profil dan daftar properti yang bisa diakses. ' +
        'Jika `user.mustChangePassword` = true, access token hanya berlaku untuk `/auth/me`, `/auth/change-password` dan `/auth/logout`. ' +
        'Setelah 5 kali password salah, akun dikunci 15 menit.',
      security: [],
      requestBody: { content: jsonContent(loginBodySchema) },
      responses: {
        '200': { description: 'Login berhasil', content: jsonContent(loginResponseSchema) },
        '401': error('INVALID_CREDENTIALS'),
        '403': error('ACCOUNT_INACTIVE atau DEVICE_INACTIVE'),
        '423': error('ACCOUNT_LOCKED'),
        '429': error('TOO_MANY_REQUESTS'),
      },
    },
  },
  '/api/v1/auth/refresh': {
    post: {
      tags: ['Auth'],
      summary: 'Perbarui token (rotasi)',
      description: 'Refresh token lama langsung tidak berlaku. Memakai ulang refresh token lama mencabut seluruh sesi tersebut.',
      security: [],
      requestBody: { content: jsonContent(refreshBodySchema) },
      responses: {
        '200': { description: 'Pasangan token baru', content: jsonContent(tokenPairSchema) },
        '401': error('REFRESH_TOKEN_INVALID atau REFRESH_TOKEN_REUSED'),
      },
    },
  },
  '/api/v1/auth/logout': {
    post: {
      tags: ['Auth'],
      summary: 'Logout (cabut sesi)',
      requestBody: { content: jsonContent(refreshBodySchema) },
      responses: { '204': { description: 'Sesi dicabut' }, '401': error('UNAUTHENTICATED') },
    },
  },
  '/api/v1/auth/change-password': {
    post: {
      tags: ['Auth'],
      summary: 'Ganti password',
      description: 'Semua sesi lain dicabut; respons berisi token baru untuk perangkat ini.',
      requestBody: { content: jsonContent(changePasswordBodySchema) },
      responses: {
        '200': { description: 'Password diganti', content: jsonContent(tokenPairSchema) },
        '400': error('CURRENT_PASSWORD_WRONG atau PASSWORD_POLICY'),
        '401': error('UNAUTHENTICATED'),
      },
    },
  },
  '/api/v1/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'Profil user dan properti yang bisa diakses',
      responses: { '200': { description: 'Profil', content: jsonContent(userProfileSchema) }, '401': error('UNAUTHENTICATED') },
    },
  },
};
