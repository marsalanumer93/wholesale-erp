import { cost, d, Dec, DecInput, ZERO } from '../../common/money';

/**
 * Moving weighted-average cost.
 *
 *   New Avg = (Existing Qty × Existing Avg + Received Qty × Unit Cost) / (Existing Qty + Received Qty)
 *
 * Edge cases:
 *  - existing qty ≤ 0 (e.g. after an allowed negative-stock sale): the existing
 *    layer has no positive value to blend, so the new avg is the receipt cost.
 *  - receipt qty ≤ 0: average is unchanged (outbound movements never change WAC).
 */
export function movingAverage(existingQty: DecInput, existingAvg: DecInput, inQty: DecInput, inUnitCost: DecInput): Dec {
  const q0 = d(existingQty), c0 = d(existingAvg), q1 = d(inQty), c1 = d(inUnitCost);
  if (q1.lte(ZERO)) return cost(c0);
  if (q0.lte(ZERO)) return cost(c1);
  return cost(q0.mul(c0).plus(q1.mul(c1)).div(q0.plus(q1)));
}
