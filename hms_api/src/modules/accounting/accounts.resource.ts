/** Chart of accounts per hotel, memakai CRUD factory. */
import { z } from 'zod';
import { assertNotInUse, assertReference, type CrudResource, type Tx } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { fmt, ZERO } from '../../core/money.js';
import { auditFieldsSchema, i18nTextSchema, versionSchema, isActiveSchema } from '../master-data/common.schema.js';

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'CONTRA_REVENUE', 'COST_OF_SALES', 'EXPENSE'] as const;
export const PNL_TYPES = ['REVENUE', 'CONTRA_REVENUE', 'COST_OF_SALES', 'EXPENSE'] as const;
type AccountType = (typeof ACCOUNT_TYPES)[number];

export const defaultNormalBalance = (type: AccountType) =>
  type === 'ASSET' || type === 'EXPENSE' || type === 'COST_OF_SALES' || type === 'CONTRA_REVENUE' ? 'DEBIT' : 'CREDIT';

const accountCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9A-Z][0-9A-Z.-]{0,19}$/, 'Angka/huruf besar, titik atau -; maksimal 20 karakter')
  .meta({ example: '1110' });

const shape = {
  code: accountCode,
  name: i18nTextSchema,
  type: z.enum(ACCOUNT_TYPES),
  normalBalance: z.enum(['DEBIT', 'CREDIT']).meta({ description: 'Kosongkan untuk mengikuti tipe akun' }),
  usaliSection: z.string().trim().max(30).nullable().meta({ example: 'ROOMS' }),
  departmentId: z.uuid().nullable(),
  parentId: z.uuid().nullable().meta({ description: 'Akun induk (harus akun header, isPostable=false)' }),
  isPostable: z.boolean().meta({ description: 'false = akun header/grup, tidak bisa dipakai di jurnal' }),
};

const createSchema = z
  .object({
    code: shape.code,
    name: shape.name,
    type: shape.type,
    normalBalance: shape.normalBalance.optional(),
    usaliSection: shape.usaliSection.optional(),
    departmentId: shape.departmentId.optional(),
    parentId: shape.parentId.optional(),
    isPostable: shape.isPostable.default(true),
  })
  .transform((v) => ({ ...v, normalBalance: v.normalBalance ?? defaultNormalBalance(v.type) }))
  .meta({ id: 'CreateAccountRequest' });

const updateSchema = z
  .object({
    version: versionSchema,
    isActive: isActiveSchema.optional(),
    code: shape.code.optional(),
    name: shape.name.optional(),
    type: shape.type.optional(),
    normalBalance: shape.normalBalance.optional(),
    usaliSection: shape.usaliSection.optional(),
    departmentId: shape.departmentId.optional(),
    parentId: shape.parentId.optional(),
    isPostable: shape.isPostable.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Minimal satu field diubah' })
  .meta({ id: 'UpdateAccountRequest' });

type AnyDb = Db | Tx;

async function assertNoCycle(db: AnyDb, accountId: string, newParentId: string): Promise<void> {
  let cursor: string | null = newParentId;
  for (let depth = 0; cursor && depth < 50; depth++) {
    if (cursor === accountId) throw new AppError(400, 'ACCOUNT_CYCLE');
    const parent: { parentId: string | null } | null = await db.account.findUnique({ where: { id: cursor }, select: { parentId: true } });
    cursor = parent?.parentId ?? null;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const accountResource: CrudResource<any, any, any> = {
  /* eslint-enable @typescript-eslint/no-explicit-any */
  entity: 'account',
  feature: 'account',
  path: '/accounts',
  tag: 'Accounting',
  label: 'akun (COA)',
  delegate: (db: AnyDb) => db.account,
  createSchema,
  updateSchema,
  querySchema: z.object({ type: z.enum(ACCOUNT_TYPES).optional(), isPostable: z.stringbool().optional() }),
  viewSchema: z
    .object({ ...auditFieldsSchema, ...shape })
    .meta({ id: 'Account' }),
  orderBy: { code: 'asc' },
  where: (q: { type?: string; isPostable?: boolean }) => ({
    ...(q.type ? { type: q.type } : {}),
    ...(q.isPostable !== undefined ? { isPostable: q.isPostable } : {}),
  }),
  validate: async ({ db, property }, data, current) => {
    const propertyId = property.propertyId;
    await assertReference(db.department, data.departmentId, propertyId, 'departmentId', current?.departmentId);

    if (data.parentId && data.parentId !== current?.parentId) {
      const parent = await db.account.findFirst({ where: { id: data.parentId, propertyId, isActive: true }, select: { isPostable: true } });
      if (!parent) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'parentId' });
      if (parent.isPostable) throw new AppError(400, 'ACCOUNT_PARENT_POSTABLE');
      if (current) await assertNoCycle(db, current.id as string, data.parentId);
    }

    if (!current) return;
    const id = current.id as string;
    const changes = (k: 'type' | 'normalBalance' | 'isPostable') => data[k] !== undefined && data[k] !== current[k];

    if (changes('type') || changes('normalBalance') || changes('isPostable')) {
      const used = await db.journalLine.count({ where: { accountId: id } });
      if (used > 0) throw new AppError(409, 'ACCOUNT_HAS_TRANSACTIONS', undefined, { lines: used });
    }
    if (data.isPostable === true && current.isPostable === false) {
      const children = await db.account.count({ where: { parentId: id } });
      if (children > 0) throw new AppError(409, 'ACCOUNT_HAS_CHILDREN');
    }

    await assertNotInUse(data, current, [
      { label: 'account', count: () => db.account.count({ where: { propertyId, parentId: id, isActive: true } }) },
      {
        label: 'posting_rule',
        count: () =>
          db.postingRule.count({
            where: { OR: [{ debitAccountId: id }, { creditAccountId: id }], transactionCode: { isActive: true } },
          }),
      },
    ]);
    if (data.isActive === false && current.isActive !== false) {
      const sum = await db.journalLine.aggregate({ where: { accountId: id }, _sum: { debit: true, credit: true } });
      const debit = sum._sum.debit ?? ZERO;
      if (!debit.equals(sum._sum.credit ?? ZERO)) throw new AppError(409, 'ACCOUNT_HAS_BALANCE', undefined, { balance: fmt(debit.minus(sum._sum.credit ?? ZERO)) });
    }
  },
};
