import { Injectable } from '@nestjs/common';
import { Prisma, StockBucket } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { d, Dec, money, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, notFound } from '../../common/errors';
import { InventoryLedgerService } from './ledger.service';
import { ReservationService } from './reservation.service';
import { PostingService } from '../accounting/posting.service';

export interface AdjustmentLineInput {
  variantId: string; quantityChange: number | string; bucket?: StockBucket; moveToBucket?: StockBucket;
  unitCost?: number | string; locationId?: string; batchId?: string; notes?: string;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryLedgerService,
    private readonly reservations: ReservationService,
    private readonly posting: PostingService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ queries
  async stockLevels(params: { warehouseId?: string; search?: string; lowStockOnly?: boolean; outOfStockOnly?: boolean; skip: number; take: number }) {
    const where = Prisma.sql`
      v."deletedAt" IS NULL AND p."deletedAt" IS NULL AND p.type = 'STANDARD'
      ${params.warehouseId ? Prisma.sql`AND (b."warehouseId" = ${params.warehouseId}::uuid OR b."warehouseId" IS NULL)` : Prisma.empty}
      ${params.search ? Prisma.sql`AND (p.name ILIKE ${'%' + params.search + '%'} OR v.sku ILIKE ${'%' + params.search + '%'} OR v.barcode = ${params.search})` : Prisma.empty}
      ${params.lowStockOnly ? Prisma.sql`AND COALESCE(b."onHandQty",0) - COALESCE(b."reservedQty",0) <= v."minStockLevel" AND COALESCE(b."onHandQty",0) > 0` : Prisma.empty}
      ${params.outOfStockOnly ? Prisma.sql`AND COALESCE(b."onHandQty",0) - COALESCE(b."reservedQty",0) <= 0` : Prisma.empty}`;
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT v.id AS "variantId", v.sku, v.barcode, p.name, v.name AS "variantName", u.code AS "unit",
             COALESCE(b."onHandQty",0) AS "onHand", COALESCE(b."reservedQty",0) AS "reserved",
             COALESCE(b."onHandQty",0) - COALESCE(b."reservedQty",0) AS "available",
             COALESCE(b."incomingQty",0) AS "incoming", COALESCE(b."damagedQty",0) AS "damaged",
             COALESCE(b."averageCost",0) AS "averageCost", COALESCE(b."totalValue",0) AS "value",
             v."minStockLevel", v."reorderQty",
             (SELECT COALESCE(SUM(i."backorderedBaseQty"),0) FROM sales_order_items i JOIN sales_orders o ON o.id=i."salesOrderId"
               WHERE i."variantId"=v.id AND o.status IN ('CONFIRMED','PICKING','PACKED','PARTIALLY_SHIPPED')) AS "backordered"
      FROM product_variants v JOIN products p ON p.id = v."productId" JOIN units_of_measure u ON u.id = p."baseUnitId"
      LEFT JOIN inventory_balances b ON b."variantId" = v.id
      WHERE ${where}
      ORDER BY p.name, v.sku LIMIT ${params.take} OFFSET ${params.skip}`;
    const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS count FROM product_variants v JOIN products p ON p.id = v."productId"
      LEFT JOIN inventory_balances b ON b."variantId" = v.id WHERE ${where}`;
    return { data: rows, total: Number(count) };
  }

  async movements(params: { variantId?: string; type?: string; from?: Date; to?: Date; sourceType?: string; skip: number; take: number }) {
    const where: Prisma.InventoryTransactionWhereInput = {
      variantId: params.variantId, sourceType: params.sourceType,
      type: params.type as any,
      occurredAt: { gte: params.from, lte: params.to },
    };
    const [data, total] = await Promise.all([
      this.prisma.inventoryTransaction.findMany({
        where, orderBy: { sequence: 'desc' }, skip: params.skip, take: params.take,
        include: { variant: { select: { sku: true, product: { select: { name: true } } } }, batch: true },
      }),
      this.prisma.inventoryTransaction.count({ where }),
    ]);
    return { data: data.map((t) => ({ ...t, sequence: t.sequence.toString() })), total };
  }

