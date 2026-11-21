import { describe, expect, it } from 'vitest';
import { computeCharge, type TaxSpec } from '../src/core/tax/tax-engine.js';

const SERVICE: TaxSpec = { code: 'SERVICE', sequence: 1, rate: '0.10', base: 'NET', rounding: 'HALF_UP', scale: 0 };
const PBJT: TaxSpec = { code: 'PBJT', sequence: 2, rate: '0.10', base: 'NET_PLUS_PREVIOUS', rounding: 'HALF_UP', scale: 0 };
const PPN: TaxSpec = { code: 'PPN', sequence: 3, rate: '0.11', base: 'NET', rounding: 'HALF_UP', scale: 0 };

const view = (b: ReturnType<typeof computeCharge>) => ({
  base: b.base.toFixed(2),
  taxes: Object.fromEntries(b.taxes.map((t) => [t.code, t.amount.toFixed(2)])),
  total: b.total.toFixed(2),
});

describe('tax engine', () => {
  it('exclusive: service 10% lalu PBJT 10% dari harga + service (total 21%)', () => {
    expect(view(computeCharge({ amount: '1000000', priceIncludesTax: false, taxes: [PBJT, SERVICE] }))).toEqual({
      base: '1000000.00',
      taxes: { SERVICE: '100000.00', PBJT: '110000.00' },
      total: '1210000.00',
    });
  });

  it('inclusive (nett): total tetap persis, selisih pembulatan masuk harga dasar', () => {
    const b = computeCharge({ amount: '1000000', priceIncludesTax: true, taxes: [SERVICE, PBJT] });
    expect(view(b)).toEqual({ base: '826446.00', taxes: { SERVICE: '82645.00', PBJT: '90909.00' }, total: '1000000.00' });
    expect(b.base.plus(b.taxes[0]!.amount).plus(b.taxes[1]!.amount).toFixed(2)).toBe('1000000.00');
  });

  it('inclusive dengan harga tidak bulat tetap seimbang untuk banyak nilai', () => {
    for (const amount of ['1', '99', '12345', '333333', '750000.50', '1234567.89']) {
      const b = computeCharge({ amount, priceIncludesTax: true, taxes: [SERVICE, PBJT] });
      const sum = b.taxes.reduce((s, t) => s.plus(t.amount), b.base);
      expect(sum.toFixed(2)).toBe(b.total.toFixed(2));
      expect(b.total.toFixed(2)).toBe(Number(amount).toFixed(2));
    }
  });

  it('PPN saja dengan dasar NET', () => {
    expect(view(computeCharge({ amount: '500000', priceIncludesTax: false, taxes: [PPN] }))).toEqual({
      base: '500000.00',
      taxes: { PPN: '55000.00' },
      total: '555000.00',
    });
  });

  it('mode dan skala pembulatan', () => {
    const half = computeCharge({ amount: '12345', priceIncludesTax: false, taxes: [SERVICE] });
    expect(half.taxes[0]!.amount.toFixed(2)).toBe('1235.00'); // 1234.5 → 1235
    const down = computeCharge({ amount: '12345', priceIncludesTax: false, taxes: [{ ...SERVICE, rounding: 'DOWN' }] });
    expect(down.taxes[0]!.amount.toFixed(2)).toBe('1234.00');
    const up = computeCharge({ amount: '12341', priceIncludesTax: false, taxes: [{ ...SERVICE, rounding: 'UP' }] });
    expect(up.taxes[0]!.amount.toFixed(2)).toBe('1235.00');
    const cents = computeCharge({ amount: '12345', priceIncludesTax: false, taxes: [{ ...SERVICE, scale: 2 }] });
    expect(cents.taxes[0]!.amount.toFixed(2)).toBe('1234.50');
  });

  it('nilai negatif (koreksi) membatalkan pajak yang sama persis', () => {
    const plus = computeCharge({ amount: '12345', priceIncludesTax: false, taxes: [SERVICE, PBJT] });
    const minus = computeCharge({ amount: '-12345', priceIncludesTax: false, taxes: [SERVICE, PBJT] });
    expect(minus.total.plus(plus.total).isZero()).toBe(true);
    minus.taxes.forEach((t, i) => expect(t.amount.plus(plus.taxes[i]!.amount).isZero()).toBe(true));
  });

  it('tanpa pajak dan nilai nol', () => {
    expect(view(computeCharge({ amount: '50000', priceIncludesTax: true, taxes: [] }))).toEqual({ base: '50000.00', taxes: {}, total: '50000.00' });
    expect(view(computeCharge({ amount: '0', priceIncludesTax: false, taxes: [SERVICE] }))).toEqual({
      base: '0.00',
      taxes: { SERVICE: '0.00' },
      total: '0.00',
    });
  });
});
