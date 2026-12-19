import { Injectable } from '@nestjs/common';
import { DeliveryMethod, OrderChannel, PaymentTermsType, Prisma, SalesOrderStatus } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, can } from '../../common/auth/decorators';
import { d, Dec, money, ONE, price, qty, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, forbidden, notFound } from '../../common/errors';
import { PricingService } from '../pricing/pricing.service';
import { CreditService } from '../customers/credit.service';
import { ReservationService } from '../inventory/reservation.service';

export interface OrderLineInput {
  variantId: string;
  unitId?: string;
  quantity: number | string;
  /** Manual override (employees with pricing.override only). */
  unitPrice?: number | string;
  overrideReason?: string;
}
export interface OrderInput {
  customerId: string;
  warehouseId?: string;
  channel?: OrderChannel;
  items: OrderLineInput[];
  deliveryMethod?: DeliveryMethod;
  billingAddressId?: string;
  shippingAddressId?: string;
  shippingAmount?: number | string;
  paymentTerms?: PaymentTermsType;
  customerPo?: string;
  requestedDate?: string;
  notes?: string;
  internalNotes?: string;
  allowBackorder?: boolean;
  discountCode?: string;
}

const addrSnap = (a: { line1: string; line2: string | null; city: string; state: string; postalCode: string; country: string; attention: string | null; phone: string | null } | null | undefined) =>
  a ? { attention: a.attention, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postalCode, country: a.country, phone: a.phone } : {};

