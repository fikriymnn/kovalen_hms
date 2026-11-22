import { describe, expect, it } from 'vitest';
import { THEME_IDS, THEMES, contrast } from './themes';

describe('tema', () => {
  it('setiap tema terbaca: teks putih di aksen dan teks sidebar memenuhi WCAG AA (4.5:1)', () => {
    for (const id of THEME_IDS) {
      const t = THEMES[id];
      expect(contrast('#FFFFFF', t.accent), `${id}: putih di aksen`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.sideFg, t.side), `${id}: menu sidebar`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.sideMuted, t.side), `${id}: teks sekunder sidebar`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.sideStrong, t.sideRaised), `${id}: menu aktif`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('daftar tema sama dengan backend', () => {
    expect([...THEME_IDS]).toEqual(['maroon', 'navy', 'hutan', 'laut', 'emas', 'terakota', 'terang']);
  });
});
