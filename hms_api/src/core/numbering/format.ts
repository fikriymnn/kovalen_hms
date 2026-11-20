/**
 * Format penomoran dokumen yang bisa diatur per hotel.
 *
 * Token:
 *   {PROP}   kode hotel, misal HDK01
 *   {YYYY}   tahun 4 digit      {YY} tahun 2 digit
 *   {MM}     bulan 2 digit      {DD} tanggal 2 digit
 *   {SEQ}    nomor urut         {SEQ:5} nomor urut 5 digit dengan nol di depan
 * Teks lain (huruf, angka, / - _ . spasi) ditulis apa adanya.
 *
 * Tanggal diambil dari business date hotel, bukan jam komputer.
 */
import { z } from 'zod';

export const RESET_POLICIES = ['NEVER', 'YEARLY', 'MONTHLY', 'DAILY'] as const;
export type ResetPolicy = (typeof RESET_POLICIES)[number];

export interface NumberFormat {
  pattern: string;
  reset: ResetPolicy;
}

type Token = { kind: 'text'; value: string } | { kind: 'PROP' | 'YYYY' | 'YY' | 'MM' | 'DD' } | { kind: 'SEQ'; pad: number };

const TOKEN_RE = /\{([A-Z]+)(?::(\d+))?\}/g;
const LITERAL_RE = /^[A-Za-z0-9/_. -]*$/;

export class FormatError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export function parsePattern(pattern: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of pattern.matchAll(TOKEN_RE)) {
    pushText(tokens, pattern.slice(last, m.index));
    const [, name, arg] = m;
    if (name === 'SEQ') {
      const pad = arg === undefined ? 1 : Number(arg);
      if (pad < 1 || pad > 10) throw new FormatError('Panjang {SEQ:n} harus 1–10');
      tokens.push({ kind: 'SEQ', pad });
    } else if (name === 'PROP' || name === 'YYYY' || name === 'YY' || name === 'MM' || name === 'DD') {
      if (arg !== undefined) throw new FormatError(`Token {${name}} tidak menerima angka`);
      tokens.push({ kind: name });
    } else {
      throw new FormatError(`Token {${name}} tidak dikenal`);
    }
    last = m.index + m[0].length;
  }
  pushText(tokens, pattern.slice(last));
  return tokens;
}

function pushText(tokens: Token[], text: string) {
  if (!text) return;
  if (!LITERAL_RE.test(text)) throw new FormatError(`Karakter tidak diizinkan di "${text}". Pakai huruf, angka, / - _ . atau spasi`);
  tokens.push({ kind: 'text', value: text });
}

/** Validasi format. Mengembalikan pesan error atau null bila valid. */
export function checkFormat(f: NumberFormat): string | null {
  let tokens: Token[];
  try {
    tokens = parsePattern(f.pattern);
  } catch (e) {
    return (e as FormatError).reason;
  }
  const kinds = new Set(tokens.map((t) => t.kind));
  const seqCount = tokens.filter((t) => t.kind === 'SEQ').length;
  if (seqCount !== 1) return 'Format wajib berisi tepat satu {SEQ}';
  const hasYear = kinds.has('YYYY') || kinds.has('YY');
  // Nomor urut yang di-reset harus disertai tanggal periodenya, kalau tidak nomor akan kembar.
  if (f.reset === 'YEARLY' && !hasYear) return 'Reset tahunan wajib memakai {YYYY} atau {YY}';
  if (f.reset === 'MONTHLY' && !(hasYear && kinds.has('MM'))) return 'Reset bulanan wajib memakai tahun dan {MM}';
  if (f.reset === 'DAILY' && !(hasYear && kinds.has('MM') && kinds.has('DD'))) return 'Reset harian wajib memakai tahun, {MM} dan {DD}';
  return null;
}

export const numberFormatSchema = z
  .object({
    pattern: z.string().trim().min(1).max(60).meta({ example: 'INV/{PROP}/{YY}{MM}/{SEQ:5}' }),
    reset: z.enum(RESET_POLICIES).meta({ description: 'Kapan nomor urut kembali ke 1' }),
  })
  .superRefine((v, ctx) => {
    const problem = checkFormat(v);
    if (problem) ctx.addIssue({ code: 'custom', path: ['pattern'], message: problem });
  })
  .meta({ id: 'NumberFormat' });

/** Kunci periode counter untuk tanggal tertentu. */
export function periodKey(reset: ResetPolicy, businessDate: string): string {
  const [y, m, d] = businessDate.split('-') as [string, string, string];
  switch (reset) {
    case 'NEVER':
      return 'ALL';
    case 'YEARLY':
      return y;
    case 'MONTHLY':
      return y + m;
    case 'DAILY':
      return y + m + d;
  }
}

export function renderNumber(f: NumberFormat, ctx: { propertyCode: string; businessDate: string; seq: number }): string {
  const [y, m, d] = ctx.businessDate.split('-') as [string, string, string];
  return parsePattern(f.pattern)
    .map((t) => {
      switch (t.kind) {
        case 'text':
          return t.value;
        case 'PROP':
          return ctx.propertyCode;
        case 'YYYY':
          return y;
        case 'YY':
          return y.slice(2);
        case 'MM':
          return m;
        case 'DD':
          return d;
        case 'SEQ':
          return String(ctx.seq).padStart(t.pad, '0');
      }
    })
    .join('');
}
