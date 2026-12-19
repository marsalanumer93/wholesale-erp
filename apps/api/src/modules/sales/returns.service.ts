import { Injectable } from '@nestjs/common';
import { ReturnResolution } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { d, Dec, money, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, notFound } from '../../common/errors';
import { InventoryLedgerService } from '../inventory/ledger.service';
import { ReservationService } from '../inventory/reservation.service';
import { PostingService } from '../accounting/posting.service';
import { CreditService } from '../customers/credit.service';
import { OrdersService } from './orders.service';
import { BillingService } from './billing.service';

/**
 * RMA lifecycle: REQUESTED → AUTHORIZED → RECEIVED/INSPECTED → COMPLETED.
 * Inspection decides per unit: restock (sellable, re-weights WAC at original
 * cost), damaged stock (owned, not sellable) or scrap. Completion issues a
 * credit note at the ORIGINAL order price, then refunds, applies or exchanges.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly ledger: InventoryLedgerService,
    private readonly reservations: ReservationService,
    private readonly posting: PostingService,
    private readonly credit: CreditService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
  ) {}

  async request(user: AuthUser, input: { salesOrderId: string; reason: string; resolution?: ReturnResolution; customerNotes?: string; items: { salesOrderItemId: string; baseQuantity: number | string }[] }) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUnique({ where: { id: input.salesOrderId }, include: { items: true } });
      if (!o) throw notFound('Sales order', input.salesOrderId);
      await this.orders.assertAccess(user, o.customerId, tx);
      if (!input.items?.length) throw new BusinessRuleError('NO_LINES', 'Select at least one item to return');
      const lines = [];
      for (const i of input.items) {
        const li = o.items.find((x) => x.id === i.salesOrderItemId);
        if (!li) throw new BusinessRuleError('LINE_NOT_ON_ORDER', 'Item not on order');
        const pending = await tx.salesReturnItem.aggregate({ _sum: { requestedBaseQty: true }, where: { salesOrderItemId: li.id, salesReturn: { status: { in: ['REQUESTED', 'AUTHORIZED', 'RECEIVED'] } } } });
        const returnable = d(li.shippedBaseQty).minus(d(li.returnedBaseQty)).minus(d(pending._sum.requestedBaseQty));
        const q = d(i.baseQuantity);
        if (q.lte(ZERO) || q.gt(returnable)) throw new BusinessRuleError('RETURN_QTY', `At most ${returnable} of ${li.sku} can be returned`);
        const shipCost = await tx.shipmentItem.findFirst({ where: { salesOrderItemId: li.id, shipment: { status: { in: ['DISPATCHED', 'IN_TRANSIT', 'DELIVERED'] } } }, orderBy: { shipment: { dispatchedAt: 'desc' } } });
        lines.push({ salesOrderItemId: li.id, variantId: li.variantId, requestedBaseQty: q, unitPrice: d(li.unitPrice).div(d(li.conversionFactor)), unitCost: d(shipCost?.unitCost) });
      }
      const r = await tx.salesReturn.create({
        data: { number: await this.seq.next(tx, 'SALES_RETURN'), customerId: o.customerId, salesOrderId: o.id, reason: input.reason, resolution: input.resolution ?? 'CREDIT_NOTE', customerNotes: input.customerNotes, requestedById: user.id, items: { create: lines } },
        include: { items: true },
      });
      await this.audit.log(tx, { userId: user.id, action: 'return.request', entityType: 'SalesReturn', entityId: r.id });
      return r;
    });
  }

  async authorize(userId: string, id: string, input: { approve: boolean; restockingFeePct?: number | string; internalNotes?: string }) {
    return this.prisma.run(async (tx) => {
      const r = await tx.salesReturn.findUniqueOrThrow({ where: { id } });
      assertState('return', r.status, ['REQUESTED'], 'authorize');
      await this.audit.log(tx, { userId, action: input.approve ? 'return.authorize' : 'return.reject', entityType: 'SalesReturn', entityId: id, metadata: input });
      return tx.salesReturn.update({ where: { id }, data: { status: input.approve ? 'AUTHORIZED' : 'REJECTED', authorizedById: userId, authorizedAt: new Date(), restockingFeePct: d(input.restockingFeePct), internalNotes: input.internalNotes } });
    });
  }

  /** Receive + inspect in one step. */
  async inspect(userId: string, id: string, input: { items: { itemId: string; restockQty?: number | string; damagedQty?: number | string; scrapQty?: number | string; conditionNotes?: string }[] }) {
    return this.prisma.run(async (tx) => {
      const r = await tx.salesReturn.findUnique({ where: { id }, include: { items: true, salesOrder: true } });
      if (!r) throw notFound('Return', id);
      assertState('return', r.status, ['AUTHORIZED'], 'inspect');
      let value = ZERO;
      for (const x of input.items) {
        const it = r.items.find((i) => i.id === x.itemId);
        if (!it) throw new BusinessRuleError('LINE_NOT_ON_RETURN', 'Item not on return');
        const restock = d(x.restockQty), damaged = d(x.damagedQty), scrap = d(x.scrapQty);
        const received = restock.plus(damaged).plus(scrap);
        if (received.gt(d(it.requestedBaseQty))) throw new BusinessRuleError('RETURN_QTY', 'Received more than authorized');
        const base = { warehouseId: r.salesOrder.warehouseId, variantId: it.variantId, sourceType: 'SALES_RETURN', sourceId: r.id, sourceLineId: it.id, userId, unitCost: it.unitCost };
        // Bundles come back as components
        const { parts } = await this.reservations.components(tx, it.variantId);
        const perPartCost = parts.length === 1 ? [d(it.unitCost)] : await Promise.all(parts.map(async (p) => d((await this.ledger.lockBalance(tx, r.salesOrder.warehouseId, p.variantId)).averageCost)));
        for (const [pi, p] of parts.entries()) {
          if (restock.gt(ZERO)) value = value.plus((await this.ledger.post(tx, { ...base, variantId: p.variantId, unitCost: perPartCost[pi], type: 'SALES_RETURN_RESTOCK', quantity: restock.mul(p.qtyPerUnit) })).totalCost);
          if (damaged.gt(ZERO)) value = value.plus((await this.ledger.post(tx, { ...base, variantId: p.variantId, unitCost: perPartCost[pi], type: 'SALES_RETURN_DAMAGED', bucket: 'DAMAGED', quantity: damaged.mul(p.qtyPerUnit) })).totalCost);
          if (restock.gt(ZERO)) await this.reservations.allocateBackorders(tx, r.salesOrder.warehouseId, p.variantId);
        }
        await tx.salesReturnItem.update({ where: { id: it.id }, data: { receivedBaseQty: received, restockBaseQty: restock, damagedBaseQty: damaged, scrapBaseQty: scrap, conditionNotes: x.conditionNotes, disposition: restock.gt(ZERO) ? 'RESTOCK' : damaged.gt(ZERO) ? 'DAMAGED_STOCK' : 'SCRAP' } });
        await tx.salesOrderItem.update({ where: { id: it.salesOrderItemId }, data: { returnedBaseQty: { increment: received } } });
      }
      const je = await this.posting.post(tx, {
        memo: `Return ${r.number} goods back in stock`, sourceType: 'SALES_RETURN', sourceId: r.id, userId,
        lines: [{ account: 'INVENTORY', debit: value }, { account: 'COGS', credit: value, customerId: r.customerId }],
      });
      await this.audit.log(tx, { userId, action: 'return.inspect', entityType: 'SalesReturn', entityId: id, metadata: input });
      return tx.salesReturn.update({ where: { id }, data: { status: 'INSPECTED', receivedAt: new Date(), inspectedById: userId, inspectedAt: new Date(), journalEntryId: je?.id }, include: { items: true } });
    });
  }

  async complete(user: AuthUser, id: string) {
    const result = await this.prisma.run(async (tx) => {
      const r = await tx.salesReturn.findUnique({ where: { id }, include: { items: { include: { salesOrderItem: true } }, salesOrder: true } });
      if (!r) throw notFound('Return', id);
      assertState('return', r.status, ['INSPECTED'], 'complete');
      const gross = money(sum(r.items.map((i) => d(i.receivedBaseQty).mul(d(i.unitPrice)))));
      const tax = money(sum(r.items.map((i) => d(i.receivedBaseQty).mul(d(i.unitPrice)).mul(d(i.salesOrderItem.taxRate)))));
      const fee = money(gross.mul(d(r.restockingFeePct)).div(100));
      const total = gross.plus(tax).minus(fee);
      let creditNote = null;
      if (total.gt(ZERO)) {
        creditNote = await tx.creditNote.create({ data: { number: await this.seq.next(tx, 'CREDIT_NOTE'), customerId: r.customerId, salesReturnId: r.id, reason: r.reason, subtotal: gross.minus(fee), taxAmount: tax, total, createdById: user.id } });
        const je = await this.posting.post(tx, {
          memo: `Credit note ${creditNote.number} for ${r.number}`, sourceType: 'CREDIT_NOTE', sourceId: creditNote.id, userId: user.id,
          lines: [
            { account: 'SALES_RETURNS', debit: gross, customerId: r.customerId },
            { account: 'SALES_TAX_PAYABLE', debit: tax },
            { account: 'RESTOCKING_FEES', credit: fee },
            { account: 'CUSTOMER_CREDITS', credit: total, customerId: r.customerId },
          ],
        });
        await tx.creditNote.update({ where: { id: creditNote.id }, data: { journalEntryId: je?.id } });
      }
      const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: r.salesOrderId }, include: { items: true } });
      if (o.items.every((i) => d(i.returnedBaseQty).gte(d(i.shippedBaseQty)) && d(i.shippedBaseQty).gt(0)))
        await tx.salesOrder.update({ where: { id: o.id }, data: { status: 'RETURNED', statusHistory: { create: { fromStatus: o.status, toStatus: 'RETURNED', userId: user.id } } } });
      await tx.salesReturn.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      await this.credit.refreshCache(tx, r.customerId);
      await this.audit.log(tx, { userId: user.id, action: 'return.complete', entityType: 'SalesReturn', entityId: id, metadata: { total, fee } });
      return { r, creditNote };
    });
    // Resolution
    if (result.creditNote && result.r.resolution === 'CREDIT_NOTE') {
      const open = await this.prisma.salesInvoice.findMany({ where: { customerId: result.r.customerId, status: { in: ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'] } }, orderBy: { dueDate: 'asc' } });
      let free = d(result.creditNote.total);
      for (const inv of open) {
        if (free.lte(ZERO)) break;
        const amt = Dec.min(free, d(inv.balanceDue));
        await this.billing.applyCreditNote(user.id, result.creditNote.id, inv.id, amt.toString());
        free = free.minus(amt);
      }
    }
    if (result.r.resolution === 'EXCHANGE') {
      const ex = await this.orders.create(user, {
        customerId: result.r.customerId, deliveryMethod: result.r.salesOrder.deliveryMethod, internalNotes: `Exchange for ${result.r.number}`,
        items: result.r.items.filter((i) => d(i.receivedBaseQty).gt(0)).map((i) => ({ variantId: i.variantId, quantity: i.receivedBaseQty.toString(), unitId: undefined, unitPrice: d(i.unitPrice).toFixed(2), overrideReason: `Exchange ${result.r.number}` })),
      });
      await this.prisma.salesReturn.update({ where: { id }, data: { exchangeOrderId: ex.id } });
    }
    return this.prisma.salesReturn.findUnique({ where: { id }, include: { items: true, creditNote: true } });
  }
}
