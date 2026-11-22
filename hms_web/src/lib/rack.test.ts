import { describe, expect, it } from 'vitest';
import { groupByFloor, rackStats } from './rack';
import type { Room } from './queries';

const room = (number: string, hkStatus: Room['hkStatus'], floor: string | null): Room =>
  ({ id: number, number, hkStatus, floor: floor ? { id: `f${floor}`, code: floor } : null }) as unknown as Room;

describe('room rack', () => {
  it('okupansi dihitung dari kamar yang bisa dijual', () => {
    const s = rackStats([room('101', 'OCCUPIED_CLEAN', '1'), room('102', 'VACANT_CLEAN', '1'), room('103', 'OUT_OF_ORDER', '1'), room('104', 'INSPECTED', '1')]);
    expect(s.counts).toEqual({ READY: 2, DIRTY: 0, OCC: 1, OOO: 1 });
    expect(s.occupancyPct).toBe(33);
  });

  it('kelompok lantai urut natural; kamar tanpa lantai di akhir', () => {
    const g = groupByFloor([room('1001', 'VACANT_CLEAN', '10'), room('201', 'VACANT_CLEAN', '2'), room('V1', 'VACANT_CLEAN', null), room('210', 'VACANT_CLEAN', '2'), room('209', 'VACANT_CLEAN', '2')]);
    expect(g.map((x) => x.code)).toEqual(['2', '10', null]);
    expect(g[0]!.rooms.map((r) => r.number)).toEqual(['201', '209', '210']);
  });
});
