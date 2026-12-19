import { Injectable } from '@nestjs/common';
import { InventoryTxnType, StockBucket, InventoryTransaction } from '@prisma/client';
import { Tx } from '../../common/prisma.service';
import { cost, d, Dec, DecInput, money, qty, ZERO } from '../../common/money';
import { BusinessRuleError } from '../../common/errors';
import { movingAverage } from './wac';

export interface Movement {
  warehouseId: string;
  variantId: string;
  type: InventoryTxnType;
  /** Signed base-unit quantity. +in, -out. */
  quantity: DecInput;
  bucket?: StockBucket;
  /** Required for costed inbound movements (receipts, positive adjustments, returns). Defaults to current average. */
  unitCost?: DecInput;
  locationId?: string | null;
  batchId?: string | null;
  sourceType: string;
  sourceId: string;
  sourceLineId?: string | null;
  reason?: string | null;
  userId?: string | null;
  occurredAt?: Date;
  /** Shipment: also release this much reserved qty in the same lock. */
  consumeReserved?: DecInput;
  /** Inbound movement that should NOT re-weight the average (e.g. bucket moves). */
  preserveAverage?: boolean;
  allowNegative?: boolean;
}

export interface PostedMovement {
  transactions: InventoryTransaction[];
  quantity: Dec;
  unitCost: Dec;   // weighted cost of this movement
  totalCost: Dec;  // signed, 2dp
  avgCostAfter: Dec;
}

interface BalanceRow {
  id: string; onHandQty: Dec; reservedQty: Dec; incomingQty: Dec; damagedQty: Dec; averageCost: Dec;
}

const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * THE only writer of inventory quantities and costs.
 *
 * Every call: locks the (warehouse, variant) balance row → validates →
 * appends immutable ledger row(s) → updates bin/batch stock → updates the
 * aggregate balance and moving-average cost → records cost history.
 * Must be called inside the caller's DB transaction.
 */
@Injectable()
export class InventoryLedgerService {
  async lockBalance(tx: Tx, warehouseId: string, variantId: string): Promise<BalanceRow> {
    await tx.$executeRaw`
      INSERT INTO inventory_balances (id, "warehouseId", "variantId", "updatedAt")
      VALUES (gen_random_uuid(), ${warehouseId}::uuid, ${variantId}::uuid, now())
      ON CONFLICT ("warehouseId", "variantId") DO NOTHING`;
    const rows = await tx.$queryRaw<BalanceRow[]>`
      SELECT id, "onHandQty", "reservedQty", "incomingQty", "damagedQty", "averageCost"
      FROM inventory_balances WHERE "warehouseId" = ${warehouseId}::uuid AND "variantId" = ${variantId}::uuid
      FOR UPDATE`;
    const r = rows[0];
    return { id: r.id, onHandQty: d(r.onHandQty), reservedQty: d(r.reservedQty), incomingQty: d(r.incomingQty), damagedQty: d(r.damagedQty), averageCost: d(r.averageCost) };
  }

