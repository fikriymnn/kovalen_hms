/**
 * Routing instruction per kamar menginap: tagihan tertentu otomatis diposting ke folio lain
 * (master folio grup, folio perusahaan, atau folio kamar lain). Dipakai oleh posting tagihan manual,
 * room charge, dan night audit.
 */
import { z } from 'zod';
import { recordAudit } from '../../core/audit/audit.service.js';
import type { ActorInfo } from '../../core/crud/crud.js';
import { newId } from '../../core/db/id.js';
import type { Db } from '../../core/db/prisma.js';
import { AppError } from '../../core/errors/app-error.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { versionSchema } from '../master-data/common.schema.js';

type Tx = Prisma.TransactionClient;

export const ROUTE_SCOPES = ['ROOM', 'ALL', 'CODES'] as const;

export const routeInputSchema = z
  .object({
    targetFolioId: z.uuid(),
    scope: z.enum(ROUTE_SCOPES).meta({ description: 'ROOM = tagihan kamar (grup ROOM); ALL = semua tagihan; CODES = kode tertentu' }),
    transactionCodeIds: z.array(z.uuid()).max(50).default([]),
  })
  .refine((v) => (v.scope === 'CODES') === v.transactionCodeIds.length > 0, { message: 'transactionCodeIds wajib diisi hanya untuk scope CODES', path: ['transactionCodeIds'] })
  .meta({ id: 'FolioRouteInput' });

export const putRoutesSchema = z
  .object({ version: versionSchema.meta({ description: '`version` reservasi' }), routes: z.array(routeInputSchema).max(10).meta({ description: 'Ganti semua routing kamar ini; urutan = prioritas' }) })
  .meta({ id: 'PutFolioRoutesRequest' });

export const routeViewSchema = z
  .object({
    id: z.uuid(),
    scope: z.enum(ROUTE_SCOPES),
    transactionCodes: z.array(z.object({ id: z.uuid(), code: z.string() })),
    target: z.object({ id: z.uuid(), number: z.string(), name: z.string(), type: z.enum(['GUEST', 'MASTER', 'NON_GUEST']), status: z.enum(['OPEN', 'CLOSED']), room: z.string().nullable() }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'FolioRoute' });

/** Buat route (dipakai saat check-in dan dari layar routing). Panggil di dalam transaksi. */
export async function addRoute(tx: Tx, actor: ActorInfo, reservationRoomId: string, targetFolioId: string, scope: (typeof ROUTE_SCOPES)[number], codes: string[] = []) {
  await tx.folioRoute.create({
    data: { id: newId(), propertyId: actor.property.propertyId, reservationRoomId, targetFolioId, scope, transactionCodeIds: codes, createdBy: actor.userId },
  });
}

/** Master folio grup; dibuat bila belum ada. */
export async function ensureMasterFolio(tx: Tx, actor: ActorInfo, group: { id: string; name: string; companyId: string | null }): Promise<string> {
  const existing = await tx.folio.findFirst({ where: { groupId: group.id, type: 'MASTER' }, select: { id: true, status: true } });
  if (existing?.status === 'OPEN') return existing.id;
  if (existing) throw new AppError(409, 'FOLIO_CLOSED');
  const id = newId();
  const { number } = await nextDocumentNumber(tx, actor.property.propertyId, 'FOLIO');
  await tx.folio.create({ data: { id, propertyId: actor.property.propertyId, number, type: 'MASTER', groupId: group.id, companyId: group.companyId, name: `${group.name} (Master)`.slice(0, 120), createdBy: actor.userId } });
  return id;
}

export class RoutingService {
  constructor(private readonly db: Db) {}

  private async line(propertyId: string, lineId: string) {
    const line = await this.db.reservationRoom.findFirst({ where: { id: lineId, propertyId }, select: { id: true, reservationId: true, status: true, lineNo: true } });
    if (!line) throw new AppError(404, 'NOT_FOUND');
    return line;
  }

  async list(propertyId: string, lineId: string) {
    await this.line(propertyId, lineId);
    const routes = await this.db.folioRoute.findMany({ where: { reservationRoomId: lineId, isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const folios = new Map(
      (
        await this.db.folio.findMany({
          where: { id: { in: routes.map((r) => r.targetFolioId) } },
          select: { id: true, number: true, name: true, type: true, status: true, reservationRoom: { select: { room: { select: { number: true } } } } },
        })
      ).map((f) => [f.id, f]),
    );
    const codes = new Map(
      (await this.db.transactionCode.findMany({ where: { id: { in: routes.flatMap((r) => r.transactionCodeIds) } }, select: { id: true, code: true } })).map((c) => [c.id, c]),
    );
    return routes.map((r) => {
      const f = folios.get(r.targetFolioId)!;
      return {
        id: r.id,
        scope: r.scope,
        transactionCodes: r.transactionCodeIds.flatMap((c) => (codes.has(c) ? [codes.get(c)!] : [])),
        target: { id: f.id, number: f.number, name: f.name, type: f.type, status: f.status, room: f.reservationRoom?.room?.number ?? null },
        createdAt: r.createdAt,
      };
    });
  }

  async put(actor: ActorInfo, lineId: string, body: z.infer<typeof putRoutesSchema>) {
    const { propertyId } = actor.property;
    const line = await this.line(propertyId, lineId);
    if (!['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN'].includes(line.status)) {
      throw new AppError(409, 'RESERVATION_STATUS_INVALID', undefined, { status: line.status }, { status: line.status });
    }
    for (const r of body.routes) {
      const f = await this.db.folio.findFirst({ where: { id: r.targetFolioId, propertyId }, select: { status: true, number: true } });
      if (!f) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'targetFolioId' });
      if (f.status !== 'OPEN') throw new AppError(409, 'FOLIO_CLOSED', undefined, undefined, { folio: f.number });
      if (r.transactionCodeIds.length) {
        const n = await this.db.transactionCode.count({ where: { id: { in: r.transactionCodeIds }, propertyId } });
        if (n !== new Set(r.transactionCodeIds).size) throw new AppError(400, 'INVALID_REFERENCE', undefined, { field: 'transactionCodeIds' });
      }
    }
    await this.db.$transaction(async (tx) => {
      const bumped = await tx.reservation.updateMany({ where: { id: line.reservationId, propertyId, version: body.version }, data: { version: { increment: 1 }, updatedBy: actor.userId } });
      if (bumped.count === 0) throw new AppError(409, 'VERSION_CONFLICT');
      const old = await tx.folioRoute.findMany({ where: { reservationRoomId: lineId, isActive: true }, select: { scope: true, targetFolioId: true, transactionCodeIds: true } });
      await tx.folioRoute.updateMany({ where: { reservationRoomId: lineId, isActive: true }, data: { isActive: false } });
      for (const r of body.routes) await addRoute(tx, actor, lineId, r.targetFolioId, r.scope, r.transactionCodeIds);
      await recordAudit(tx, {
        category: 'DATA',
        action: 'reservation.routing',
        propertyId,
        userId: actor.userId,
        deviceId: actor.deviceId,
        entity: 'reservation',
        entityId: line.reservationId,
        before: { line: line.lineNo, routes: old } as Prisma.InputJsonValue,
        after: { line: line.lineNo, routes: body.routes } as Prisma.InputJsonValue,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return this.list(propertyId, lineId);
  }
}
