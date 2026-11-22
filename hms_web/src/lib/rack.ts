import type { Room } from './queries';

export type HkStatus = Room['hkStatus'];
export type RackGroup = 'READY' | 'DIRTY' | 'OCC' | 'OOO';

export const HK_CODE: Record<HkStatus, string> = {
  VACANT_CLEAN: 'VC',
  VACANT_DIRTY: 'VD',
  OCCUPIED_CLEAN: 'OC',
  OCCUPIED_DIRTY: 'OD',
  INSPECTED: 'INS',
  OUT_OF_ORDER: 'OOO',
  OUT_OF_SERVICE: 'OOS',
};

export const HK_GROUP: Record<HkStatus, RackGroup> = {
  VACANT_CLEAN: 'READY',
  INSPECTED: 'READY',
  VACANT_DIRTY: 'DIRTY',
  OCCUPIED_CLEAN: 'OCC',
  OCCUPIED_DIRTY: 'OCC',
  OUT_OF_ORDER: 'OOO',
  OUT_OF_SERVICE: 'OOO',
};

/** Kelas warna tile per kelompok (warna status tidak ikut tema). */
export const GROUP_TILE: Record<RackGroup, string> = {
  READY: 'bg-hk-vc border-hk-vc-line text-hk-vc-fg',
  DIRTY: 'bg-hk-vd border-hk-vd-line text-hk-vd-fg',
  OCC: 'bg-hk-occ border-hk-occ-line text-hk-occ-fg',
  OOO: 'bg-hk-ooo border-hk-ooo-line text-hk-ooo-fg',
};

export const GROUP_BAR: Record<RackGroup, string> = { OCC: '#3E6AA8', READY: '#3F8F5E', DIRTY: '#D19A35', OOO: '#8C867F' };

export interface RackStats {
  total: number;
  counts: Record<RackGroup, number>;
  occupancyPct: number;
}

export function rackStats(rooms: Pick<Room, 'hkStatus'>[]): RackStats {
  const counts: Record<RackGroup, number> = { READY: 0, DIRTY: 0, OCC: 0, OOO: 0 };
  for (const r of rooms) counts[HK_GROUP[r.hkStatus]]++;
  // Okupansi dari kamar yang bisa dijual (OOO/OOS tidak dihitung), sesuai praktik USALI
  const sellable = rooms.length - counts.OOO;
  return { total: rooms.length, counts, occupancyPct: sellable > 0 ? Math.round((counts.OCC / sellable) * 100) : 0 };
}

export interface FloorGroup {
  key: string;
  code: string | null;
  rooms: Room[];
  occupied: number;
}

/** Kelompokkan kamar per lantai, urut kode lantai lalu nomor kamar (angka natural). */
export function groupByFloor(rooms: Room[]): FloorGroup[] {
  const byKey = new Map<string, FloorGroup>();
  const collator = new Intl.Collator('en', { numeric: true });
  for (const r of rooms) {
    const key = r.floor?.id ?? 'none';
    const g = byKey.get(key) ?? { key, code: r.floor?.code ?? null, rooms: [], occupied: 0 };
    g.rooms.push(r);
    if (HK_GROUP[r.hkStatus] === 'OCC') g.occupied++;
    byKey.set(key, g);
  }
  const groups = [...byKey.values()];
  for (const g of groups) g.rooms.sort((a, b) => collator.compare(a.number, b.number));
  return groups.sort((a, b) => (a.code === null ? 1 : b.code === null ? -1 : collator.compare(a.code, b.code)));
}