  async post(tx: Tx, m: Movement): Promise<PostedMovement> {
    const q = qty(m.quantity);
    if (q.isZero()) throw new BusinessRuleError('ZERO_QTY', 'Inventory movement quantity cannot be zero');
    const bucket = m.bucket ?? 'ON_HAND';
    const bal = await this.lockBalance(tx, m.warehouseId, m.variantId);
    const ownedBefore = bal.onHandQty.plus(bal.damagedQty);
    const bucketQty = bucket === 'ON_HAND' ? bal.onHandQty : bal.damagedQty;

    if (q.isNegative() && !m.allowNegative && bucketQty.plus(q).isNegative()) {
      throw new BusinessRuleError('INSUFFICIENT_STOCK', `Insufficient ${bucket === 'ON_HAND' ? 'on-hand' : 'damaged'} stock`, {
        variantId: m.variantId, requested: q.abs().toString(), available: bucketQty.toString(),
      });
    }

    // Cost of this movement and resulting average
    let unitCost: Dec;
    let avgAfter: Dec;
    if (q.isPositive()) {
      unitCost = m.unitCost !== undefined ? cost(m.unitCost) : bal.averageCost;
      if (unitCost.isNegative()) throw new BusinessRuleError('NEGATIVE_COST', 'Unit cost cannot be negative');
      avgAfter = m.preserveAverage ? bal.averageCost : movingAverage(ownedBefore, bal.averageCost, q, unitCost);
    } else {
      unitCost = bal.averageCost; // outbound always at current WAC
      avgAfter = bal.averageCost;
    }

    // Split across bins/batches (outbound picks FEFO when not specified)
    const parts = q.isPositive() || m.locationId !== undefined || m.batchId !== undefined
      ? [{ locationId: m.locationId ?? null, batchId: m.batchId ?? null, q, skipBin: false }]
      : await this.pickSources(tx, m.warehouseId, m.variantId, bucket, q.abs(), !!m.allowNegative);

    const txns: InventoryTransaction[] = [];
    let running = ownedBefore;
    for (const p of parts) {
      if (!p.skipBin) await this.bumpLocationStock(tx, m.warehouseId, m.variantId, p.locationId, p.batchId, bucket, p.q);
      running = running.plus(p.q);
      txns.push(await tx.inventoryTransaction.create({
        data: {
          warehouseId: m.warehouseId, variantId: m.variantId, locationId: p.locationId, batchId: p.batchId,
          type: m.type, bucket, quantity: p.q, unitCost, totalCost: qty(p.q.mul(unitCost)),
          qtyAfter: running, avgCostBefore: bal.averageCost, avgCostAfter: avgAfter,
          sourceType: m.sourceType, sourceId: m.sourceId, sourceLineId: m.sourceLineId ?? null,
          reason: m.reason ?? null, userId: m.userId ?? null, occurredAt: m.occurredAt ?? new Date(),
        },
      }));
    }

    const onHand = bucket === 'ON_HAND' ? bal.onHandQty.plus(q) : bal.onHandQty;
    const damaged = bucket === 'DAMAGED' ? bal.damagedQty.plus(q) : bal.damagedQty;
    const consume = d(m.consumeReserved);
    const reserved = Dec.max(ZERO, bal.reservedQty.minus(consume));
    await tx.inventoryBalance.update({
      where: { id: bal.id },
      data: {
        onHandQty: onHand, damagedQty: damaged, reservedQty: reserved, averageCost: avgAfter,
        totalValue: qty(onHand.plus(damaged).mul(avgAfter)), version: { increment: 1 },
      },
    });

    if (!avgAfter.equals(bal.averageCost)) {
      await tx.inventoryCostRecord.create({
        data: {
          warehouseId: m.warehouseId, variantId: m.variantId, transactionId: txns[0].id,
          qtyBefore: ownedBefore, avgCostBefore: bal.averageCost, qtyIn: q, unitCostIn: unitCost,
          qtyAfter: ownedBefore.plus(q), avgCostAfter: avgAfter,
        },
      });
      await tx.productVariant.update({ where: { id: m.variantId }, data: { standardCost: avgAfter } });
    }

    return { transactions: txns, quantity: q, unitCost, totalCost: money(q.mul(unitCost)), avgCostAfter: avgAfter };
  }

  /** Move stock between buckets (e.g. sellable → damaged) at current cost. */
  async moveBucket(tx: Tx, base: Omit<Movement, 'quantity' | 'type' | 'bucket'>, quantity: DecInput, from: StockBucket, to: StockBucket) {
    const out = await this.post(tx, { ...base, type: to === 'DAMAGED' ? 'MARK_DAMAGED' : 'ADJUSTMENT_IN', bucket: from, quantity: d(quantity).neg() });
    await this.post(tx, { ...base, type: to === 'DAMAGED' ? 'MARK_DAMAGED' : 'ADJUSTMENT_IN', bucket: to, quantity, unitCost: out.unitCost, preserveAverage: true });
    return out;
  }

