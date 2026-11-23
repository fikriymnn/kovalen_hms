import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import type { AccessService } from '../../core/auth/access.js';
import { propertyOf, requireAuth, requirePermission, requireProperty } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { actorInfo, idParamSchema } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { queueEvent } from '../../core/events/event-bus.js';
import { errorResponse, propertyHeaderParams, protectedErrors } from '../../core/openapi/common.js';
import { jsonContent } from '../../core/openapi/schemas.js';
import {
  assignmentListSchema,
  assignmentQuerySchema,
  assignmentSchema,
  attendantSchema,
  blockQuerySchema,
  boardSchema,
  checklistsSchema,
  createBlockSchema,
  createDiscrepancySchema,
  discrepancyQuerySchema,
  discrepancySchema,
  finishSchema,
  flagsSchema,
  generateSchema,
  historyQuerySchema,
  inspectSchema,
  putChecklistSchema,
  putCreditsSchema,
  resolveDiscrepancySchema,
  roomBlockSchema,
  roomStateSchema,
  startSchema,
  statusChangeSchema,
  statusLogSchema,
  updateAssignmentSchema,
} from './housekeeping.schema.js';
import { HousekeepingService } from './housekeeping.service.js';

const roomChanged = (res: Response, req: Request, roomId: string) => {
  const propertyId = propertyOf(req).propertyId;
  queueEvent(res, { type: 'room.updated', propertyId, feature: 'room', payload: { id: roomId } });
  queueEvent(res, { type: 'housekeeping.updated', propertyId, feature: 'housekeeping', payload: { roomId } });
};
const hkChanged = (res: Response, req: Request, payload: Record<string, unknown> = {}) =>
  queueEvent(res, { type: 'housekeeping.updated', propertyId: propertyOf(req).propertyId, feature: 'housekeeping', payload });

export function housekeepingRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new HousekeepingService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  const id = (req: Request) => idParamSchema.parse(req.params).id;
  const pid = (req: Request) => propertyOf(req).propertyId;

  router.get('/board', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.board(pid(req)));
  });
  router.post('/rooms/:id/status', requirePermission('housekeeping', 'update'), async (req, res) => {
    const r = await service.changeStatus(actorInfo(req), id(req), statusChangeSchema.parse(req.body));
    roomChanged(res, req, r.id);
    res.json(r);
  });
  router.post('/rooms/:id/flags', requirePermission('housekeeping', 'update'), async (req, res) => {
    const r = await service.setFlags(actorInfo(req), id(req), flagsSchema.parse(req.body));
    roomChanged(res, req, r.id);
    res.json(r);
  });
  router.get('/rooms/:id/history', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.history(pid(req), id(req), historyQuerySchema.parse(req.query).limit));
  });

  router.get('/attendants', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.attendants(pid(req), propertyOf(req).organizationId));
  });
  router.get('/assignments', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.assignments(pid(req), assignmentQuerySchema.parse(req.query)));
  });
  router.post('/assignments/generate', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.generate(actorInfo(req), generateSchema.parse(req.body));
    hkChanged(res, req, { assignments: r.items.length });
    res.status(201).json(r);
  });
  router.put('/assignments/:id', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.updateAssignment(actorInfo(req), id(req), updateAssignmentSchema.parse(req.body));
    hkChanged(res, req, { assignmentId: r.id });
    res.json(r);
  });
  router.post('/assignments/:id/start', requirePermission('housekeeping', 'update'), async (req, res) => {
    const r = await service.start(actorInfo(req), id(req), startSchema.parse(req.body).version);
    hkChanged(res, req, { assignmentId: r.id });
    res.json(r);
  });
  router.post('/assignments/:id/finish', requirePermission('housekeeping', 'update'), async (req, res) => {
    const r = await service.finish(actorInfo(req), id(req), finishSchema.parse(req.body));
    roomChanged(res, req, r.room.id);
    res.json(r);
  });
  router.post('/assignments/:id/inspect', requirePermission('housekeeping', 'approve'), async (req, res) => {
    const r = await service.inspect(actorInfo(req), id(req), inspectSchema.parse(req.body));
    roomChanged(res, req, r.roomId);
    res.json(r.assignment);
  });

  router.get('/checklists', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.checklists(pid(req)));
  });
  router.put('/checklists', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.putChecklist(actorInfo(req), putChecklistSchema.parse(req.body));
    hkChanged(res, req, { checklist: true });
    res.json(r);
  });
  router.put('/credits', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.putCredits(actorInfo(req), putCreditsSchema.parse(req.body));
    hkChanged(res, req, { credits: true });
    queueEvent(res, { type: 'room_type.updated', propertyId: pid(req), feature: 'room_type', payload: {} });
    res.json(r);
  });

  router.get('/discrepancies', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.discrepancies(pid(req), discrepancyQuerySchema.parse(req.query)));
  });
  router.post('/discrepancies', requirePermission('housekeeping', 'update'), async (req, res) => {
    const r = await service.report(actorInfo(req), createDiscrepancySchema.parse(req.body));
    roomChanged(res, req, r.room.id);
    queueEvent(res, { type: 'night_audit.updated', propertyId: pid(req), feature: 'night_audit', payload: {} });
    res.status(201).json(r);
  });
  router.post('/discrepancies/:id/resolve', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.resolve(actorInfo(req), id(req), resolveDiscrepancySchema.parse(req.body).resolution);
    roomChanged(res, req, r.room.id);
    queueEvent(res, { type: 'night_audit.updated', propertyId: pid(req), feature: 'night_audit', payload: {} });
    res.json(r);
  });
  return router;
}

