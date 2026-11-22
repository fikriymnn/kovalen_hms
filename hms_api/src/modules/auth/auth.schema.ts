import { z } from 'zod';
import { THEME_IDS } from '../../core/settings/catalog.js';

const i18nText = z.record(z.string(), z.string()).meta({ id: 'I18nText', example: { id: 'Pemilik', en: 'Owner' } });

export const deviceInputSchema = z
  .object({
    id: z.uuid().meta({ description: 'ID perangkat (UUID) yang dibuat aplikasi sekali dan disimpan lokal' }),
    name: z.string().trim().min(1).max(100).meta({ example: 'PC Front Desk 1' }),
    platform: z.enum(['windows', 'android', 'web']),
    appVersion: z.string().max(30).optional().meta({ example: '0.1.0' }),
  })
  .meta({ id: 'DeviceInput' });

export const loginBodySchema = z
  .object({
    username: z.string().trim().min(1).max(100).meta({ example: 'owner' }),
    password: z.string().min(1).max(200),
    device: deviceInputSchema.optional().meta({ description: 'Wajib dari aplikasi; boleh kosong saat uji lewat docs' }),
  })
  .meta({ id: 'LoginRequest' });

export const refreshBodySchema = z
  .object({ refreshToken: z.string().min(1).optional().meta({ description: 'Kosongkan bila memakai mode cookie (klien web)' }) })
  .meta({ id: 'RefreshRequest' });

export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(1).max(200).meta({
      description: 'Minimal 10 karakter, ada huruf dan angka, tidak mengandung username, beda dari password lama',
    }),
  })
  .meta({ id: 'ChangePasswordRequest' });

export const accessiblePropertySchema = z
  .object({
    id: z.uuid(),
    code: z.string().meta({ example: 'HDK01' }),
    name: z.string().meta({ example: 'Hotel Demo Kovalen Bandung' }),
    role: z.object({ code: z.string().meta({ example: 'OWNER' }), name: i18nText }),
    permissions: z.array(z.string()).meta({ description: 'Izin di hotel ini, format "fitur:aksi"', example: ['room:read', 'room:update'] }),
    theme: z.enum(THEME_IDS).meta({ description: 'Tema warna hotel untuk aplikasi' }),
  })
  .meta({ id: 'AccessibleProperty' });

export const userProfileSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    fullName: z.string(),
    language: z.string().meta({ example: 'id' }),
    mustChangePassword: z.boolean(),
    organization: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    properties: z.array(accessiblePropertySchema),
  })
  .meta({ id: 'UserProfile' });

export const tokenPairSchema = z
  .object({
    accessToken: z.string(),
    accessTokenExpiresIn: z.number().int().meta({ description: 'Detik', example: 900 }),
    refreshToken: z.string().optional().meta({ description: 'Tidak dikirim di mode cookie: refresh token ada di cookie httpOnly' }),
    refreshTokenExpiresAt: z.iso.datetime(),
  })
  .meta({ id: 'TokenPair' });

export const loginResponseSchema = tokenPairSchema
  .extend({ user: userProfileSchema })
  .meta({ id: 'LoginResponse' });

export type LoginBody = z.infer<typeof loginBodySchema>;
export type DeviceInput = z.infer<typeof deviceInputSchema>;
export type UserProfile = z.infer<typeof userProfileSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
