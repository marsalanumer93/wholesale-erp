import { Injectable } from '@nestjs/common';
import { Tx } from '../../common/prisma.service';
import { d, Dec, DecInput, qty, ZERO } from '../../common/money';
import { InventoryLedgerService } from './ledger.service';

export interface Component { variantId: string; qtyPerUnit: Dec }

/**
 * Stock reservation & backorders. A sales-order line reserves base units of the
 * physical SKUs it consumes (a bundle reserves its components). Whatever cannot
 * be reserved becomes backordered and is allocated automatically, oldest order
 * first, when stock arrives.
 */
@Injectable()
export class ReservationService {
  constructor(private readonly ledger: InventoryLedgerService) {}

  async components(tx: Tx, variantId: string): Promise<{ isBundle: boolean; parts: Component[] }> {
    const comps = await tx.productBundleComponent.findMany({ where: { bundleVariantId: variantId } });
    if (comps.length === 0) return { isBundle: false, parts: [{ variantId, qtyPerUnit: new Dec(1) }] };
    return { isBundle: true, parts: comps.map((c) => ({ variantId: c.componentVariantId, qtyPerUnit: d(c.quantity) })) };
  }

  /** Units (of the line's base unit) that could be reserved right now. */
  async reservable(tx: Tx, warehouseId: string, variantId: string): Promise<Dec> {
    const { isBundle, parts } = await this.components(tx, variantId);
    let best: Dec | null = null;
    for (const p of parts) {
      const bal = await this.ledger.lockBalance(tx, warehouseId, p.variantId);
      const avail = Dec.max(ZERO, bal.onHandQty.minus(bal.reservedQty)).div(p.qtyPerUnit);
      best = best === null ? avail : Dec.min(best, avail);
    }
    const r = best ?? ZERO;
    return isBundle ? r.floor() : qty(r);
  }

  /**
   * Reserve up to `wanted` base units for an order line. Returns qty reserved.
   */
  async reserveLine(tx: Tx, args: { warehouseId: string; salesOrderId: string; itemId: string; variantId: string; wanted: DecInput }): Promise<Dec> {
    const wanted = d(args.wanted);
    if (wanted.lte(ZERO)) return ZERO;
    const canReserve = Dec.min(wanted, await this.reservable(tx, args.warehouseId, args.variantId));
    if (canReserve.lte(ZERO)) return ZERO;
    const { parts } = await this.components(tx, args.variantId);
    for (const p of parts) {
      const q = qty(canReserve.mul(p.qtyPerUnit));
      await this.ledger.changeReserved(tx, args.warehouseId, p.variantId, q);
      await tx.stockReservation.create({
        data: { warehouseId: args.warehouseId, variantId: p.variantId, salesOrderId: args.salesOrderId, salesOrderItemId: args.itemId, quantity: q, originalQty: q },
      });
    }
    return canReserve;
  }

  /** Release all active reservations of an order line (or a part of them, in line base units). */
  async releaseLine(tx: Tx, itemId: string, lineQty?: DecInput) {
    const item = await tx.salesOrderItem.findUniqueOrThrow({ where: { id: itemId }, include: { salesOrder: true } });
    const { parts } = await this.components(tx, item.variantId);
    const toRelease = lineQty === undefined ? d(item.reservedBaseQty) : Dec.min(d(lineQty), d(item.reservedBaseQty));
    if (toRelease.lte(ZERO)) return ZERO;
    for (const p of parts) {
      let remaining = qty(toRelease.mul(p.qtyPerUnit));
      const rows = await tx.stockReservation.findMany({ where: { salesOrderItemId: itemId, variantId: p.variantId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' } });
      for (const r of rows) {
        if (remaining.lte(ZERO)) break;
        const take = Dec.min(remaining, d(r.quantity));
        const left = d(r.quantity).minus(take);
        await tx.stockReservation.update({ where: { id: r.id }, data: { quantity: left, status: left.isZero() ? 'RELEASED' : 'ACTIVE' } });
        await this.ledger.changeReserved(tx, item.salesOrder.warehouseId, p.variantId, take.neg());
        remaining = remaining.minus(take);
      }
    }
    await tx.salesOrderItem.update({ where: { id: itemId }, data: { reservedBaseQty: { decrement: toRelease } } });
    return toRelease;
  }

  /**
   * Mark reservations consumed by a shipment (the ledger post with consumeReserved
   * already decremented the balance counter). Line base units.
   */
  async consumeLine(tx: Tx, itemId: string, variantId: string, lineQty: Dec, perUnit: Dec) {
    let remaining = qty(lineQty.mul(perUnit));
    const rows = await tx.stockReservation.findMany({ where: { salesOrderItemId: itemId, variantId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
    for (const r of rows) {
      if (remaining.lte(ZERO)) break;
      const take = Dec.min(remaining, d(r.quantity));
      const left = d(r.quantity).minus(take);
      await tx.stockReservation.update({ where: { id: r.id }, data: { quantity: left, status: left.isZero() ? 'FULFILLED' : 'ACTIVE' } });
      remaining = remaining.minus(take);
    }
    return qty(lineQty.mul(perUnit)).minus(remaining); // amount actually covered by reservation
  }

  /**
   * After stock arrives: allocate to backordered lines, oldest order first.
   * Lines whose product (or bundle components) include `variantId` are considered.
   */
  async allocateBackorders(tx: Tx, warehouseId: string, variantId: string) {
    const bundleIds = (await tx.productBundleComponent.findMany({ where: { componentVariantId: variantId }, select: { bundleVariantId: true } })).map((b) => b.bundleVariantId);
    const lines = await tx.salesOrderItem.findMany({
      where: {
        variantId: { in: [variantId, ...bundleIds] },
        backorderedBaseQty: { gt: 0 },
        salesOrder: { warehouseId, status: { in: ['CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED'] } },
      },
      orderBy: { salesOrder: { orderDate: 'asc' } },
    });
    const allocated: { itemId: string; qty: Dec }[] = [];
    for (const l of lines) {
      const got = await this.reserveLine(tx, { warehouseId, salesOrderId: l.salesOrderId, itemId: l.id, variantId: l.variantId, wanted: l.backorderedBaseQty });
      if (got.gt(ZERO)) {
        await tx.salesOrderItem.update({ where: { id: l.id }, data: { reservedBaseQty: { increment: got }, backorderedBaseQty: { decrement: got } } });
        allocated.push({ itemId: l.id, qty: got });
      }
    }
    return allocated;
  }
}
