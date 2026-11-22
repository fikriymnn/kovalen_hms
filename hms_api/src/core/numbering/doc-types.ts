import type { NumberFormat } from './format.js';

/** Jenis dokumen bernomor dan format default-nya. Tiap hotel bisa mengubah lewat /numbering. */
export const DOC_TYPES = {
  RESERVATION: { label: { id: 'Reservasi', en: 'Reservation' }, default: { pattern: 'RSV/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  FOLIO: { label: { id: 'Folio', en: 'Folio' }, default: { pattern: 'FO/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  INVOICE: { label: { id: 'Invoice', en: 'Invoice' }, default: { pattern: 'INV/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  AR_INVOICE: { label: { id: 'Invoice City Ledger', en: 'City Ledger Invoice' }, default: { pattern: 'AR/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  GROUP: { label: { id: 'Grup', en: 'Group' }, default: { pattern: 'GRP/{PROP}/{YY}/{SEQ:4}', reset: 'YEARLY' } },
  RECEIPT: { label: { id: 'Kuitansi', en: 'Receipt' }, default: { pattern: 'RCP/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  DEPOSIT: { label: { id: 'Deposit', en: 'Deposit' }, default: { pattern: 'DEP/{PROP}/{YY}{MM}/{SEQ:4}', reset: 'MONTHLY' } },
  REFUND: { label: { id: 'Refund', en: 'Refund' }, default: { pattern: 'RFD/{PROP}/{YY}{MM}/{SEQ:4}', reset: 'MONTHLY' } },
  CREDIT_NOTE: { label: { id: 'Nota Kredit', en: 'Credit Note' }, default: { pattern: 'CN/{PROP}/{YY}{MM}/{SEQ:4}', reset: 'MONTHLY' } },
  POS_BILL: { label: { id: 'Bill POS', en: 'POS Bill' }, default: { pattern: 'POS/{PROP}/{YY}{MM}{DD}/{SEQ:4}', reset: 'DAILY' } },
  JOURNAL: { label: { id: 'Jurnal', en: 'Journal' }, default: { pattern: 'JV/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' } },
  PURCHASE_ORDER: { label: { id: 'Purchase Order', en: 'Purchase Order' }, default: { pattern: 'PO/{PROP}/{YY}{MM}/{SEQ:4}', reset: 'MONTHLY' } },
  GOODS_RECEIPT: { label: { id: 'Penerimaan Barang', en: 'Goods Receipt' }, default: { pattern: 'GRN/{PROP}/{YY}{MM}/{SEQ:4}', reset: 'MONTHLY' } },
} as const satisfies Record<string, { label: { id: string; en: string }; default: NumberFormat }>;

export type DocType = keyof typeof DOC_TYPES;
export const DOC_TYPE_KEYS = Object.keys(DOC_TYPES) as [DocType, ...DocType[]];
export const numberingKey = (docType: DocType) => `numbering.${docType}`;
