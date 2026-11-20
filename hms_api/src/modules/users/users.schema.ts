import { z } from 'zod';

export const userIdParamSchema = z.object({ id: z.uuid() });

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,29}$/, 'Huruf kecil, angka, titik, garis bawah, strip; 3–30 karakter')
  .meta({ example: 'sari.fo' });

export const accessInputSchema = z
  .object({
    scope: z.enum(['property', 'organization']).meta({
      description: '`property` = role di hotel aktif (X-Property-Id); `organization` = berlaku di semua hotel',
    }),
    roleId: z.uuid(),
  })
  .meta({ id: 'UserAccessInput' });

export const createUserBodySchema = z
  .object({
    username,
    fullName: z.string().trim().min(1).max(100).meta({ example: 'Sari Rahmawati' }),
    email: z.email().max(200).optional(),
    language: z.enum(['id', 'en']).default('id'),
    password: z.string().min(1).max(200).optional().meta({
      description: 'Kosongkan agar server membuat password sementara acak (dikembalikan sekali di respons)',
    }),
    access: accessInputSchema,
  })
  .meta({ id: 'CreateUserRequest' });

export const updateUserBodySchema = z
  .object({
    version: z.number().int().positive(),
    fullName: z.string().trim().min(1).max(100).optional(),
    email: z.email().max(200).nullable().optional(),
    language: z.enum(['id', 'en']).optional(),
    isActive: z.boolean().optional().meta({ description: 'false = nonaktifkan; semua sesi user langsung dicabut' }),
  })
  .meta({ id: 'UpdateUserRequest' });

export const setRoleBodySchema = z
  .object({ roleId: z.uuid().nullable().meta({ description: 'null = cabut akses' }) })
  .meta({ id: 'SetUserRoleRequest' });

const roleRef = z
  .object({ id: z.uuid(), code: z.string(), name: z.record(z.string(), z.string()), level: z.number().int() })
  .meta({ id: 'RoleRef' });

const userBase = {
  id: z.uuid(),
  username: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  language: z.string(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  isLocked: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  version: z.number().int(),
};

export const userSummarySchema = z
  .object({
    ...userBase,
    organizationRole: roleRef.nullable(),
    propertyRole: roleRef.nullable().meta({ description: 'Role khusus di hotel aktif (menimpa role organisasi)' }),
  })
  .meta({ id: 'UserSummary' });

export const userDetailSchema = z
  .object({
    ...userBase,
    organizationRole: roleRef.nullable(),
    propertyRoles: z.array(
      z.object({ property: z.object({ id: z.uuid(), code: z.string(), name: z.string() }), role: roleRef }),
    ),
  })
  .meta({ id: 'UserDetail' });

export const createUserResponseSchema = userDetailSchema
  .extend({
    temporaryPassword: z.string().nullable().meta({ description: 'Hanya muncul sekali jika password dibuat server' }),
  })
  .meta({ id: 'CreateUserResponse' });

export const resetPasswordResponseSchema = z
  .object({ temporaryPassword: z.string().meta({ description: 'Berikan ke user; wajib diganti saat login' }) })
  .meta({ id: 'ResetPasswordResponse' });

export type CreateUserBody = z.infer<typeof createUserBodySchema>;
export type UpdateUserBody = z.infer<typeof updateUserBodySchema>;
export type UserDetail = z.infer<typeof userDetailSchema>;
export type UserSummary = z.infer<typeof userSummarySchema>;
