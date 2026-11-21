/**
 * Tax engine: menghitung service charge dan pajak dari satu harga.
 *
 * - Pajak dihitung berurutan (`sequence`). Dasar NET = harga dasar; NET_PLUS_PREVIOUS =
 *   harga dasar + komponen sebelumnya (misal PBJT 10% dari harga + service 10%).
 * - Harga exclusive: harga input = harga dasar, pajak ditambahkan.
 * - Harga inclusive (nett): harga input = total. Harga dasar dihitung mundur, pajak dihitung
 *   dari harga dasar itu, lalu selisih pembulatan diserap harga dasar sehingga
 *   harga dasar + semua pajak = total persis.
 * - Nilai negatif (rebate/koreksi) dihitung dari nilai absolutnya lalu dibalik tandanya,
 *   sehingga koreksi selalu membatalkan pajak yang sama persis.
 */
import { Decimal, ZERO, type DecimalValue } from '../money.js';

export type TaxBase = 'NET' | 'NET_PLUS_PREVIOUS';
export type TaxRounding = 'HALF_UP' | 'UP' | 'DOWN';

export interface TaxSpec {
  code: string;
  sequence: number;
  rate: DecimalValue; // 0.10 = 10%
  base: TaxBase;
  rounding: TaxRounding;
  scale: number; // jumlah desimal hasil, 0 = rupiah utuh
}

export interface ChargeBreakdown {
  /** Harga dasar (pendapatan bersih) */
  base: Decimal;
  /** Komponen pajak sesuai urutan */
  taxes: { code: string; taxable: Decimal; rate: Decimal; amount: Decimal }[];
  total: Decimal;
}

/** Skala uang (2 desimal) untuk harga dasar */
const MONEY_SCALE = 2;

const ROUND = {
  HALF_UP: Decimal.ROUND_HALF_UP,
  UP: Decimal.ROUND_UP,
  DOWN: Decimal.ROUND_DOWN,
} as const;

export function computeCharge(input: { amount: DecimalValue; priceIncludesTax: boolean; taxes: TaxSpec[] }): ChargeBreakdown {
  const amount = new Decimal(input.amount);
  if (amount.decimalPlaces() > MONEY_SCALE) throw new Error('Nilai maksimal 2 angka di belakang koma');
  const taxes = [...input.taxes].sort((a, b) => a.sequence - b.sequence);

  if (amount.isNegative()) return negate(computeCharge({ ...input, amount: amount.neg() }));
  if (amount.isZero() || taxes.length === 0) return { base: amount, taxes: taxes.map((t) => zeroTax(t)), total: amount };

  if (!input.priceIncludesTax) return applyTaxes(amount, taxes);

  // Inclusive: total = base × faktor. Faktor dihitung dengan base = 1 tanpa pembulatan.
  const factor = taxFactor(taxes);
  const estimate = amount.div(factor).toDecimalPlaces(MONEY_SCALE, Decimal.ROUND_HALF_UP);
  const computed = applyTaxes(estimate, taxes);
  const taxTotal = computed.taxes.reduce((s, t) => s.plus(t.amount), ZERO);
  return { base: amount.minus(taxTotal), taxes: computed.taxes, total: amount };
}

function applyTaxes(base: Decimal, taxes: TaxSpec[]): ChargeBreakdown {
  const out: ChargeBreakdown['taxes'] = [];
  let previous = ZERO;
  for (const t of taxes) {
    const rate = new Decimal(t.rate);
    const taxable = t.base === 'NET' ? base : base.plus(previous);
    const amount = taxable.times(rate).toDecimalPlaces(t.scale, ROUND[t.rounding]);
    out.push({ code: t.code, taxable, rate, amount });
    previous = previous.plus(amount);
  }
  return { base, taxes: out, total: base.plus(previous) };
}

function taxFactor(taxes: TaxSpec[]): Decimal {
  let previous = ZERO;
  for (const t of taxes) {
    const taxable = t.base === 'NET' ? new Decimal(1) : new Decimal(1).plus(previous);
    previous = previous.plus(taxable.times(t.rate));
  }
  return new Decimal(1).plus(previous);
}

const zeroTax = (t: TaxSpec) => ({ code: t.code, taxable: ZERO, rate: new Decimal(t.rate), amount: ZERO });

function negate(b: ChargeBreakdown): ChargeBreakdown {
  return {
    base: b.base.neg(),
    taxes: b.taxes.map((t) => ({ ...t, taxable: t.taxable.neg(), amount: t.amount.neg() })),
    total: b.total.neg(),
  };
}
