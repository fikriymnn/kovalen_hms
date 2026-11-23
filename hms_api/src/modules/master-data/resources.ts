/**
 * Definisi resource master data hotel. Semua memakai CRUD factory
 * (daftar, detail, tambah, ubah/nonaktifkan) dengan aturan yang sama.
 */
import { z } from 'zod';
import { assertNotInUse, assertReference, type CrudResource } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import type { Tx } from '../../core/crud/crud.js';
import { auditFieldsSchema, codeSchema, emptyQuerySchema, i18nTextSchema, nameSchema, updateOf } from './common.schema.js';

type AnyDb = Db | Tx;
/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyResource = CrudResource<any, any, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------- Gedung ----------
const buildingShape = { code: codeSchema, name: nameSchema.meta({ example: 'Gedung Utama' }) };

export const buildingResource: AnyResource = {
  entity: 'building',
  feature: 'building',
  path: '/buildings',
  tag: 'Master Data',
  label: 'gedung',
  delegate: (db: AnyDb) => db.building,
  createSchema: z.object(buildingShape).meta({ id: 'CreateBuildingRequest' }),
  updateSchema: updateOf(buildingShape, 'UpdateBuildingRequest'),
  querySchema: emptyQuerySchema,
  viewSchema: z.object({ ...auditFieldsSchema, ...buildingShape }).meta({ id: 'Building' }),
  orderBy: { code: 'asc' },
  validate: async ({ db, property }, data, current) => {
    await assertNotInUse(data, current, [
      { label: 'floor', count: () => db.floor.count({ where: { propertyId: property.propertyId, buildingId: current!.id, isActive: true } }) },
    ]);
  },
};

// ---------- Lantai ----------
const floorShape = {
  buildingId: z.uuid(),
  code: codeSchema.meta({ example: '1' }),
  name: nameSchema.meta({ example: 'Lantai 1' }),
  sortOrder: z.number().int().min(0).max(999).default(0),
};

export const floorResource: AnyResource = {
  entity: 'floor',
  feature: 'floor',
  path: '/floors',
  tag: 'Master Data',
  label: 'lantai',
  delegate: (db: AnyDb) => db.floor,
  createSchema: z.object(floorShape).meta({ id: 'CreateFloorRequest' }),
  updateSchema: updateOf({ ...floorShape, sortOrder: z.number().int().min(0).max(999) }, 'UpdateFloorRequest'),
  querySchema: z.object({ buildingId: z.uuid().optional() }),
  viewSchema: z.object({ ...auditFieldsSchema, ...floorShape }).meta({ id: 'Floor' }),
  orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  where: (q: { buildingId?: string }) => (q.buildingId ? { buildingId: q.buildingId } : {}),
  validate: async ({ db, property }, data, current) => {
    await assertReference(db.building, data.buildingId, property.propertyId, 'buildingId', current?.buildingId);
    await assertNotInUse(data, current, [
      { label: 'room', count: () => db.room.count({ where: { propertyId: property.propertyId, floorId: current!.id, isActive: true } }) },
    ]);
  },
};

// ---------- Tipe kamar ----------
const roomTypeShape = {
  code: codeSchema.meta({ example: 'DLX' }),
  name: i18nTextSchema,
  description: i18nTextSchema.nullable().optional(),
  maxAdults: z.number().int().min(1).max(20),
  maxChildren: z.number().int().min(0).max(20).default(0),
  baseOccupancy: z.number().int().min(1).max(20).default(2),
  sortOrder: z.number().int().min(0).max(999).default(0),
  cleaningCredits: z.number().int().min(0).max(20).default(1).meta({ description: 'Kredit bersih housekeeping (departure ×1,5)' }),
};

export const roomTypeResource: AnyResource = {
  entity: 'room_type',
  feature: 'room_type',
  path: '/room-types',
  tag: 'Master Data',
  label: 'tipe kamar',
  delegate: (db: AnyDb) => db.roomType,
  createSchema: z.object(roomTypeShape).meta({ id: 'CreateRoomTypeRequest' }),
  updateSchema: updateOf(
    {
      ...roomTypeShape,
      maxChildren: z.number().int().min(0).max(20),
      baseOccupancy: z.number().int().min(1).max(20),
      sortOrder: z.number().int().min(0).max(999),
      cleaningCredits: z.number().int().min(0).max(20),
    },
    'UpdateRoomTypeRequest',
  ),
  querySchema: emptyQuerySchema,
  viewSchema: z.object({ ...auditFieldsSchema, ...roomTypeShape, description: i18nTextSchema.nullable() }).meta({ id: 'RoomType' }),
  orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  stampUser: true,
  validate: async ({ db, property }, data, current) => {
    const maxAdults = (data.maxAdults ?? current?.maxAdults ?? 2) as number;
    const base = (data.baseOccupancy ?? current?.baseOccupancy ?? 2) as number;
    if (base > maxAdults) {
      throw new AppError(400, 'VALIDATION_FAILED', undefined, [{ path: 'baseOccupancy', message: 'Tidak boleh melebihi maxAdults' }]);
    }
    await assertNotInUse(data, current, [
      { label: 'room', count: () => db.room.count({ where: { propertyId: property.propertyId, roomTypeId: current!.id, isActive: true } }) },
    ]);
  },
};

// ---------- Kamar ----------
export const HK_STATUSES = ['VACANT_CLEAN', 'VACANT_DIRTY', 'OCCUPIED_CLEAN', 'OCCUPIED_DIRTY', 'INSPECTED', 'OUT_OF_ORDER', 'OUT_OF_SERVICE'] as const;

