import { Injectable } from '@nestjs/common';
import { FreightAllocationMethod, PaymentMethod, Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { allocate, cost, d, Dec, money, ONE, qty, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, forbidden, notFound } from '../../common/errors';
import { dueDateFor } from '../../common/dates';
import { InventoryLedgerService } from '../inventory/ledger.service';
import { ReservationService } from '../inventory/reservation.service';
import { PostingService } from '../accounting/posting.service';
import { DEPOSIT_ACCOUNT } from '../accounting/accounts';

export interface PoLineInput { variantId: string; unitId?: string; quantity: number | string; unitCost?: number | string }
export interface PoInput { supplierId: string; warehouseId?: string; expectedDate?: string; freightAmount?: number | string; taxAmount?: number | string; notes?: string; supplierRef?: string; items: PoLineInput[] }
export interface ReceiptLineInput {
  purchaseOrderItemId: string;
  /** Quantities are in the PO line's unit. accepted + damaged + rejected = received. */
  acceptedQty: number | string; damagedQty?: number | string; rejectedQty?: number | string;
  locationId?: string; batchNumber?: string; expiryDate?: string; inspectionNotes?: string;
}
export interface ReceiptInput { items: ReceiptLineInput[]; freightAmount?: number | string; freightAllocation?: FreightAllocationMethod; carrier?: string; packingSlipRef?: string; notes?: string; receivedAt?: string }

@Injectable()
export class PurchasingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly ledger: InventoryLedgerService,
    private readonly reservations: ReservationService,
    private readonly posting: PostingService,
  ) {}

  // ------------------------------------------------------------------ POs
  private async buildLines(tx: Tx, supplierId: string, items: PoLineInput[]) {
    if (!items?.length) throw new BusinessRuleError('NO_LINES', 'Purchase order needs at least one line');
    const lines = [];
    for (const [i, it] of items.entries()) {
      const v = await tx.productVariant.findFirst({ where: { id: it.variantId, deletedAt: null }, include: { product: true, units: true } });
      if (!v) throw notFound('Product variant', it.variantId);
      if (v.product.type === 'BUNDLE') throw new BusinessRuleError('BUNDLE_NOT_PURCHASABLE', `${v.sku} is a bundle; purchase its components`);
      const unitId = it.unitId ?? v.units.find((u) => u.isDefaultPurchase)?.unitId ?? v.product.baseUnitId;
      const factor = unitId === v.product.baseUnitId ? ONE : d(v.units.find((u) => u.unitId === unitId && u.isPurchasable)?.conversionFactor);
      if (factor.isZero()) throw new BusinessRuleError('UNIT_NOT_PURCHASABLE', `Unit not purchasable for ${v.sku}`);
      let unitCost = it.unitCost !== undefined ? d(it.unitCost) : null;
      if (unitCost === null) {
        const sp = await tx.supplierProduct.findFirst({ where: { supplierId, variantId: v.id, effectiveFrom: { lte: new Date() }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] }, orderBy: { effectiveFrom: 'desc' } });
        unitCost = sp ? d(sp.unitCost).div(d(sp.conversionFactor)).mul(factor) : d(v.standardCost).mul(factor);
      }
      const q = d(it.quantity);
      if (q.lte(ZERO)) throw new BusinessRuleError('BAD_QTY', 'Quantity must be positive');
      lines.push({ variantId: v.id, unitId, conversionFactor: factor, quantity: q, unitCost: cost(unitCost), lineTotal: money(q.mul(unitCost)), baseQuantity: qty(q.mul(factor)), sortOrder: i });
    }
    return lines;
  }

  async createPO(userId: string, input: PoInput) {
    return this.prisma.run(async (tx) => {
      const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, deletedAt: null, isActive: true } });
      if (!supplier) throw notFound('Supplier', input.supplierId);
      const settings = await tx.companySettings.findFirst();
      const warehouseId = input.warehouseId ?? settings?.defaultWarehouseId;
      if (!warehouseId) throw new BusinessRuleError('NO_WAREHOUSE', 'No warehouse given and no default configured');
      const lines = await this.buildLines(tx, supplier.id, input.items);
      const subtotal = money(sum(lines.map((l) => l.lineTotal)));
      const freight = money(d(input.freightAmount)), tax = money(d(input.taxAmount));
      const po = await tx.purchaseOrder.create({
        data: {
          number: await this.seq.next(tx, 'PURCHASE_ORDER'), supplierId: supplier.id, warehouseId, createdById: userId,
          expectedDate: input.expectedDate ? new Date(input.expectedDate) : null, notes: input.notes, supplierRef: input.supplierRef,
          subtotal, freightAmount: freight, taxAmount: tax, total: subtotal.plus(freight).plus(tax), items: { create: lines },
        },
        include: { items: true },
      });
      await this.audit.log(tx, { userId, action: 'po.create', entityType: 'PurchaseOrder', entityId: po.id, after: po });
      return po;
    });
  }

  async updatePO(userId: string, id: string, input: PoInput) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id } });
      if (!po) throw notFound('Purchase order', id);
      assertState('purchase order', po.status, ['DRAFT'], 'edit');
      const lines = await this.buildLines(tx, po.supplierId, input.items);
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
      const subtotal = money(sum(lines.map((l) => l.lineTotal)));
      const freight = money(d(input.freightAmount ?? po.freightAmount)), tax = money(d(input.taxAmount ?? po.taxAmount));
      const updated = await tx.purchaseOrder.update({
        where: { id }, data: { subtotal, freightAmount: freight, taxAmount: tax, total: subtotal.plus(freight).plus(tax), notes: input.notes, expectedDate: input.expectedDate ? new Date(input.expectedDate) : po.expectedDate, items: { create: lines } },
        include: { items: true },
      });
      await this.audit.log(tx, { userId, action: 'po.update', entityType: 'PurchaseOrder', entityId: id, before: po, after: updated });
      return updated;
    });
  }

  /** Submit: auto-approves when under the company threshold and the user has authority. */
  async submitPO(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
      assertState('purchase order', po.status, ['DRAFT'], 'submit');
      const settings = await tx.companySettings.findFirst();
      const threshold = settings?.requirePoApprovalAbove;
      const needsApproval = threshold == null ? true : d(po.total).gt(d(threshold));
      if (!needsApproval) return this.approveInTx(tx, userId, po.id, true);
      const r = await tx.purchaseOrder.update({ where: { id }, data: { status: 'PENDING_APPROVAL', submittedAt: new Date() } });
      await this.audit.log(tx, { userId, action: 'po.submit', entityType: 'PurchaseOrder', entityId: id });
      return r;
    });
  }

  async approvePO(userId: string, id: string) {
    return this.prisma.run((tx) => this.approveInTx(tx, userId, id, false));
  }

  private async approveInTx(tx: Tx, userId: string, id: string, auto: boolean) {
    const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
    assertState('purchase order', po.status, auto ? ['DRAFT'] : ['PENDING_APPROVAL'], 'approve');
    if (!auto) {
      const emp = await tx.employee.findUnique({ where: { userId } });
      if (emp?.poApprovalLimit != null && d(po.total).gt(d(emp.poApprovalLimit)))
        throw forbidden(`PO total ${po.total} exceeds your approval limit of ${emp.poApprovalLimit}`);
      if (po.createdById === userId) throw new BusinessRuleError('SELF_APPROVAL', 'You cannot approve a purchase order you created');
    }
    for (const it of po.items) await this.ledger.changeIncoming(tx, po.warehouseId, it.variantId, it.baseQuantity);
    const r = await tx.purchaseOrder.update({ where: { id }, data: { status: 'APPROVED', approvedById: userId, approvedAt: new Date(), submittedAt: po.submittedAt ?? new Date() } });
    await this.audit.log(tx, { userId, action: auto ? 'po.auto_approve' : 'po.approve', entityType: 'PurchaseOrder', entityId: id });
    return r;
  }

  async rejectPO(userId: string, id: string, reason: string) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
      assertState('purchase order', po.status, ['PENDING_APPROVAL'], 'reject');
      await this.audit.log(tx, { userId, action: 'po.reject', entityType: 'PurchaseOrder', entityId: id, metadata: { reason } });
      return tx.purchaseOrder.update({ where: { id }, data: { status: 'DRAFT', rejectedReason: reason } });
    });
  }

  async markSent(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
      assertState('purchase order', po.status, ['APPROVED'], 'send');
      await this.audit.log(tx, { userId, action: 'po.send', entityType: 'PurchaseOrder', entityId: id });
      return tx.purchaseOrder.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
    });
  }

  async cancelPO(userId: string, id: string, reason?: string) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
      assertState('purchase order', po.status, ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED'], 'cancel');
      if (['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        for (const it of po.items) {
          const open = d(it.baseQuantity).minus(d(it.receivedBaseQty));
          if (open.gt(ZERO)) await this.ledger.changeIncoming(tx, po.warehouseId, it.variantId, open.neg());
        }
      }
      await this.audit.log(tx, { userId, action: 'po.cancel', entityType: 'PurchaseOrder', entityId: id, metadata: { reason } });
      return tx.purchaseOrder.update({ where: { id }, data: { status: po.status === 'PARTIALLY_RECEIVED' ? 'CLOSED' : 'CANCELLED', cancelledAt: new Date(), closedAt: new Date() } });
    });
  }

  // ------------------------------------------------------------ receiving
  /**
   * Receive goods against a PO. Only ACCEPTED quantity enters sellable stock.
   * Damaged/rejected quantities are recorded for supplier claims and do not
   * increase inventory. Freight is allocated across accepted lines and, when
   * capitalised, raises the landed unit cost used for the weighted average.
   */
  async receive(userId: string, poId: string, input: ReceiptInput) {
    return this.prisma.run(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { items: { include: { variant: { include: { product: true } } } } } });
      if (!po) throw notFound('Purchase order', poId);
      assertState('purchase order', po.status, ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'], 'receive');
      if (!input.items?.length) throw new BusinessRuleError('NO_LINES', 'Nothing to receive');
      const settings = await tx.companySettings.findFirst();
      const capitalize = settings?.capitalizeInboundFreight ?? true;
      const method = input.freightAllocation ?? settings?.freightAllocationMethod ?? 'BY_VALUE';

      const lines = input.items.map((r) => {
        const it = po.items.find((x) => x.id === r.purchaseOrderItemId);
        if (!it) throw new BusinessRuleError('LINE_NOT_ON_PO', `Line ${r.purchaseOrderItemId} is not on ${po.number}`);
        const f = d(it.conversionFactor);
        const accepted = qty(d(r.acceptedQty).mul(f)), damaged = qty(d(r.damagedQty).mul(f)), rejected = qty(d(r.rejectedQty).mul(f));
        if ([accepted, damaged, rejected].some((x) => x.isNegative())) throw new BusinessRuleError('BAD_QTY', 'Quantities cannot be negative');
        const remaining = d(it.baseQuantity).minus(d(it.receivedBaseQty));
        if (accepted.gt(remaining)) throw new BusinessRuleError('OVER_RECEIPT', `Accepting ${accepted} of ${it.variant.sku} exceeds the ${remaining} still open on the PO`);
        if (it.variant.product.trackBatches && accepted.gt(ZERO) && !r.batchNumber) throw new BusinessRuleError('BATCH_REQUIRED', `${it.variant.sku} requires a batch/lot number`);
        if (it.variant.product.trackExpiry && accepted.gt(ZERO) && !r.expiryDate) throw new BusinessRuleError('EXPIRY_REQUIRED', `${it.variant.sku} requires an expiry date`);
        return { r, it, accepted, damaged, rejected, baseCost: cost(d(it.unitCost).div(f)) };
      });

      const freight = money(d(input.freightAmount));
      const weights = lines.map((l) => method === 'BY_QUANTITY' ? l.accepted : method === 'BY_WEIGHT' ? l.accepted.mul(d(l.it.variant.weightKg ?? 0)) : l.accepted.mul(l.baseCost));
      const freightParts = allocate(freight, weights, 2);

      const receipt = await tx.goodsReceipt.create({
        data: {
          number: await this.seq.next(tx, 'GOODS_RECEIPT'), purchaseOrderId: po.id, supplierId: po.supplierId, warehouseId: po.warehouseId,
          status: 'POSTED', receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(), freightAmount: freight, freightAllocation: method,
          freightCapitalized: capitalize, carrier: input.carrier, packingSlipRef: input.packingSlipRef, notes: input.notes,
          receivedById: userId, inspectedById: userId, inspectedAt: new Date(), postedAt: new Date(),
        },
      });

      let inventoryDebit = ZERO, goodsValue = ZERO;
      for (const [i, l] of lines.entries()) {
        const freightPerUnit = l.accepted.gt(ZERO) && capitalize ? cost(freightParts[i].div(l.accepted)) : ZERO;
        const landed = l.baseCost.plus(freightPerUnit);
        let batchId: string | null = null;
        if (l.r.batchNumber) {
          const b = await tx.inventoryBatch.upsert({
            where: { variantId_batchNumber: { variantId: l.it.variantId, batchNumber: l.r.batchNumber } },
            create: { variantId: l.it.variantId, batchNumber: l.r.batchNumber, expiryDate: l.r.expiryDate ? new Date(l.r.expiryDate) : null },
            update: {},
          });
          batchId = b.id;
        }
        const gri = await tx.goodsReceiptItem.create({
          data: {
            goodsReceiptId: receipt.id, purchaseOrderItemId: l.it.id, variantId: l.it.variantId, locationId: l.r.locationId, batchNumber: l.r.batchNumber,
            expiryDate: l.r.expiryDate ? new Date(l.r.expiryDate) : null, receivedBaseQty: l.accepted.plus(l.damaged).plus(l.rejected),
            acceptedBaseQty: l.accepted, damagedBaseQty: l.damaged, rejectedBaseQty: l.rejected, unitCost: l.baseCost,
            freightPerUnit, landedUnitCost: landed, inspectionNotes: l.r.inspectionNotes,
          },
        });
        if (l.accepted.gt(ZERO)) {
          await this.ledger.post(tx, {
            warehouseId: po.warehouseId, variantId: l.it.variantId, type: 'PURCHASE_RECEIPT', quantity: l.accepted, unitCost: landed,
            locationId: l.r.locationId ?? null, batchId, sourceType: 'GOODS_RECEIPT', sourceId: receipt.id, sourceLineId: gri.id, userId,
          });
          await this.ledger.changeIncoming(tx, po.warehouseId, l.it.variantId, l.accepted.neg());
          goodsValue = goodsValue.plus(money(l.accepted.mul(l.baseCost)));
          inventoryDebit = inventoryDebit.plus(money(l.accepted.mul(l.baseCost))).plus(capitalize ? freightParts[i] : ZERO);
        }
        await tx.purchaseOrderItem.update({
          where: { id: l.it.id },
          data: { receivedBaseQty: { increment: l.accepted }, damagedBaseQty: { increment: l.damaged }, rejectedBaseQty: { increment: l.rejected } },
        });
        if (l.accepted.gt(ZERO)) await this.reservations.allocateBackorders(tx, po.warehouseId, l.it.variantId);
      }

      // GL: Dr Inventory (landed) [+ Dr Freight-In if expensed]; Cr GRNI (goods + freight accrual)
      const je = await this.posting.post(tx, {
        memo: `Goods receipt ${receipt.number} for ${po.number}`, sourceType: 'GOODS_RECEIPT', sourceId: receipt.id, userId,
        lines: [
          { account: 'INVENTORY', debit: inventoryDebit },
          { account: 'FREIGHT_IN', debit: capitalize ? ZERO : freight },
          { account: 'GRNI', credit: goodsValue.plus(freight), supplierId: po.supplierId },
        ],
      });
      await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { journalEntryId: je?.id } });

      const refreshed = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
      const complete = refreshed.every((x) => d(x.receivedBaseQty).gte(d(x.baseQuantity)));
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED' } });
      await this.audit.log(tx, { userId, action: 'po.receive', entityType: 'GoodsReceipt', entityId: receipt.id, metadata: { po: po.number, complete } });
      return tx.goodsReceipt.findUnique({ where: { id: receipt.id }, include: { items: true } });
    }, { timeout: 60_000 });
  }

  // ------------------------------------------------------- supplier bills
  /**
   * Enter a supplier invoice. Matched to a PO it clears GRNI at the received
   * value and books any price difference to Purchase Price Variance.
   */
  async createSupplierInvoice(userId: string, input: { supplierId: string; supplierInvoiceNo: string; purchaseOrderId?: string; invoiceDate: string; dueDate?: string; subtotal: number | string; freightAmount?: number | string; taxAmount?: number | string; notes?: string; fileId?: string }) {
    return this.prisma.run(async (tx) => {
      const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: input.supplierId } });
      const subtotal = money(d(input.subtotal)), freight = money(d(input.freightAmount)), tax = money(d(input.taxAmount));
      const total = subtotal.plus(freight).plus(tax);
      const invDate = new Date(input.invoiceDate);
      let grniClear = subtotal.plus(freight);
      if (input.purchaseOrderId) {
        // GRNI accrued for this PO minus GRNI already cleared by earlier bills
        const [r] = await tx.$queryRaw<{ accrued: Dec | null }[]>`
          SELECT SUM(jl.credit - jl.debit) AS accrued FROM journal_lines jl JOIN journal_entries je ON je.id = jl."journalEntryId"
          JOIN financial_accounts a ON a.id = jl."accountId" AND a."systemKey" = 'GRNI'
          WHERE (je."sourceType" = 'GOODS_RECEIPT' AND je."sourceId" IN (SELECT id FROM goods_receipts WHERE "purchaseOrderId" = ${input.purchaseOrderId}::uuid))
             OR (je."sourceType" = 'SUPPLIER_INVOICE' AND je."sourceId" IN (SELECT id FROM supplier_invoices WHERE "purchaseOrderId" = ${input.purchaseOrderId}::uuid))`;
        const open = money(d(r?.accrued));
        if (open.gt(ZERO)) grniClear = Dec.min(open, subtotal.plus(freight));
      }
      const variance = subtotal.plus(freight).minus(grniClear);
      const inv = await tx.supplierInvoice.create({
        data: {
          number: await this.seq.next(tx, 'SUPPLIER_INVOICE'), supplierInvoiceNo: input.supplierInvoiceNo, supplierId: supplier.id, purchaseOrderId: input.purchaseOrderId,
          status: 'OPEN', invoiceDate: invDate, dueDate: input.dueDate ? new Date(input.dueDate) : dueDateFor(supplier.paymentTerms, invDate),
          subtotal, freightAmount: freight, taxAmount: tax, total, balanceDue: total, notes: input.notes, fileId: input.fileId,
        },
      });
      const je = await this.posting.post(tx, {
        date: invDate, memo: `Supplier bill ${input.supplierInvoiceNo} (${supplier.name})`, sourceType: 'SUPPLIER_INVOICE', sourceId: inv.id, userId,
        lines: [
          { account: 'GRNI', debit: grniClear, supplierId: supplier.id },
          // no PO → treat as purchase variance/expense; with PO → price difference
          { account: 'PURCHASE_VARIANCE', debit: variance, supplierId: supplier.id },
          { account: 'OPERATING_EXPENSES', debit: tax, description: 'Non-recoverable purchase tax' },
          { account: 'AP', credit: total, supplierId: supplier.id },
        ],
      });
      await tx.supplierInvoice.update({ where: { id: inv.id }, data: { journalEntryId: je?.id } });
      await tx.supplier.update({ where: { id: supplier.id }, data: { apBalance: { increment: total } } });
      await this.audit.log(tx, { userId, action: 'supplier_invoice.create', entityType: 'SupplierInvoice', entityId: inv.id, after: inv });
      return inv;
    });
  }

  async paySupplier(userId: string, input: { supplierId: string; method: PaymentMethod; amount: number | string; paidAt?: string; reference?: string; notes?: string; allocations: { supplierInvoiceId: string; amount: number | string }[] }) {
    return this.prisma.run(async (tx) => {
      const amount = money(d(input.amount));
      const allocTotal = money(sum(input.allocations.map((a) => d(a.amount))));
      if (allocTotal.gt(amount)) throw new BusinessRuleError('OVER_ALLOCATED', 'Allocations exceed payment amount');
      const pay = await tx.supplierPayment.create({
        data: { number: await this.seq.next(tx, 'SUPPLIER_PAYMENT'), supplierId: input.supplierId, method: input.method, amount, paidAt: input.paidAt ? new Date(input.paidAt) : new Date(), reference: input.reference, notes: input.notes, createdById: userId },
      });
      for (const a of input.allocations) {
        const inv = await tx.supplierInvoice.findFirstOrThrow({ where: { id: a.supplierInvoiceId, supplierId: input.supplierId } });
        const amt = money(d(a.amount));
        if (amt.gt(d(inv.balanceDue))) throw new BusinessRuleError('OVERPAY_INVOICE', `Payment exceeds balance of bill ${inv.supplierInvoiceNo}`);
        const bal = d(inv.balanceDue).minus(amt);
        await tx.supplierPaymentAllocation.create({ data: { supplierPaymentId: pay.id, supplierInvoiceId: inv.id, amount: amt } });
        await tx.supplierInvoice.update({ where: { id: inv.id }, data: { amountPaid: { increment: amt }, balanceDue: bal, status: bal.isZero() ? 'PAID' : 'PARTIALLY_PAID' } });
      }
      const je = await this.posting.post(tx, {
        memo: `Supplier payment ${pay.number}`, sourceType: 'SUPPLIER_PAYMENT', sourceId: pay.id, userId,
        lines: [
          { account: 'AP', debit: amount, supplierId: input.supplierId },
          { account: input.method === 'CASH' ? 'CASH' : 'BANK', credit: amount },
        ],
      });
      await tx.supplierPayment.update({ where: { id: pay.id }, data: { journalEntryId: je?.id } });
      await tx.supplier.update({ where: { id: input.supplierId }, data: { apBalance: { decrement: amount } } });
      await this.audit.log(tx, { userId, action: 'supplier_payment.create', entityType: 'SupplierPayment', entityId: pay.id, after: { amount, allocations: input.allocations } });
      return pay;
    });
  }

  // ------------------------------------------------------ purchase returns
  /** Ship goods back to a supplier at current average cost; books a supplier credit. */
  async purchaseReturn(userId: string, input: { supplierId: string; purchaseOrderId?: string; warehouseId?: string; reason?: string; fromDamaged?: boolean; items: { variantId: string; baseQuantity: number | string; purchaseOrderItemId?: string; reason?: string }[] }) {
    return this.prisma.run(async (tx) => {
      const settings = await tx.companySettings.findFirst();
      const warehouseId = input.warehouseId ?? settings?.defaultWarehouseId!;
      const ret = await tx.purchaseReturn.create({
        data: { number: await this.seq.next(tx, 'PURCHASE_RETURN'), supplierId: input.supplierId, purchaseOrderId: input.purchaseOrderId, warehouseId, reason: input.reason, fromDamaged: !!input.fromDamaged, status: 'SHIPPED', shippedAt: new Date(), createdById: userId },
      });
      let total = ZERO;
      for (const it of input.items) {
        const q = d(it.baseQuantity);
        const mv = await this.ledger.post(tx, { warehouseId, variantId: it.variantId, type: 'PURCHASE_RETURN', quantity: q.neg(), bucket: input.fromDamaged ? 'DAMAGED' : 'ON_HAND', sourceType: 'PURCHASE_RETURN', sourceId: ret.id, userId, reason: it.reason });
        await tx.purchaseReturnItem.create({ data: { purchaseReturnId: ret.id, variantId: it.variantId, purchaseOrderItemId: it.purchaseOrderItemId, baseQuantity: q, unitCost: mv.unitCost, reason: it.reason } });
        if (it.purchaseOrderItemId) await tx.purchaseOrderItem.update({ where: { id: it.purchaseOrderItemId }, data: { returnedBaseQty: { increment: q } } });
        total = total.plus(mv.totalCost.abs());
      }
      const je = await this.posting.post(tx, {
        memo: `Purchase return ${ret.number}`, sourceType: 'PURCHASE_RETURN', sourceId: ret.id, userId,
        lines: [{ account: 'SUPPLIER_CREDITS', debit: total, supplierId: input.supplierId }, { account: 'INVENTORY', credit: total }],
      });
      await this.audit.log(tx, { userId, action: 'purchase_return.create', entityType: 'PurchaseReturn', entityId: ret.id, after: { total } });
      return tx.purchaseReturn.update({ where: { id: ret.id }, data: { totalAmount: total, journalEntryId: je?.id }, include: { items: true } });
    });
  }
}