export function roomBlockRoutes(db: Db, tokens: TokenService, access: AccessService): Router {
  const service = new HousekeepingService(db);
  const router = Router();
  router.use(requireAuth(tokens), requireProperty(access));
  router.get('/', requirePermission('housekeeping', 'read'), async (req, res) => {
    res.json(await service.listBlocks(propertyOf(req).propertyId, blockQuerySchema.parse(req.query)));
  });
  router.post('/', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.createBlock(actorInfo(req), createBlockSchema.parse(req.body));
    roomChanged(res, req, r.roomId);
    queueEvent(res, { type: 'room_block.updated', propertyId: propertyOf(req).propertyId, feature: 'housekeeping', payload: { id: r.block.id } });
    res.status(201).json(r.block);
  });
  router.post('/:id/release', requirePermission('housekeeping', 'create'), async (req, res) => {
    const r = await service.releaseBlock(actorInfo(req), idParamSchema.parse(req.params).id);
    roomChanged(res, req, r.roomId);
    queueEvent(res, { type: 'room_block.updated', propertyId: propertyOf(req).propertyId, feature: 'housekeeping', payload: { id: r.block.id } });
    res.json(r.block);
  });
  return router;
}

const tags = ['Housekeeping'];
const header = { header: propertyHeaderParams };
const withId = { header: propertyHeaderParams, path: idParamSchema };
const task = { description: 'Tugas', content: jsonContent(assignmentSchema) };
const state = { description: 'Kamar', content: jsonContent(roomStateSchema) };

