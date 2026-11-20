/**
 * Pemberi nomor dokumen. Panggil `nextDocumentNumber(tx, ...)` di dalam transaksi
 * yang sama dengan pembuatan dokumen: bila transaksi batal, counter ikut batal,
 * sehingga nomor tidak ada yang terlewat. Baris counter terkunci sampai transaksi selesai,
 * jadi dua kasir bersamaan tidak akan mendapat nomor yang sama.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { getBusinessDate } from '../business-date/business-date.service.js';
import { AppError } from '../errors/app-error.js';
import { findDef, getSetting } from '../settings/settings.service.js';
import { numberingKey, type DocType } from './doc-types.js';
import { periodKey, renderNumber, type NumberFormat } from './format.js';

type Tx = Prisma.TransactionClient;

export async function numberFormatOf(db: Pick<Tx, 'settingValue'>, propertyId: string, docType: DocType): Promise<NumberFormat> {
  return getSetting(db, propertyId, findDef(numberingKey(docType))) as Promise<NumberFormat>;
}

export async function nextDocumentNumber(tx: Tx, propertyId: string, docType: DocType): Promise<{ number: string; seq: number }> {
  // berurutan: satu koneksi transaksi tidak boleh menjalankan query paralel
  const format = await numberFormatOf(tx, propertyId, docType);
  const bd = await getBusinessDate(tx, propertyId);
  const property = await tx.property.findUnique({ where: { id: propertyId }, select: { code: true } });
  if (!property) throw new AppError(404, 'NOT_FOUND');
  const period = periodKey(format.reset, bd.businessDate);

  const rows = await tx.$queryRaw<{ seq: number }[]>`
    INSERT INTO document_sequences (property_id, doc_type, period, next_number, updated_at)
    VALUES (${propertyId}::uuid, ${docType}, ${period}, 2, now())
    ON CONFLICT (property_id, doc_type, period)
    DO UPDATE SET next_number = document_sequences.next_number + 1, updated_at = now()
    RETURNING next_number - 1 AS seq`;
  const seq = Number(rows[0]!.seq);
  return { number: renderNumber(format, { propertyCode: property.code, businessDate: bd.businessDate, seq }), seq };
}

/** Nomor urut berikutnya untuk periode berjalan, tanpa memakainya. */
export async function peekNextSeq(db: Pick<Tx, 'documentSequence'>, propertyId: string, docType: DocType, period: string): Promise<number> {
  const row = await db.documentSequence.findUnique({ where: { propertyId_docType_period: { propertyId, docType, period } } });
  return row?.nextNumber ?? 1;
}
