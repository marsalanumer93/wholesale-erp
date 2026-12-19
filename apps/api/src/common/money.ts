import { Prisma } from '@prisma/client';

/** All arithmetic on money/quantities uses arbitrary-precision decimals — never JS floats. */
export const Dec = Prisma.Decimal;
export type Dec = Prisma.Decimal;
export type DecInput = Prisma.Decimal | string | number;

Dec.set({ precision: 40, rounding: Dec.ROUND_HALF_UP });

export const ZERO = new Dec(0);
export const ONE = new Dec(1);

export const d = (v: DecInput | null | undefined): Dec => (v === null || v === undefined ? ZERO : new Dec(v));

/** Round to cents (documents, GL). */
export const money = (v: DecInput): Dec => d(v).toDecimalPlaces(2, Dec.ROUND_HALF_UP);
/** Unit selling prices: 4 dp (e.g. $0.3040 per piece). Line totals are rounded to cents. */
export const price = (v: DecInput): Dec => d(v).toDecimalPlaces(4, Dec.ROUND_HALF_UP);
/** Round unit costs (WAC) to 6 dp. */
export const cost = (v: DecInput): Dec => d(v).toDecimalPlaces(6, Dec.ROUND_HALF_UP);
/** Quantities: 4 dp. */
export const qty = (v: DecInput): Dec => d(v).toDecimalPlaces(4, Dec.ROUND_HALF_UP);

export const sum = (vals: DecInput[]): Dec => vals.reduce<Dec>((a, b) => a.plus(d(b)), ZERO);
export const max = (a: DecInput, b: DecInput): Dec => Dec.max(d(a), d(b));
export const min = (a: DecInput, b: DecInput): Dec => Dec.min(d(a), d(b));

/**
 * Split `total` across `weights` so the parts sum exactly to `total` at `dp` decimals
 * (largest-remainder method). Used for freight allocation and tax distribution.
 */
export function allocate(total: DecInput, weights: DecInput[], dp = 2): Dec[] {
  const t = d(total);
  const w = weights.map(d);
  const wSum = sum(w);
  if (w.length === 0) return [];
  if (wSum.isZero()) {
    // equal split
    return allocate(t, w.map(() => ONE), dp);
  }
  const raw = w.map((x) => t.mul(x).div(wSum));
  const floored = raw.map((x) => x.toDecimalPlaces(dp, Dec.ROUND_DOWN));
  let remainder = t.minus(sum(floored));
  const unit = new Dec(1).div(new Dec(10).pow(dp));
  const order = raw
    .map((x, i) => ({ i, frac: x.minus(floored[i]) }))
    .sort((a, b) => b.frac.comparedTo(a.frac));
  let k = 0;
  while (remainder.greaterThanOrEqualTo(unit) && order.length) {
    floored[order[k % order.length].i] = floored[order[k % order.length].i].plus(unit);
    remainder = remainder.minus(unit);
    k++;
  }
  return floored;
}