export const housekeepingPaths: ZodOpenApiPathsObject = {
  '/api/v1/housekeeping/board': {
    get: {
      tags,
      summary: 'Papan kamar housekeeping',
      description: 'Semua kamar: status HK, status FO (in-house / kedatangan / due-out), flag DND/MUR/turndown, blok OOO/OOS aktif, petugas hari ini. Butuh izin `housekeeping:read`.',
      requestParams: header,
      responses: { '200': { description: 'Papan', content: jsonContent(boardSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/rooms/{id}/status': {
    post: {
      tags,
      summary: 'Ubah status kamar',
      description: 'Kamar in-house hanya OC/OD; kamar kosong hanya VC/VD/INS. INS butuh `housekeeping:approve`. OOO/OOS lewat /room-blocks. Tercatat di riwayat. Butuh izin `housekeeping:update`.',
      requestParams: withId,
      requestBody: { content: jsonContent(statusChangeSchema) },
      responses: { '200': state, ...protectedErrors, '409': errorResponse('HK_STATUS_INVALID, ROOM_BLOCKED_STATUS, VERSION_CONFLICT') },
    },
  },
  '/api/v1/housekeeping/rooms/{id}/flags': {
    post: {
      tags,
      summary: 'Flag DND / make-up room / turndown',
      description: 'DND dan make-up room saling meniadakan. Flag direset night audit dan saat kamar dikosongkan. Tidak menaikkan `version` kamar.',
      requestParams: withId,
      requestBody: { content: jsonContent(flagsSchema) },
      responses: { '200': state, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/rooms/{id}/history': {
    get: {
      tags,
      summary: 'Riwayat status kamar',
      requestParams: { ...withId, query: historyQuerySchema },
      responses: { '200': { description: 'Riwayat (terbaru dulu)', content: jsonContent(z.array(statusLogSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/attendants': {
    get: {
      tags,
      summary: 'Petugas yang bisa diberi tugas',
      description: 'User aktif yang role-nya di hotel ini punya `housekeeping:update`.',
      requestParams: header,
      responses: { '200': { description: 'Petugas', content: jsonContent(z.array(attendantSchema)) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/assignments': {
    get: {
      tags,
      summary: 'Penugasan per business date',
      requestParams: { ...header, query: assignmentQuerySchema },
      responses: { '200': { description: 'Penugasan', content: jsonContent(assignmentListSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/assignments/generate': {
    post: {
      tags,
      summary: 'Buat penugasan otomatis',
      description:
        'Kamar kotor (VD/OD) yang belum punya tugas hari ini dibagi ke petugas terpilih: urut lantai lalu nomor, kredit kira-kira sama. ' +
        'Kredit = kredit tipe kamar, ×1,5 untuk departure. Prioritas: arrival → departure → stayover → kosong; VIP didahulukan. Butuh izin `housekeeping:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(generateSchema) },
      responses: { '201': { description: 'Penugasan hari ini', content: jsonContent(assignmentListSchema) }, ...protectedErrors, '409': errorResponse('HK_NOTHING_TO_ASSIGN') },
    },
  },
  '/api/v1/housekeeping/assignments/{id}': {
    put: {
      tags,
      summary: 'Pindah petugas / ubah prioritas',
      description: 'Pindah petugas hanya untuk tugas PENDING/REJECTED. Butuh izin `housekeeping:create`.',
      requestParams: withId,
      requestBody: { content: jsonContent(updateAssignmentSchema) },
      responses: { '200': task, ...protectedErrors, '409': errorResponse('HK_ASSIGNMENT_STATUS, VERSION_CONFLICT') },
    },
  },
  '/api/v1/housekeeping/assignments/{id}/start': {
    post: { tags, summary: 'Mulai membersihkan', description: 'Petugas sendiri atau supervisor.', requestParams: withId, requestBody: { content: jsonContent(startSchema) }, responses: { '200': task, ...protectedErrors } },
  },
  '/api/v1/housekeeping/assignments/{id}/finish': {
    post: {
      tags,
      summary: 'Selesai membersihkan',
      description: 'Checklist disimpan; kamar kosong → VC, kamar in-house → OC.',
      requestParams: withId,
      requestBody: { content: jsonContent(finishSchema) },
      responses: { '200': task, ...protectedErrors, '409': errorResponse('HK_ASSIGNMENT_STATUS, ROOM_BLOCKED_STATUS, VERSION_CONFLICT') },
    },
  },
  '/api/v1/housekeeping/assignments/{id}/inspect': {
    post: {
      tags,
      summary: 'Inspeksi supervisor',
      description: 'Lulus: kamar kosong → INS. Tolak (catatan wajib): kamar kembali kotor dan tugas bisa dikerjakan ulang. Butuh izin `housekeeping:approve`.',
      requestParams: withId,
      requestBody: { content: jsonContent(inspectSchema) },
      responses: { '200': task, ...protectedErrors, '409': errorResponse('HK_ASSIGNMENT_STATUS, VERSION_CONFLICT') },
    },
  },
  '/api/v1/housekeeping/checklists': {
    get: { tags, summary: 'Checklist umum, per tipe kamar, dan kredit bersih', requestParams: header, responses: { '200': { description: 'Checklist', content: jsonContent(checklistsSchema) }, ...protectedErrors } },
    put: {
      tags,
      summary: 'Ganti checklist (umum atau satu tipe kamar)',
      description: 'Item lama dinonaktifkan; tugas yang sudah selesai menyimpan salinannya sendiri. Butuh izin `housekeeping:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(putChecklistSchema) },
      responses: { '200': { description: 'Checklist', content: jsonContent(checklistsSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/credits': {
    put: {
      tags,
      summary: 'Kredit bersih per tipe kamar',
      requestParams: header,
      requestBody: { content: jsonContent(putCreditsSchema) },
      responses: { '200': { description: 'Checklist + kredit', content: jsonContent(checklistsSchema) }, ...protectedErrors },
    },
  },
  '/api/v1/housekeeping/discrepancies': {
    get: { tags, summary: 'Discrepancy FO vs HK', requestParams: { ...header, query: discrepancyQuerySchema }, responses: { '200': { description: 'Daftar', content: jsonContent(z.array(discrepancySchema)) }, ...protectedErrors } },
    post: {
      tags,
      summary: 'Laporkan discrepancy',
      description: 'Jenis dihitung dari status FO: in-house + kosong = SKIP, in-house + kasur tak dipakai = SLEEP_OUT, kosong + terisi = OCCUPIED_NO_STAY. Muncul di checklist night audit.',
      requestParams: header,
      requestBody: { content: jsonContent(createDiscrepancySchema) },
      responses: { '201': { description: 'Discrepancy', content: jsonContent(discrepancySchema) }, ...protectedErrors, '409': errorResponse('HK_NO_DISCREPANCY') },
    },
  },
  '/api/v1/housekeeping/discrepancies/{id}/resolve': {
    post: {
      tags,
      summary: 'Selesaikan discrepancy',
      requestParams: withId,
      requestBody: { content: jsonContent(resolveDiscrepancySchema) },
      responses: { '200': { description: 'Discrepancy', content: jsonContent(discrepancySchema) }, ...protectedErrors, '409': errorResponse('HK_DISCREPANCY_RESOLVED') },
    },
  },
  '/api/v1/room-blocks': {
    get: { tags, summary: 'Blok kamar OOO / OOS', requestParams: { ...header, query: blockQuerySchema }, responses: { '200': { description: 'Blok', content: jsonContent(z.array(roomBlockSchema)) }, ...protectedErrors } },
    post: {
      tags,
      summary: 'Buat blok OOO / OOS bertanggal',
      description:
        'OOO keluar dari inventori jual per malam; OOS tetap dijual tetapi kamar tidak bisa di-assign / check-in. Ditolak bila kamar in-house, sudah di-assign ke reservasi, ' +
        'atau (OOO) membuat tipe kamar overbooked kecuali punya `housekeeping:approve`. Blok mulai hari ini langsung mengubah status kamar. Butuh izin `housekeeping:create`.',
      requestParams: header,
      requestBody: { content: jsonContent(createBlockSchema) },
      responses: {
        '201': { description: 'Blok', content: jsonContent(roomBlockSchema) },
        ...protectedErrors,
        '409': errorResponse('ROOM_BLOCK_OVERLAP, ROOM_BLOCK_IN_HOUSE, ROOM_BLOCK_ASSIGNED (details.reservations), NO_AVAILABILITY'),
      },
    },
  },
  '/api/v1/room-blocks/{id}/release': {
    post: {
      tags,
      summary: 'Lepas blok lebih awal',
      description: 'Kamar yang sedang OOO/OOS menjadi kosong kotor (VD). Butuh izin `housekeeping:create`.',
      requestParams: withId,
      responses: { '200': { description: 'Blok', content: jsonContent(roomBlockSchema) }, ...protectedErrors, '409': errorResponse('ROOM_BLOCK_RELEASED') },
    },
  },
};
