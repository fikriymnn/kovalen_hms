import { describe, expect, it } from 'vitest';
import { checkFormat, numberFormatSchema, periodKey, renderNumber } from '../src/core/numbering/format.js';
import { DOC_TYPES } from '../src/core/numbering/doc-types.js';

const ctx = { propertyCode: 'HDK01', businessDate: '2026-11-05', seq: 42 };

describe('format penomoran', () => {
  it('render token', () => {
    expect(renderNumber({ pattern: 'INV/{PROP}/{YY}{MM}/{SEQ:5}', reset: 'MONTHLY' }, ctx)).toBe('INV/HDK01/2611/00042');
    expect(renderNumber({ pattern: '{YYYY}.{MM}.{DD}-{SEQ}', reset: 'DAILY' }, ctx)).toBe('2026.11.05-42');
    expect(renderNumber({ pattern: 'FOLIO {SEQ:3}', reset: 'NEVER' }, { ...ctx, seq: 1234 })).toBe('FOLIO 1234');
  });

  it('kunci periode mengikuti aturan reset', () => {
    expect(periodKey('NEVER', '2026-11-05')).toBe('ALL');
    expect(periodKey('YEARLY', '2026-11-05')).toBe('2026');
    expect(periodKey('MONTHLY', '2026-11-05')).toBe('202611');
    expect(periodKey('DAILY', '2026-11-05')).toBe('20261105');
  });

  it('menolak format yang bisa menghasilkan nomor kembar atau tidak valid', () => {
    expect(checkFormat({ pattern: 'INV-{PROP}', reset: 'NEVER' })).toMatch(/\{SEQ\}/);
    expect(checkFormat({ pattern: '{SEQ}-{SEQ}', reset: 'NEVER' })).toMatch(/tepat satu/);
    expect(checkFormat({ pattern: 'INV/{SEQ:5}', reset: 'MONTHLY' })).toMatch(/bulanan/);
    expect(checkFormat({ pattern: 'INV/{MM}/{SEQ:5}', reset: 'MONTHLY' })).toMatch(/bulanan/);
    expect(checkFormat({ pattern: 'INV/{YY}{MM}/{SEQ}', reset: 'DAILY' })).toMatch(/harian/);
    expect(checkFormat({ pattern: 'INV/{YY}/{SEQ}', reset: 'YEARLY' })).toBeNull();
    expect(checkFormat({ pattern: 'INV/{FOO}/{SEQ}', reset: 'NEVER' })).toMatch(/tidak dikenal/);
    expect(checkFormat({ pattern: 'INV#{SEQ}', reset: 'NEVER' })).toMatch(/Karakter/);
    expect(checkFormat({ pattern: 'INV/{SEQ:11}', reset: 'NEVER' })).toMatch(/1–10/);
    expect(checkFormat({ pattern: 'INV/{YY:2}/{SEQ}', reset: 'NEVER' })).toMatch(/tidak menerima/);
  });

  it('semua format default valid', () => {
    for (const d of Object.values(DOC_TYPES)) expect(numberFormatSchema.safeParse(d.default).success).toBe(true);
  });
});