export const EDITABLE: SalesOrderStatus[] = ['DRAFT'];
export const CANCELLABLE: SalesOrderStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED'];

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
    private readonly credit: CreditService,
    private readonly reservations: ReservationService,
  ) {}

  /** Customers may only touch their own orders; sales reps only their assigned customers (unless customer.view_all). */
  async assertAccess(user: AuthUser, customerId: string, tx: Tx | PrismaService = this.prisma) {
    if (user.type === 'CUSTOMER') {
      if (user.customerId !== customerId) throw forbidden('Not your account');
      return;
    }
    if (user.roles.includes('SALES_REP') && !can(user, 'customer.view_all')) {
      const c = await tx.customer.findUnique({ where: { id: customerId }, select: { salesRepId: true } });
      if (c?.salesRepId !== user.employeeId) throw forbidden('Customer is not assigned to you');
    }
  }

  // ---------------------------------------------------------------- build
  private async buildOrder(tx: Tx, user: AuthUser, input: OrderInput) {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, deletedAt: null },
      include: { addresses: { where: { deletedAt: null } }, taxRate: true },
    });
    if (!customer) throw notFound('Customer', input.customerId);
    if (customer.status !== 'ACTIVE') throw new BusinessRuleError('CUSTOMER_NOT_ACTIVE', `Customer account is ${customer.status}`);
    if (!input.items?.length) throw new BusinessRuleError('NO_LINES', 'Order needs at least one line');

    const settings = await tx.companySettings.findFirst();
    const defaultTax = await tx.taxRate.findFirst({ where: { isDefault: true, isActive: true } });
    const taxRate = customer.taxExempt ? null : customer.taxRate ?? defaultTax;
    const emp = user.employeeId ? await tx.employee.findUnique({ where: { id: user.employeeId } }) : null;

    if (input.paymentTerms && input.paymentTerms !== customer.paymentTerms && !can(user, 'customer.credit'))
      throw forbidden('Changing payment terms on an order requires customer.credit');

    const pick = (type: 'BILLING' | 'SHIPPING', id?: string) => {
      const list = customer.addresses.filter((a) => a.type === type);
      const a = id ? list.find((x) => x.id === id) : list.find((x) => x.isDefault) ?? list[0];
      if (id && !a) throw new BusinessRuleError('ADDRESS_NOT_FOUND', `${type.toLowerCase()} address not on this customer`);
      return a;
    };

    let overrideNeedsApproval = false;
    const lines: Prisma.SalesOrderItemCreateWithoutSalesOrderInput[] = [];
    for (const [i, li] of input.items.entries()) {
      const quantity = d(li.quantity);
      if (quantity.lte(ZERO)) throw new BusinessRuleError('BAD_QTY', 'Quantity must be positive');
      const variant = await tx.productVariant.findFirst({ where: { id: li.variantId, deletedAt: null, isActive: true }, include: { product: true } });
      if (!variant || variant.product.status !== 'ACTIVE') throw new BusinessRuleError('PRODUCT_UNAVAILABLE', `Product ${li.variantId} is not available for sale`);
      const quote = await this.pricing.resolve({ customerId: customer.id, variantId: variant.id, unitId: li.unitId, quantity }, tx);
      if (quote.baseQuantity.lt(quote.minOrderBaseQty))
        throw new BusinessRuleError('BELOW_MOQ', `${variant.sku}: minimum order quantity is ${quote.minOrderBaseQty} base units`, { sku: variant.sku, minOrderBaseQty: quote.minOrderBaseQty.toString() });
      if (variant.orderMultiple && !quote.baseQuantity.mod(d(variant.orderMultiple)).isZero())
        throw new BusinessRuleError('ORDER_MULTIPLE', `${variant.sku} must be ordered in multiples of ${variant.orderMultiple}`);

      let unitPrice = quote.unitPrice;
      let overridden = false;
      if (li.unitPrice !== undefined && !d(li.unitPrice).equals(quote.unitPrice)) {
        if (user.type === 'CUSTOMER' || !can(user, 'pricing.override')) throw forbidden('You are not allowed to override prices');
        const v = this.pricing.validateOverride(quote.unitPrice, d(li.unitPrice), emp?.priceOverrideMaxPct, li.overrideReason);
        overrideNeedsApproval ||= v.requiresApproval;
        unitPrice = price(d(li.unitPrice));
        overridden = true;
      }
      const lineTotal = money(quantity.mul(unitPrice));
      const lineRate = variant.product.taxable && taxRate ? d(taxRate.rate) : ZERO;
      lines.push({
        variant: { connect: { id: variant.id } }, sku: variant.sku,
        description: variant.name ? `${variant.product.name} — ${variant.name}` : variant.product.name,
        unit: { connect: { id: quote.unitId } }, conversionFactor: quote.conversionFactor, quantity, baseQuantity: quote.baseQuantity,
        listUnitPrice: quote.listUnitPrice, unitPrice, priceSource: overridden ? 'MANUAL_OVERRIDE' : quote.source, priceRuleId: quote.ruleId,
        isPriceOverridden: overridden, overrideById: overridden ? user.id : null, overrideReason: overridden ? li.overrideReason : null,
        discountPercent: quote.discountPercent, discountAmount: money(quote.listUnitPrice.minus(unitPrice).mul(quantity).clampedTo(0, Infinity)),
        tax: lineRate.gt(ZERO) && taxRate ? { connect: { id: taxRate.id } } : undefined, taxRate: lineRate, taxAmount: money(lineTotal.mul(lineRate)),
        lineTotal, sortOrder: i,
      });
    }

    // Order-level discount code
    let discountAmount = ZERO;
    const subtotal = money(sum(lines.map((l) => d(l.lineTotal as Dec))));
    if (input.discountCode) {
      const disc = await tx.discount.findFirst({ where: { code: input.discountCode, isActive: true, scope: 'ORDER', OR: [{ customerId: null }, { customerId: customer.id }] } });
      const now = new Date();
      if (!disc || (disc.startsAt && disc.startsAt > now) || (disc.endsAt && disc.endsAt < now) || (disc.usageLimit && disc.usageCount >= disc.usageLimit))
        throw new BusinessRuleError('INVALID_DISCOUNT', 'Discount code is not valid');
      if (disc.minOrderAmount && subtotal.lt(d(disc.minOrderAmount))) throw new BusinessRuleError('DISCOUNT_MIN_NOT_MET', `Minimum order of $${disc.minOrderAmount} required`);
      discountAmount = money(disc.type === 'PERCENTAGE' ? subtotal.mul(d(disc.value)).div(100) : Dec.min(subtotal, d(disc.value)));
    }
    // Spread order discount into line tax base proportionally
    const taxBefore = sum(lines.map((l) => d(l.taxAmount as Dec)));
    const taxAmount = subtotal.isZero() ? ZERO : money(taxBefore.mul(ONE.minus(discountAmount.div(subtotal))));
    const shipping = money(d(input.shippingAmount));
    const total = subtotal.minus(discountAmount).plus(shipping).plus(taxAmount);

    return {
      customer, settings, overrideNeedsApproval, lines,
      header: {
        customerId: customer.id, warehouseId: input.warehouseId ?? settings?.defaultWarehouseId,
        channel: input.channel ?? (user.type === 'CUSTOMER' ? 'ONLINE' : 'MANUAL'),
        paymentTerms: input.paymentTerms ?? customer.paymentTerms, deliveryMethod: input.deliveryMethod ?? 'LOCAL_DELIVERY',
        billingAddress: addrSnap(pick('BILLING', input.billingAddressId)), shippingAddress: addrSnap(pick('SHIPPING', input.shippingAddressId)),
        subtotal, discountAmount, shippingAmount: shipping, taxAmount, total,
        customerPo: input.customerPo, requestedDate: input.requestedDate ? new Date(input.requestedDate) : null, notes: input.notes,
        internalNotes: user.type === 'CUSTOMER' ? undefined : input.internalNotes,
        allowBackorder: input.allowBackorder ?? settings?.allowBackorders ?? true,
        salesRepId: customer.salesRepId,
      },
    };
  }

  async create(user: AuthUser, input: OrderInput) {
    await this.assertAccess(user, input.customerId);
    return this.prisma.run(async (tx) => {
      const b = await this.buildOrder(tx, user, input);
      if (!b.header.warehouseId) throw new BusinessRuleError('NO_WAREHOUSE', 'No default warehouse configured');
      const order = await tx.salesOrder.create({
        data: {
          ...b.header, warehouseId: b.header.warehouseId, number: await this.seq.next(tx, 'SALES_ORDER'), createdById: user.id,
          items: { create: b.lines }, statusHistory: { create: { toStatus: 'DRAFT', userId: user.id } },
        },
        include: { items: true },
      });
      await this.audit.log(tx, { userId: user.id, action: 'order.create', entityType: 'SalesOrder', entityId: order.id, after: { number: order.number, total: order.total } });
      return order;
    });
  }

  async update(user: AuthUser, id: string, input: OrderInput) {
    return this.prisma.run(async (tx) => {
      const existing = await tx.salesOrder.findUnique({ where: { id } });
      if (!existing) throw notFound('Sales order', id);
      await this.assertAccess(user, existing.customerId, tx);
      assertState('order', existing.status, EDITABLE, 'edit');
      const b = await this.buildOrder(tx, user, { ...input, customerId: existing.customerId });
      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: id } });
      const order = await tx.salesOrder.update({
        where: { id }, data: { ...b.header, warehouseId: b.header.warehouseId ?? existing.warehouseId, items: { create: b.lines } }, include: { items: true },
      });
      await this.audit.log(tx, { userId: user.id, action: 'order.update', entityType: 'SalesOrder', entityId: id, before: { total: existing.total }, after: { total: order.total } });
      return order;
    });
  }

  // ------------------------------------------------------------- workflow
  private async setStatus(tx: Tx, id: string, from: SalesOrderStatus, to: SalesOrderStatus, userId: string | null, note?: string, extra: Prisma.SalesOrderUpdateInput = {}) {
    await tx.salesOrderStatusHistory.create({ data: { salesOrderId: id, fromStatus: from, toStatus: to, userId, note } });
    return tx.salesOrder.update({ where: { id }, data: { status: to, ...extra }, include: { items: true } });
  }

  /** Submit a draft: routes to Pending Approval (credit, override, threshold) or straight to Confirmed. */
  async submit(user: AuthUser, id: string) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUnique({ where: { id }, include: { items: true } });
      if (!o) throw notFound('Sales order', id);
      await this.assertAccess(user, o.customerId, tx);
      assertState('order', o.status, ['DRAFT'], 'submit');
      const reasons: string[] = [];
      if (o.paymentTerms !== 'PREPAID') {
        const c = await this.credit.check(o.customerId, d(o.total), tx, o.id);
        reasons.push(...c.reasons);
      }
      if (o.items.some((i) => i.isPriceOverridden)) {
        const emp = user.employeeId ? await tx.employee.findUnique({ where: { id: user.employeeId } }) : null;
        for (const i of o.items.filter((x) => x.isPriceOverridden)) {
          const list = await this.pricing.resolve({ customerId: o.customerId, variantId: i.variantId, unitId: i.unitId, quantity: i.quantity }, tx);
          if (this.pricing.validateOverride(list.unitPrice, d(i.unitPrice), emp?.priceOverrideMaxPct, i.overrideReason ?? 'n/a').requiresApproval) { reasons.push('PRICE_OVERRIDE'); break; }
        }
      }
      const settings = await tx.companySettings.findFirst();
      if (settings?.requireOrderApprovalAbove != null && d(o.total).gt(d(settings.requireOrderApprovalAbove))) reasons.push('AMOUNT_THRESHOLD');

      if (reasons.length) {
        await this.audit.log(tx, { userId: user.id, action: 'order.submit', entityType: 'SalesOrder', entityId: id, metadata: { reasons } });
        return this.setStatus(tx, id, o.status, 'PENDING_APPROVAL', user.id, reasons.join(', '), { approvalRequired: true, approvalReason: reasons.join(',') });
      }
      return this.confirmInTx(tx, user.id, id);
    }, { timeout: 60_000 });
  }

  async approve(user: AuthUser, id: string, note?: string) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUniqueOrThrow({ where: { id } });
      assertState('order', o.status, ['PENDING_APPROVAL'], 'approve');
      if (o.approvalReason?.includes('CREDIT') && !can(user, 'customer.credit') && !can(user, 'order.approve'))
        throw forbidden('Credit approval requires customer.credit');
      await tx.salesOrder.update({ where: { id }, data: { approvedById: user.id, approvedAt: new Date() } });
      await this.audit.log(tx, { userId: user.id, action: 'order.approve', entityType: 'SalesOrder', entityId: id, metadata: { reason: o.approvalReason, note } });
      return this.confirmInTx(tx, user.id, id, note);
    }, { timeout: 60_000 });
  }

  async reject(user: AuthUser, id: string, reason: string) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUniqueOrThrow({ where: { id } });
      assertState('order', o.status, ['PENDING_APPROVAL'], 'reject');
      await this.audit.log(tx, { userId: user.id, action: 'order.reject', entityType: 'SalesOrder', entityId: id, metadata: { reason } });
      return this.setStatus(tx, id, o.status, 'DRAFT', user.id, `Rejected: ${reason}`);
    });
  }

  /** Confirm = reserve stock; whatever can't be reserved is backordered (or rejected if backorders are off). */
  async confirmInTx(tx: Tx, userId: string, id: string, note?: string) {
    const o = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
    for (const it of o.items) {
      const got = await this.reservations.reserveLine(tx, { warehouseId: o.warehouseId, salesOrderId: o.id, itemId: it.id, variantId: it.variantId, wanted: it.baseQuantity });
      const back = qty(d(it.baseQuantity).minus(got));
      if (back.gt(ZERO) && !o.allowBackorder)
        throw new BusinessRuleError('INSUFFICIENT_STOCK', `Only ${got} of ${it.baseQuantity} available for ${it.sku} and backorders are not allowed`, { sku: it.sku, available: got.toString() });
      await tx.salesOrderItem.update({ where: { id: it.id }, data: { reservedBaseQty: got, backorderedBaseQty: back } });
    }
    const r = await this.setStatus(tx, id, o.status, 'CONFIRMED', userId, note, { confirmedAt: new Date() });
    await this.audit.log(tx, { userId, action: 'order.confirm', entityType: 'SalesOrder', entityId: id });
    return r;
  }

  /** Cancel the unshipped remainder. A partially shipped order closes as SHIPPED. */
  async cancel(user: AuthUser, id: string, reason: string) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUnique({ where: { id }, include: { items: true, shipments: true } });
      if (!o) throw notFound('Sales order', id);
      await this.assertAccess(user, o.customerId, tx);
      if (user.type === 'CUSTOMER') assertState('order', o.status, ['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'], 'cancel');
      assertState('order', o.status, CANCELLABLE, 'cancel');
      for (const s of o.shipments.filter((x) => ['PENDING', 'PICKING', 'PACKED'].includes(x.status)))
        await tx.shipment.update({ where: { id: s.id }, data: { status: 'CANCELLED' } });
      for (const it of o.items) {
        await this.reservations.releaseLine(tx, it.id);
        const remaining = d(it.baseQuantity).minus(d(it.shippedBaseQty));
        await tx.salesOrderItem.update({ where: { id: it.id }, data: { cancelledBaseQty: remaining, backorderedBaseQty: 0 } });
      }
      const anyShipped = o.items.some((i) => d(i.shippedBaseQty).gt(ZERO));
      await this.audit.log(tx, { userId: user.id, action: 'order.cancel', entityType: 'SalesOrder', entityId: id, metadata: { reason, partial: anyShipped } });
      return this.setStatus(tx, id, o.status, anyShipped ? 'SHIPPED' : 'CANCELED', user.id, reason, { cancelledAt: new Date(), cancelReason: reason });
    });
  }

  /** Recompute order status from shipment progress. */
  async refreshFulfilmentStatus(tx: Tx, orderId: string, userId: string | null) {
    const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, shipments: true } });
    if (['CANCELED', 'RETURNED', 'DRAFT', 'PENDING_APPROVAL'].includes(o.status)) return o;
    const fully = o.items.every((i) => d(i.shippedBaseQty).plus(d(i.cancelledBaseQty)).gte(d(i.baseQuantity)));
    const anyShipped = o.items.some((i) => d(i.shippedBaseQty).gt(ZERO));
    const live = o.shipments.filter((s) => s.status !== 'CANCELLED');
    const allDelivered = live.length > 0 && live.every((s) => s.status === 'DELIVERED');
    const open = live.filter((s) => ['PENDING', 'PICKING', 'PACKED'].includes(s.status));
    let next: SalesOrderStatus = o.status;
    if (fully && allDelivered) next = 'DELIVERED';
    else if (fully) next = 'SHIPPED';
    else if (anyShipped) next = 'PARTIALLY_SHIPPED';
    else if (open.length && open.every((s) => s.status === 'PACKED')) next = 'PACKED';
    else if (open.length) next = 'PICKING';
    else next = 'CONFIRMED';
    if (next !== o.status) await this.setStatus(tx, orderId, o.status, next, userId);
    return o;
  }

  async get(user: AuthUser, id: string) {
    const o = await this.prisma.salesOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, code: true, companyName: true } },
        items: { include: { unit: true }, orderBy: { sortOrder: 'asc' } },
        shipments: { include: { items: true } }, invoices: true, statusHistory: { orderBy: { createdAt: 'asc' } },
        returns: true, payments: true,
      },
    });
    if (!o) throw notFound('Sales order', id);
    await this.assertAccess(user, o.customerId);
    if (user.type === 'CUSTOMER') return { ...o, internalNotes: undefined };
    return o;
  }

  async list(user: AuthUser, q: { status?: SalesOrderStatus; customerId?: string; search?: string; from?: Date; to?: Date; skip: number; take: number }) {
    const where: Prisma.SalesOrderWhereInput = {
      status: q.status, orderDate: { gte: q.from, lte: q.to },
      customerId: user.type === 'CUSTOMER' ? user.customerId! : q.customerId,
      ...(user.roles.includes('SALES_REP') && !can(user, 'customer.view_all') ? { customer: { salesRepId: user.employeeId } } : {}),
      ...(q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { customerPo: { contains: q.search, mode: 'insensitive' } }, { customer: { companyName: { contains: q.search, mode: 'insensitive' } } }] } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.salesOrder.findMany({ where, orderBy: { orderDate: 'desc' }, skip: q.skip, take: q.take, include: { customer: { select: { companyName: true, code: true } } } }),
      this.prisma.salesOrder.count({ where }),
    ]);
    return { data, total };
  }

  /** "Buy again": copy a previous order into a new draft at TODAY's prices. */
  async reorder(user: AuthUser, id: string) {
    const o = await this.get(user, id);
    return this.create(user, {
      customerId: o.customerId, deliveryMethod: o.deliveryMethod,
      items: o.items.filter((i) => d(i.quantity).gt(0)).map((i) => ({ variantId: i.variantId, unitId: i.unitId, quantity: i.quantity.toString() })),
    });
  }
}
