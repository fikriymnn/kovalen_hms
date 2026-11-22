/** Query dan parser untuk grup (block kamar, rooming list). */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type Group = Schemas['Group'];
export type GroupSummary = Schemas['GroupSummary'];
export type GroupStatus = Group['status'];
export type RoomingRow = Schemas['RoomingListRow'];

export const GROUP_STATUSES: GroupStatus[] = ['TENTATIVE', 'DEFINITE', 'CANCELLED'];

/** Warna status grup: tetap, tidak ikut tema hotel. */
export const GROUP_CHIP: Record<GroupStatus, string> = {
  TENTATIVE: 'border border-dashed border-hk-vd-line bg-hk-vd text-hk-vd-fg',
  DEFINITE: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg',
  CANCELLED: 'border border-line bg-surface text-muted line-through',
};

export const useGroups = (propertyId: string, f: { status?: GroupStatus; q?: string; from?: string }, enabled = true) =>
  useQuery({
    queryKey: ['groups', propertyId, f],
    enabled,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/groups', {
          params: { header: ph(propertyId), query: { limit: 100, offset: 0, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) } },
        }),
      ),
    placeholderData: keepPreviousData,
  });

export const useGroup = (propertyId: string, id: string) =>
  useQuery({
    queryKey: ['group', id],
    enabled: Boolean(id),
    queryFn: async () => unwrap(await api.GET('/api/v1/groups/{id}', { params: { header: ph(propertyId), path: { id } } })),
  });

// ---------- Rooming list: tempel dari Excel / CSV ----------
const HEADERS: Record<string, keyof RoomingRow> = {
  nama: 'guestName',
  name: 'guestName',
  guest: 'guestName',
  tamu: 'guestName',
  telepon: 'phone',
  phone: 'phone',
  hp: 'phone',
  email: 'email',
  tipe: 'roomTypeCode',
  type: 'roomTypeCode',
  'tipe kamar': 'roomTypeCode',
  'room type': 'roomTypeCode',
  datang: 'arrivalDate',
  arrival: 'arrivalDate',
  'check-in': 'arrivalDate',
  pulang: 'departureDate',
  departure: 'departureDate',
  'check-out': 'departureDate',
  dewasa: 'adults',
  adults: 'adults',
  anak: 'children',
  children: 'children',
  catatan: 'notes',
  notes: 'notes',
};
/** Urutan kolom bila tidak ada baris judul */
const DEFAULT_ORDER: (keyof RoomingRow)[] = ['guestName', 'roomTypeCode', 'phone', 'email', 'arrivalDate', 'departureDate', 'adults', 'children', 'notes'];

export interface ParsedRow {
  line: number;
  row: Partial<RoomingRow>;
  errors: string[];
}

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** "15/12/2026" atau "2026-12-15" → "2026-12-15"; kosong → undefined; tidak dikenali → null */
function parseDate(v: string): string | undefined | null {
  if (!v) return undefined;
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
  // tanggal harus nyata (31-31-2026 atau 30/02 ditolak)
  if (!ymd) return null;
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd ? ymd : null;
}

/**
 * Teks tempelan dari Excel (tab) atau CSV (koma / titik koma) → baris rooming list.
 * Baris pertama dipakai sebagai judul kolom bila berisi nama kolom yang dikenal (Nama, Tipe, Telepon, ...).
 */
export function parseRoomingList(text: string): ParsedRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const first = lines[0]!;
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const head = splitLine(first, sep).map((h) => HEADERS[h.toLowerCase()]);
  const hasHeader = head.some(Boolean) && head.includes('guestName');
  const order = hasHeader ? head : DEFAULT_ORDER;
  return lines.slice(hasHeader ? 1 : 0).map((l, i) => {
    const cells = splitLine(l, sep);
    const row: Partial<RoomingRow> = {};
    const errors: string[] = [];
    order.forEach((key, c) => {
      const v = cells[c]?.trim() ?? '';
      if (!key || !v) return;
      if (key === 'adults' || key === 'children') {
        const n = Number(v);
        if (Number.isInteger(n) && n >= 0) row[key] = n;
        else errors.push(key);
      } else if (key === 'arrivalDate' || key === 'departureDate') {
        const d = parseDate(v);
        if (d === null) errors.push(key);
        else if (d) row[key] = d;
      } else if (key === 'roomTypeCode') row[key] = v.toUpperCase();
      else row[key] = v;
    });
    if (!row.guestName) errors.push('guestName');
    if (!row.roomTypeCode) errors.push('roomTypeCode');
    return { line: i + 1, row, errors };
  });
}
