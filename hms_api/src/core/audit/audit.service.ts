import type { Prisma } from '../../generated/prisma/client.js';
import { newId } from '../db/id.js';

type AuditDb = { auditLog: { create: (args: { data: Prisma.AuditLogUncheckedCreateInput }) => Promise<unknown> } };

export interface AuditEntry {
  category: 'AUTH' | 'DATA' | 'APPROVAL' | 'SYSTEM';
  action: string;
  propertyId?: string | null;
  userId?: string | null;
  deviceId?: string | null;
  entity?: string;
  entityId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string;
  ip?: string;
}

/** Catat audit log. Panggil dengan `tx` di dalam transaksi agar audit ikut batal bila transaksi gagal. */
export async function recordAudit(db: AuditDb, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({ data: { id: newId(), ...entry } });
}
