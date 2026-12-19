import { Injectable } from '@nestjs/common';
import { PriceSource, Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { cost, d, Dec, DecInput, money, price, ONE, ZERO } from '../../common/money';
import { BusinessRuleError, notFound } from '../../common/errors';

export interface PriceQuery {
  customerId?: string | null;
  variantId: string;
  unitId?: string | null;   // defaults to base unit
  quantity?: DecInput;      // in unitId; default 1
  at?: Date;
}

export interface ResolvedPrice {
  variantId: string;
  unitId: string;
  conversionFactor: Dec;
  quantity: Dec;
  baseQuantity: Dec;
  /** Standard (list) wholesale price per `unitId`. */
  listUnitPrice: Dec;
  /** Price the customer pays per `unitId`, after the customer's discount where applicable. */
  unitPrice: Dec;
  discountPercent: Dec;
  source: PriceSource;
  ruleId: string | null;
  /** Minimum order quantity in base units that applies to this customer. */
  minOrderBaseQty: Dec;
  /** Next quantity break the customer can reach (for "buy 10 more and save" UI). */
  nextBreak: { baseQuantity: Dec; unitPrice: Dec } | null;
}

const active = (at: Date) => ({
  effectiveFrom: { lte: at },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
});

/**
 * Wholesale price resolution. Precedence (first match wins):
 *   1. Customer-specific contract price (unit-specific row beats base-unit row; highest qty break ≤ qty)
 *   2. Customer group price (highest qty break ≤ qty)
 *   3. Standard quantity tier
 *   4. Standard wholesale price
 * The customer's / group's blanket discount % applies only to 3 and 4 — contract prices are net.
 * Callers persist the resolved price on the order line, so later price changes never alter history.
 */
@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(q: PriceQuery, tx: Tx | PrismaService = this.prisma): Promise<ResolvedPrice> {
    const at = q.at ?? new Date();
    const variant = await tx.productVariant.findFirst({
      where: { id: q.variantId, deletedAt: null },
      include: { product: true, units: true },
    });
    if (!variant) throw notFound('Product variant', q.variantId);
    const unitId = q.unitId ?? variant.product.baseUnitId;
    const factor = unitId === variant.product.baseUnitId ? ONE : d(variant.units.find((u) => u.unitId === unitId)?.conversionFactor);
    if (factor.isZero()) throw new BusinessRuleError('UNIT_NOT_CONFIGURED', `Unit is not configured for SKU ${variant.sku}`);
    const quantity = d(q.quantity ?? 1);
    const baseQty = quantity.mul(factor);
    const listPerBase = d(variant.wholesalePrice);
    const listUnitPrice = price(listPerBase.mul(factor));

    const customer = q.customerId
      ? await tx.customer.findUnique({ where: { id: q.customerId }, include: { group: true } })
      : null;

    const result = (source: PriceSource, perUnit: Dec, ruleId: string | null, discountPct: Dec, moqBase?: Dec | null, nextBreak: ResolvedPrice['nextBreak'] = null): ResolvedPrice => ({
      variantId: variant.id, unitId, conversionFactor: factor, quantity, baseQuantity: baseQty, listUnitPrice,
      unitPrice: price(perUnit.mul(ONE.minus(discountPct.div(100)))), discountPercent: discountPct, source, ruleId,
      minOrderBaseQty: moqBase ?? d(variant.minOrderQty), nextBreak,
    });

    // 1. customer contract price
    if (customer) {
      const rows = await tx.customerPrice.findMany({
        where: { customerId: customer.id, variantId: variant.id, isActive: true, ...active(at), OR: [{ unitId: null }, { unitId }] },
        orderBy: [{ minQuantity: 'desc' }, { effectiveFrom: 'desc' }],
      });
      const unitRows = rows.filter((r) => r.unitId === unitId && unitId !== variant.product.baseUnitId);
      const baseRows = rows.filter((r) => r.unitId === null || r.unitId === variant.product.baseUnitId);
      const unitHit = unitRows.find((r) => d(r.minQuantity).lte(quantity));
      if (unitHit) {
        return result('CUSTOMER_SPECIFIC', d(unitHit.unitPrice), unitHit.id, ZERO, unitHit.minOrderQty ? d(unitHit.minOrderQty).mul(factor) : null);
      }
      const baseHit = baseRows.find((r) => d(r.minQuantity).lte(baseQty));
      if (baseHit) {
        const next = baseRows.filter((r) => d(r.minQuantity).gt(baseQty)).pop();
        return result('CUSTOMER_SPECIFIC', d(baseHit.unitPrice).mul(factor), baseHit.id, ZERO, baseHit.minOrderQty ? d(baseHit.minOrderQty) : null,
          next ? { baseQuantity: d(next.minQuantity), unitPrice: price(d(next.unitPrice).mul(factor)) } : null);
      }
    }

    // 2. group price
    if (customer?.groupId) {
      const rows = await tx.customerGroupPrice.findMany({
        where: { groupId: customer.groupId, variantId: variant.id, ...active(at) },
        orderBy: { minQuantity: 'desc' },
      });
      const hit = rows.find((r) => d(r.minQuantity).lte(baseQty));
      if (hit) return result('CUSTOMER_GROUP', d(hit.unitPrice).mul(factor), hit.id, ZERO);
    }

    const discountPct = customer ? Dec.max(d(customer.discountPercent), d(customer.group?.discountPercent)) : ZERO;

    // 3. standard tiers
    const tiers = await tx.productPriceTier.findMany({ where: { variantId: variant.id, ...active(at) }, orderBy: { minQuantity: 'desc' } });
    const tier = tiers.find((t) => d(t.minQuantity).lte(baseQty) && d(t.unitPrice).lt(listPerBase));
    const nextTier = tiers.filter((t) => d(t.minQuantity).gt(baseQty)).pop();
    const nextBreak = nextTier ? { baseQuantity: d(nextTier.minQuantity), unitPrice: price(d(nextTier.unitPrice).mul(factor)) } : null;
    if (tier) return result('QUANTITY_TIER', d(tier.unitPrice).mul(factor), tier.id, discountPct, null, nextBreak);

    // 4. standard
    return result('STANDARD', listPerBase.mul(factor), null, discountPct, null, nextBreak);
  }

  /** Validate an employee's manual override against their authority. */
  validateOverride(resolved: Dec, override: Dec, maxPct: Prisma.Decimal | null | undefined, reason?: string) {
    if (!reason?.trim()) throw new BusinessRuleError('OVERRIDE_REASON_REQUIRED', 'A reason is required to override a price');
    if (override.isNegative()) throw new BusinessRuleError('NEGATIVE_PRICE', 'Price cannot be negative');
    if (override.gte(resolved) || resolved.isZero()) return { requiresApproval: false };
    const pct = resolved.minus(override).div(resolved).mul(100);
    // Within personal authority → no approval needed; beyond it → order goes to Pending Approval.
    return { requiresApproval: maxPct == null || pct.gt(d(maxPct)), discountPct: cost(pct) };
  }
}
