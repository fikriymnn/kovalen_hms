import { z } from 'zod';
import { ACTIONS, APPROVAL_ACTIONS, FEATURES } from '../../core/auth/permissions.js';

const i18nText = z
  .object({ id: z.string().trim().min(1).max(100), en: z.string().trim().min(1).max(100) })
  .catchall(z.string().max(100))
  .meta({ id: 'I18nName', example: { id: 'Supervisor Front Office', en: 'Front Office Supervisor' } });

export const permissionSchema = z
  .object({ feature: z.enum(FEATURES), action: z.enum(ACTIONS) })
  .meta({ id: 'Permission', example: { feature: 'room', action: 'update' } });

const approvalActionKeys = Object.keys(APPROVAL_ACTIONS) as [keyof typeof APPROVAL_ACTIONS, ...(keyof typeof APPROVAL_ACTIONS)[]];

export const approvalLimitSchema = z
  .object({
    action: z.enum(approvalActionKeys),
    maxAmount: z
      .string()
      .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Angka desimal, maksimal 2 angka di belakang koma')
      .nullable()
      .meta({ description: 'null = tanpa batas', example: '500000.00' }),
  })
  .meta({ id: 'ApprovalLimit' });

export const roleIdParamSchema = z.object({ id: z.uuid() });

export const createRoleBodySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,29}$/, 'Huruf besar, angka, garis bawah; 2–30 karakter')
      .meta({ example: 'FO_SUPERVISOR' }),
    name: i18nText,
    level: z.number().int().min(2).max(99).meta({ description: 'Makin kecil makin tinggi. Harus lebih besar dari level Anda.' }),
    permissions: z.array(permissionSchema).max(500).default([]),
    approvalLimits: z.array(approvalLimitSchema).max(50).default([]),
  })
  .meta({ id: 'CreateRoleRequest' });

export const updateRoleBodySchema = z
  .object({
    version: z.number().int().positive().meta({ description: 'Versi saat data dibaca (optimistic lock)' }),
    name: i18nText.optional(),
    level: z.number().int().min(2).max(99).optional(),
    isActive: z.boolean().optional(),
    permissions: z.array(permissionSchema).max(500).optional().meta({ description: 'Jika dikirim, menggantikan seluruh izin role' }),
    approvalLimits: z.array(approvalLimitSchema).max(50).optional().meta({ description: 'Jika dikirim, menggantikan seluruh batas approval' }),
  })
  .meta({ id: 'UpdateRoleRequest' });

const roleBase = {
  id: z.uuid(),
  code: z.string(),
  name: z.record(z.string(), z.string()),
  level: z.number().int(),
  isSystem: z.boolean(),
  isActive: z.boolean(),
  version: z.number().int(),
};

export const roleSummarySchema = z
  .object({ ...roleBase, permissionCount: z.number().int(), userCount: z.number().int() })
  .meta({ id: 'RoleSummary' });

export const roleDetailSchema = z
  .object({
    ...roleBase,
    userCount: z.number().int(),
    permissions: z.array(permissionSchema),
    approvalLimits: z.array(approvalLimitSchema),
  })
  .meta({ id: 'RoleDetail' });

const label = z.object({ id: z.string(), en: z.string() });
export const permissionCatalogSchema = z
  .object({
    features: z.array(z.object({ key: z.string(), label })),
    actions: z.array(z.object({ key: z.string(), label })),
    approvalActions: z.array(z.object({ key: z.string(), label })),
  })
  .meta({ id: 'PermissionCatalog' });

export type CreateRoleBody = z.infer<typeof createRoleBodySchema>;
export type UpdateRoleBody = z.infer<typeof updateRoleBodySchema>;
export type RoleDetail = z.infer<typeof roleDetailSchema>;