  // ---- Reservations / incoming (not physical movements; audited via their own tables) ----

  async changeReserved(tx: Tx, warehouseId: string, variantId: string, delta: DecInput) {
    const bal = await this.lockBalance(tx, warehouseId, variantId);
    const next = bal.reservedQty.plus(d(delta));
    if (next.isNegative()) throw new BusinessRuleError('RESERVATION_UNDERFLOW', 'Reserved quantity would become negative');
    await tx.inventoryBalance.update({ where: { id: bal.id }, data: { reservedQty: next, version: { increment: 1 } } });
    return { ...bal, reservedQty: next };
  }

  async changeIncoming(tx: Tx, warehouseId: string, variantId: string, delta: DecInput) {
    const bal = await this.lockBalance(tx, warehouseId, variantId);
    const next = Dec.max(ZERO, bal.incomingQty.plus(d(delta)));
    await tx.inventoryBalance.update({ where: { id: bal.id }, data: { incomingQty: next } });
  }

  /** Available to promise = on hand − reserved. */
  async available(tx: Tx, warehouseId: string, variantId: string): Promise<Dec> {
    const b = await tx.inventoryBalance.findUnique({ where: { warehouseId_variantId: { warehouseId, variantId } } });
    return b ? d(b.onHandQty).minus(d(b.reservedQty)) : ZERO;
  }

  // ---- internals ----

  private async bumpLocationStock(tx: Tx, warehouseId: string, variantId: string, locationId: string | null, batchId: string | null, bucket: StockBucket, delta: Dec) {
    await tx.$executeRaw`
      INSERT INTO inventory_location_stock (id, "warehouseId", "variantId", "locationId", "batchId", bucket, quantity, "updatedAt")
      VALUES (gen_random_uuid(), ${warehouseId}::uuid, ${variantId}::uuid, ${locationId}::uuid, ${batchId}::uuid, ${bucket}::"StockBucket", GREATEST(${delta}::numeric, 0), now())
      ON CONFLICT ("warehouseId", "variantId", COALESCE("locationId", ${NIL}::uuid), COALESCE("batchId", ${NIL}::uuid), bucket)
      DO UPDATE SET quantity = inventory_location_stock.quantity + ${delta}::numeric, "updatedAt" = now()`;
  }

  /** First-expiry-first-out across bins; falls back to the unlocated row. */
  private async pickSources(tx: Tx, warehouseId: string, variantId: string, bucket: StockBucket, need: Dec, allowNegative: boolean) {
    const rows = await tx.$queryRaw<{ locationId: string | null; batchId: string | null; quantity: Dec }[]>`
      SELECT s."locationId", s."batchId", s.quantity
      FROM inventory_location_stock s LEFT JOIN inventory_batches b ON b.id = s."batchId"
      WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = ${variantId}::uuid
        AND s.bucket = ${bucket}::"StockBucket" AND s.quantity > 0
      ORDER BY b."expiryDate" ASC NULLS LAST, s.quantity DESC
      FOR UPDATE OF s`;
    const parts: { locationId: string | null; batchId: string | null; q: Dec; skipBin?: boolean }[] = [];
    let remaining = need;
    for (const r of rows) {
      if (remaining.lte(ZERO)) break;
      const take = Dec.min(remaining, d(r.quantity));
      parts.push({ locationId: r.locationId, batchId: r.batchId, q: take.neg() });
      remaining = remaining.minus(take);
    }
    if (remaining.gt(ZERO)) {
      if (!allowNegative) throw new BusinessRuleError('INSUFFICIENT_BIN_STOCK', 'Bin/batch stock does not cover the movement', { variantId, short: remaining.toString() });
      parts.push({ locationId: null, batchId: null, q: remaining.neg(), skipBin: true }); // negative stock is tracked on the balance only
    }
    return parts;
  }
}