  async valuation(warehouseId?: string) {
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT c.name AS category, COUNT(DISTINCT b."variantId")::int AS skus,
             SUM(b."onHandQty" + b."damagedQty") AS units, SUM(b."totalValue") AS value
      FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId"
      LEFT JOIN categories c ON c.id=p."categoryId"
      WHERE (${warehouseId ?? null}::uuid IS NULL OR b."warehouseId" = ${warehouseId ?? null}::uuid)
      GROUP BY c.name ORDER BY value DESC NULLS LAST`;
    return { byCategory: rows, total: money(sum(rows.map((r) => d(r.value)))) };
  }

  /** Ledger vs balance reconciliation: proves the balance table equals the sum of the ledger. */
  async reconcileLedger() {
    return this.prisma.$queryRaw<any[]>`
      SELECT b."warehouseId", b."variantId", v.sku,
             b."onHandQty" AS "balanceOnHand", COALESCE(l.on_hand,0) AS "ledgerOnHand",
             b."damagedQty" AS "balanceDamaged", COALESCE(l.damaged,0) AS "ledgerDamaged"
      FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId"
      LEFT JOIN (SELECT "warehouseId","variantId",
                   SUM(CASE WHEN bucket='ON_HAND' THEN quantity ELSE 0 END) AS on_hand,
                   SUM(CASE WHEN bucket='DAMAGED' THEN quantity ELSE 0 END) AS damaged
                 FROM inventory_transactions GROUP BY 1,2) l
        ON l."warehouseId"=b."warehouseId" AND l."variantId"=b."variantId"
      WHERE b."onHandQty" <> COALESCE(l.on_hand,0) OR b."damagedQty" <> COALESCE(l.damaged,0)`;
  }

  // ------------------------------------------------------------ adjustments
  async createAdjustment(userId: string, input: { warehouseId: string; reasonCode: string; notes?: string; items: AdjustmentLineInput[]; submit?: boolean }) {
    if (!input.items?.length) throw new BusinessRuleError('NO_LINES', 'Adjustment needs at least one line');
    return this.prisma.run(async (tx) => {
      const number = await this.seq.next(tx, 'STOCK_ADJUSTMENT');
      const adj = await tx.stockAdjustment.create({
        data: {
          number, warehouseId: input.warehouseId, reasonCode: input.reasonCode, notes: input.notes, createdById: userId,
          status: input.submit ? 'PENDING_APPROVAL' : 'DRAFT',
          items: { create: input.items.map((i) => ({
            variantId: i.variantId, quantityChange: d(i.quantityChange), bucket: i.bucket ?? 'ON_HAND', moveToBucket: i.moveToBucket,
            unitCost: i.unitCost !== undefined ? d(i.unitCost) : undefined, locationId: i.locationId, batchId: i.batchId, notes: i.notes,
          })) },
        },
        include: { items: true },
      });
      await this.audit.log(tx, { userId, action: 'stock_adjustment.create', entityType: 'StockAdjustment', entityId: adj.id, after: adj });
      return adj;
    });
  }

  /** Approve + post. Approver must differ from creator (segregation of duties). */
  async approveAdjustment(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const adj = await tx.stockAdjustment.findUnique({ where: { id }, include: { items: true } });
      if (!adj) throw notFound('Stock adjustment', id);
      assertState('stock adjustment', adj.status, ['DRAFT', 'PENDING_APPROVAL'], 'approve');
      if (adj.createdById === userId) throw new BusinessRuleError('SELF_APPROVAL', 'You cannot approve your own stock adjustment');
      return this.postAdjustment(tx, adj.id, userId);
    });
  }

  async postAdjustment(tx: Tx, id: string, userId: string | null) {
    const adj = await tx.stockAdjustment.findUniqueOrThrow({ where: { id }, include: { items: true } });
    let valueIn = ZERO, valueOut = ZERO;
    for (const it of adj.items) {
      const base = { warehouseId: adj.warehouseId, variantId: it.variantId, sourceType: 'STOCK_ADJUSTMENT', sourceId: adj.id, sourceLineId: it.id, reason: adj.reasonCode, userId, locationId: it.locationId, batchId: it.batchId };
      if (it.moveToBucket) {
        await this.ledger.moveBucket(tx, base, d(it.quantityChange).abs(), it.bucket, it.moveToBucket);
        continue; // value unchanged
      }
      const q = d(it.quantityChange);
      const mv = await this.ledger.post(tx, {
        ...base, bucket: it.bucket, quantity: q,
        type: q.isPositive() ? 'ADJUSTMENT_IN' : (adj.reasonCode === 'DAMAGE' ? 'DAMAGE_WRITE_OFF' : 'ADJUSTMENT_OUT'),
        unitCost: q.isPositive() ? (it.unitCost ?? undefined) : undefined,
      });
      if (q.isPositive()) valueIn = valueIn.plus(mv.totalCost); else valueOut = valueOut.plus(mv.totalCost.abs());
      if (q.isPositive()) await this.reservations.allocateBackorders(tx, adj.warehouseId, it.variantId);
    }
    const je = await this.posting.post(tx, {
      memo: `Stock adjustment ${adj.number} (${adj.reasonCode})`, sourceType: 'STOCK_ADJUSTMENT', sourceId: adj.id, userId,
      lines: [
        { account: 'INVENTORY', debit: valueIn, credit: valueOut },
        { account: 'INVENTORY_SHRINKAGE', debit: valueOut, credit: valueIn },
      ],
    });
    const done = await tx.stockAdjustment.update({
      where: { id }, data: { status: 'POSTED', approvedById: userId, approvedAt: new Date(), postedAt: new Date(), journalEntryId: je?.id },
      include: { items: true },
    });
    await this.audit.log(tx, { userId, action: 'stock_adjustment.post', entityType: 'StockAdjustment', entityId: id, after: { valueIn, valueOut } });
    return done;
  }

  // ------------------------------------------------------------ stock counts
  async startCount(userId: string, input: { warehouseId: string; variantIds?: string[]; categoryId?: string; locationId?: string; blindCount?: boolean; notes?: string }) {
    return this.prisma.run(async (tx) => {
      const balances = await tx.inventoryBalance.findMany({
        where: {
          warehouseId: input.warehouseId,
          variantId: input.variantIds?.length ? { in: input.variantIds } : undefined,
          variant: input.categoryId ? { product: { categoryId: input.categoryId } } : undefined,
        },
      });
      const number = await this.seq.next(tx, 'STOCK_COUNT');
      return tx.stockCount.create({
        data: {
          number, warehouseId: input.warehouseId, status: 'IN_PROGRESS', startedAt: new Date(), createdById: userId,
          blindCount: input.blindCount ?? true, notes: input.notes,
          scope: input.variantIds?.length ? 'CYCLE' : input.categoryId ? 'CATEGORY' : 'FULL',
          items: { create: balances.map((b) => ({ variantId: b.variantId, expectedQty: b.onHandQty })) },
        },
        include: { items: true },
      });
    });
  }

  async recordCounts(userId: string, countId: string, lines: { itemId: string; countedQty: number | string }[]) {
    return this.prisma.run(async (tx) => {
      const c = await tx.stockCount.findUniqueOrThrow({ where: { id: countId } });
      assertState('stock count', c.status, ['IN_PROGRESS'], 'record counts on');
      for (const l of lines) {
        const it = await tx.stockCountItem.findFirstOrThrow({ where: { id: l.itemId, stockCountId: countId } });
        const counted = d(l.countedQty);
        if (counted.isNegative()) throw new BusinessRuleError('NEGATIVE_COUNT', 'Counted quantity cannot be negative');
        await tx.stockCountItem.update({ where: { id: it.id }, data: { countedQty: counted, variance: counted.minus(d(it.expectedQty)), countedById: userId, countedAt: new Date() } });
      }
      return tx.stockCount.findUnique({ where: { id: countId }, include: { items: true } });
    });
  }

  /**
   * Reconcile: compute variance against CURRENT on-hand (movements during the count
   * are respected), generate a posted adjustment for the differences.
   */
  async reconcileCount(userId: string, countId: string) {
    return this.prisma.run(async (tx) => {
      const c = await tx.stockCount.findUniqueOrThrow({ where: { id: countId }, include: { items: true } });
      assertState('stock count', c.status, ['IN_PROGRESS', 'SUBMITTED'], 'reconcile');
      const uncounted = c.items.filter((i) => i.countedQty === null);
      if (uncounted.length) throw new BusinessRuleError('UNCOUNTED_ITEMS', `${uncounted.length} item(s) have not been counted`);
      const diffs: AdjustmentLineInput[] = [];
      for (const it of c.items) {
        // Adjust by (counted − expected snapshot): movements after the snapshot were real and stay.
        const variance = d(it.countedQty).minus(d(it.expectedQty));
        if (!variance.isZero()) diffs.push({ variantId: it.variantId, quantityChange: variance.toString(), notes: `Count ${c.number}` });
      }
      let adjustmentId: string | null = null;
      if (diffs.length) {
        const number = await this.seq.next(tx, 'STOCK_ADJUSTMENT');
        const adj = await tx.stockAdjustment.create({
          data: { number, warehouseId: c.warehouseId, reasonCode: 'STOCK_COUNT', notes: `Reconciliation of ${c.number}`, createdById: userId, status: 'APPROVED',
            items: { create: diffs.map((x) => ({ variantId: x.variantId, quantityChange: d(x.quantityChange), notes: x.notes })) } },
        });
        await this.postAdjustment(tx, adj.id, userId);
        adjustmentId = adj.id;
      }
      for (const it of c.items) await tx.inventoryBalance.updateMany({ where: { warehouseId: c.warehouseId, variantId: it.variantId }, data: { lastCountedAt: new Date() } });
      return tx.stockCount.update({ where: { id: countId }, data: { status: 'RECONCILED', reconciledAt: new Date(), reconciledById: userId, adjustmentId } });
    });
  }

  async lowStock(warehouseId?: string) {
    return this.prisma.$queryRaw<any[]>`
      SELECT v.id AS "variantId", v.sku, p.name, b."onHandQty" - b."reservedQty" AS available, b."incomingQty" AS incoming,
             v."minStockLevel", v."reorderQty"
      FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId"
      WHERE p.status='ACTIVE' AND v."deletedAt" IS NULL AND v."minStockLevel" > 0
        AND b."onHandQty" - b."reservedQty" <= v."minStockLevel"
        AND (${warehouseId ?? null}::uuid IS NULL OR b."warehouseId" = ${warehouseId ?? null}::uuid)
      ORDER BY (b."onHandQty" - b."reservedQty") / NULLIF(v."minStockLevel",0) ASC`;
  }
}