export const roomNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,9}$/, 'Huruf besar, angka atau -; maksimal 10 karakter')
  .meta({ example: '101' });

const roomShape = {
  roomTypeId: z.uuid(),
  floorId: z.uuid().nullable().optional(),
  number: roomNumberSchema,
  notes: z.string().trim().max(500).nullable().optional(),
};

const refSummary = (id: string) => z.object({ id: z.uuid(), code: z.string() }).loose().meta({ id });

export const roomResource: AnyResource = {
  entity: 'room',
  feature: 'room',
  path: '/rooms',
  tag: 'Master Data',
  label: 'kamar',
  delegate: (db: AnyDb) => db.room,
  createSchema: z.object(roomShape).meta({ id: 'CreateRoomRequest' }),
  updateSchema: updateOf(roomShape, 'UpdateRoomRequest'),
  querySchema: z.object({
    roomTypeId: z.uuid().optional(),
    floorId: z.uuid().optional(),
    hkStatus: z.enum(HK_STATUSES).optional(),
  }),
  viewSchema: z
    .object({
      ...auditFieldsSchema,
      ...roomShape,
      floorId: z.uuid().nullable(),
      notes: z.string().nullable(),
      hkStatus: z.enum(HK_STATUSES).meta({ description: 'Diubah lewat modul housekeeping, bukan di sini' }),
      dnd: z.boolean(),
      makeUpRoom: z.boolean(),
      turndown: z.boolean(),
      roomType: refSummary('RoomTypeRef'),
      floor: refSummary('FloorRef').nullable(),
    })
    .meta({ id: 'Room' }),
  orderBy: { number: 'asc' },
  include: {
    roomType: { select: { id: true, code: true, name: true } },
    floor: { select: { id: true, code: true, name: true } },
  },
  stampUser: true,
  where: (q: { roomTypeId?: string; floorId?: string; hkStatus?: string }) => ({
    ...(q.roomTypeId ? { roomTypeId: q.roomTypeId } : {}),
    ...(q.floorId ? { floorId: q.floorId } : {}),
    ...(q.hkStatus ? { hkStatus: q.hkStatus } : {}),
  }),
  validate: async ({ db, property }, data, current) => {
    await assertReference(db.roomType, data.roomTypeId, property.propertyId, 'roomTypeId', current?.roomTypeId);
    await assertReference(db.floor, data.floorId, property.propertyId, 'floorId', current?.floorId);
  },
};

// ---------- Departemen (USALI) ----------
export const DEPARTMENT_CATEGORIES = ['OPERATED', 'UNDISTRIBUTED', 'FIXED_CHARGES', 'NON_OPERATING'] as const;

const departmentShape = {
  code: codeSchema.meta({ example: 'SPA' }),
  name: i18nTextSchema,
  category: z.enum(DEPARTMENT_CATEGORIES).meta({ description: 'Kelompok USALI' }),
  sortOrder: z.number().int().min(0).max(999).default(0),
};

export const departmentResource: AnyResource = {
  entity: 'department',
  feature: 'department',
  path: '/departments',
  tag: 'Master Data',
  label: 'departemen',
  delegate: (db: AnyDb) => db.department,
  createSchema: z.object(departmentShape).meta({ id: 'CreateDepartmentRequest' }),
  updateSchema: updateOf({ ...departmentShape, sortOrder: z.number().int().min(0).max(999) }, 'UpdateDepartmentRequest'),
  querySchema: z.object({ category: z.enum(DEPARTMENT_CATEGORIES).optional() }),
  viewSchema: z.object({ ...auditFieldsSchema, ...departmentShape }).meta({ id: 'Department' }),
  orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  where: (q: { category?: string }) => (q.category ? { category: q.category } : {}),
  validate: async ({ db, property }, data, current) => {
    await assertNotInUse(data, current, [
      {
        label: 'cost_center',
        count: () => db.costCenter.count({ where: { propertyId: property.propertyId, departmentId: current!.id, isActive: true } }),
      },
    ]);
  },
};

// ---------- Cost center ----------
const costCenterShape = {
  departmentId: z.uuid(),
  code: codeSchema.meta({ example: 'FNB-RESTO' }),
  name: nameSchema.meta({ example: 'Restoran Utama' }),
};

export const costCenterResource: AnyResource = {
  entity: 'cost_center',
  feature: 'cost_center',
  path: '/cost-centers',
  tag: 'Master Data',
  label: 'cost center',
  delegate: (db: AnyDb) => db.costCenter,
  createSchema: z.object(costCenterShape).meta({ id: 'CreateCostCenterRequest' }),
  updateSchema: updateOf(costCenterShape, 'UpdateCostCenterRequest'),
  querySchema: z.object({ departmentId: z.uuid().optional() }),
  viewSchema: z.object({ ...auditFieldsSchema, ...costCenterShape }).meta({ id: 'CostCenter' }),
  orderBy: { code: 'asc' },
  where: (q: { departmentId?: string }) => (q.departmentId ? { departmentId: q.departmentId } : {}),
  validate: async ({ db, property }, data, current) => {
    await assertReference(db.department, data.departmentId, property.propertyId, 'departmentId', current?.departmentId);
  },
};

export const MASTER_RESOURCES: AnyResource[] = [
  buildingResource,
  floorResource,
  roomTypeResource,
  roomResource,
  departmentResource,
  costCenterResource,
];
