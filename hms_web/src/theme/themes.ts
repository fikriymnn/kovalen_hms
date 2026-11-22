/**
 * Template tema yang disediakan Kovalen (setting appearance.theme di hotel).
 * Hanya aksen dan sidebar yang berubah; status kamar/peringatan/bahaya tetap.
 * Menambah tema = satu entri di sini + id di THEME_IDS backend (core/settings/catalog.ts).
 */
export const THEME_IDS = ['maroon', 'navy', 'hutan', 'laut', 'emas', 'terakota', 'terang'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface Theme {
  id: ThemeId;
  name: { id: string; en: string };
  desc: { id: string; en: string };
  accent: string;
  side: string;
  sideRaised: string;
  sideHover: string;
  sideLine: string;
  sideFg: string;
  sideMuted: string;
  sideStrong: string;
  sideAccent: string;
}

export const THEMES: Record<ThemeId, Theme> = {
  maroon: { id: 'maroon', name: { id: 'Kovalen Maroon', en: 'Kovalen Maroon' }, desc: { id: 'Default · maroon & hitam', en: 'Default · maroon & black' }, accent: '#7A1F2B', side: '#141312', sideRaised: '#2A2624', sideHover: '#221F1D', sideLine: '#2E2A27', sideFg: '#CFCAC3', sideMuted: '#A39D96', sideStrong: '#F2EFEA', sideAccent: '#D08893' },
  navy: { id: 'navy', name: { id: 'Navy', en: 'Navy' }, desc: { id: 'Biru tua, formal', en: 'Deep blue, formal' }, accent: '#1F4180', side: '#0E1522', sideRaised: '#1C2740', sideHover: '#172034', sideLine: '#25314A', sideFg: '#C5CEDD', sideMuted: '#93A0B6', sideStrong: '#EEF2F8', sideAccent: '#8FB0E8' },
  hutan: { id: 'hutan', name: { id: 'Hutan', en: 'Forest' }, desc: { id: 'Hijau tua, resort & alam', en: 'Deep green, resorts & nature' }, accent: '#1D6249', side: '#0D1814', sideRaised: '#1A2C25', sideHover: '#15241E', sideLine: '#21362D', sideFg: '#C3D3CB', sideMuted: '#8FA79B', sideStrong: '#EDF4F0', sideAccent: '#7CC7A4' },
  laut: { id: 'laut', name: { id: 'Laut', en: 'Ocean' }, desc: { id: 'Teal, hotel pantai', en: 'Teal, beach hotels' }, accent: '#0C6470', side: '#0B171A', sideRaised: '#182B2F', sideHover: '#132326', sideLine: '#1F3539', sideFg: '#C1D3D5', sideMuted: '#8BA6AA', sideStrong: '#ECF4F5', sideAccent: '#6CC3CC' },
  emas: { id: 'emas', name: { id: 'Grafit Emas', en: 'Graphite Gold' }, desc: { id: 'Hitam & emas, kesan mewah', en: 'Black & gold, luxury feel' }, accent: '#7D5F14', side: '#171614', sideRaised: '#2B2925', sideHover: '#22201D', sideLine: '#34312C', sideFg: '#D3CEC6', sideMuted: '#A49E94', sideStrong: '#F4F1EB', sideAccent: '#D6B467' },
  terakota: { id: 'terakota', name: { id: 'Terakota', en: 'Terracotta' }, desc: { id: 'Bata hangat, heritage', en: 'Warm brick, heritage' }, accent: '#93391C', side: '#1A1210', sideRaised: '#2E211C', sideHover: '#251A16', sideLine: '#382821', sideFg: '#D8CBC4', sideMuted: '#AC9B92', sideStrong: '#F6EFEB', sideAccent: '#E59C7C' },
  terang: { id: 'terang', name: { id: 'Terang', en: 'Light' }, desc: { id: 'Sidebar putih, aksen maroon', en: 'White sidebar, maroon accent' }, accent: '#7A1F2B', side: '#FFFFFF', sideRaised: '#F3E8EA', sideHover: '#F1EFEC', sideLine: '#E3E0DB', sideFg: '#3D3A37', sideMuted: '#6B6762', sideStrong: '#1C1B1A', sideAccent: '#7A1F2B' },
};

export const isThemeId = (v: unknown): v is ThemeId => typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);

export function themeVars(t: Theme): Record<string, string> {
  return {
    '--accent': t.accent,
    '--side': t.side,
    '--side-raised': t.sideRaised,
    '--side-hover': t.sideHover,
    '--side-line': t.sideLine,
    '--side-fg': t.sideFg,
    '--side-muted': t.sideMuted,
    '--side-strong': t.sideStrong,
    '--side-accent': t.sideAccent,
  };
}

/** Pasang tema ke seluruh halaman (tanpa reload). */
export function applyTheme(id: ThemeId | undefined): void {
  const t = THEMES[id ?? 'maroon'] ?? THEMES.maroon;
  const root = document.documentElement;
  root.classList.add('theme-fade');
  for (const [k, v] of Object.entries(themeVars(t))) root.style.setProperty(k, v);
}

/** Rasio kontras WCAG antara dua warna hex. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
