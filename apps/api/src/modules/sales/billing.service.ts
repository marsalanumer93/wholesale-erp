import { Injectable } from '@nestjs/common';
import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { d, Dec, money, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, notFound } from '../../common/errors';
import { dueDateFor } from '../../common/dates';
import { PostingService } from '../accounting/posting.service';
import { DEPOSIT_ACCOUNT, SystemAccount } from '../accounting/accounts';
import { CreditService } from '../customers/credit.service';

export interface PaymentInput {
  customerId: string;
  method: PaymentMethod;
  amount: number | string;
  reference?: string;
  receivedAt?: string;
  salesOrderId?: string;
  isDeposit?: boolean;
  notes?: string;
  /** Explicit allocations; omitted → auto-apply to oldest open invoices (unless deposit). */
  allocations?: { invoiceId: string; amount: number | string }[];
  status?: PaymentStatus;
  gatewayProvider?: string;
  gatewayPaymentId?: string;
  gatewayFee?: number | string;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
    private readonly credit: CreditService,
  ) {}

  // ------------------------------------------------------------- invoices
  /**
   * Invoice what a shipment delivered. Line amounts are computed cumulatively
   * (invoiced-to-date at new qty − already invoiced), so partial invoices always
   * add up to the order line exactly, with no rounding drift.
   */
  async invoiceShipment(tx: Tx, shipmentId: string, userId: string | null) {
    const s = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { items: true, salesOrder: { include: { items: true, invoices: { where: { status: { not: 'VOID' } } } } } } });
    const o = s.salesOrder;
    const byLine = new Map<string, Dec>();
    for (const si of s.items) byLine.set(si.salesOrderItemId, (byLine.get(si.salesOrderItemId) ?? ZERO).plus(d(si.baseQuantity)));
    return this.createInvoice(tx, o.id, byLine, userId, { shipmentId: s.id, shippingCharge: d(s.shippingCharge) });
  }

  async createInvoice(tx: Tx, orderId: string, qtyByLine: Map<string, Dec>, userId: string | null, opts: { shipmentId?: string; shippingCharge?: Dec } = {}) {
    const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, invoices: { where: { status: { not: 'VOID' } } } } });
    const prior = await tx.salesInvoiceItem.findMany({ where: { invoice: { salesOrderId: o.id, status: { not: 'VOID' } } } });
    const priorAmt = (lineId: string, f: 'lineTotal' | 'taxAmount' | 'discountAmount') => sum(prior.filter((p) => p.salesOrderItemId === lineId).map((p) => d(p[f])));
    const orderDiscountRatio = d(o.subtotal).isZero() ? ZERO : d(o.discountAmount).div(d(o.subtotal));

    const items: Prisma.SalesInvoiceItemCreateWithoutInvoiceInput[] = [];
    for (const [lineId, baseQty] of qtyByLine) {
      const li = o.items.find((i) => i.id === lineId);
      if (!li || baseQty.lte(ZERO)) continue;
      const newInvoiced = d(li.invoicedBaseQty).plus(baseQty);
      if (newInvoiced.gt(d(li.baseQuantity))) throw new BusinessRuleError('OVER_INVOICE', `Invoicing ${li.sku} beyond ordered quantity`);
      const ratio = newInvoiced.div(d(li.baseQuantity));
      const netLine = d(li.lineTotal).mul(Dec.sub(1, orderDiscountRatio));
      const lineTotal = money(netLine.mul(ratio)).minus(priorAmt(li.id, 'lineTotal'));
      const lineDiscount = money(d(li.lineTotal).mul(orderDiscountRatio).mul(ratio)).minus(priorAmt(li.id, 'discountAmount'));
      const taxAmount = money(d(li.taxAmount).mul(Dec.sub(1, orderDiscountRatio)).mul(ratio)).minus(priorAmt(li.id, 'taxAmount'));
      items.push({
        salesOrderItem: { connect: { id: li.id } }, variantId: li.variantId, sku: li.sku, description: li.description,
        quantity: baseQty.div(d(li.conversionFactor)), baseQuantity: baseQty, unitPrice: li.unitPrice,
        discountAmount: lineDiscount, tax: li.taxRateId ? { connect: { id: li.taxRateId } } : undefined, taxAmount, lineTotal,
      });
      await tx.salesOrderItem.update({ where: { id: li.id }, data: { invoicedBaseQty: newInvoiced } });
    }
    if (!items.length) throw new BusinessRuleError('NOTHING_TO_INVOICE', 'Nothing to invoice');

    const alreadyShipping = sum(o.invoices.map((i) => d(i.shippingAmount)));
    const shipping = money(Dec.max(ZERO, d(o.shippingAmount).minus(alreadyShipping)).plus(opts.shippingCharge ?? ZERO));
    const subtotal = money(sum(items.map((i) => d(i.lineTotal as Dec))));
    const tax = money(sum(items.map((i) => d(i.taxAmount as Dec))));
    const discount = money(sum(items.map((i) => d(i.discountAmount as Dec))));
    const total = subtotal.plus(shipping).plus(tax);
    const now = new Date();

    const inv = await tx.salesInvoice.create({
      data: {
        number: await this.seq.next(tx, 'INVOICE'), customerId: o.customerId, salesOrderId: o.id, shipmentId: opts.shipmentId,
        status: 'OPEN', invoiceDate: now, dueDate: dueDateFor(o.paymentTerms, now), paymentTerms: o.paymentTerms,
        billingAddress: o.billingAddress as Prisma.InputJsonValue, subtotal, discountAmount: discount, shippingAmount: shipping,
        taxAmount: tax, total, balanceDue: total, createdById: userId, items: { create: items },
      },
    });
    const je = await this.posting.post(tx, {
      memo: `Invoice ${inv.number} (${o.number})`, sourceType: 'SALES_INVOICE', sourceId: inv.id, userId,
      lines: [
        { account: 'AR', debit: total, customerId: o.customerId },
        { account: 'SALES', credit: subtotal, customerId: o.customerId },
        { account: 'SHIPPING_INCOME', credit: shipping },
        { account: 'SALES_TAX_PAYABLE', credit: tax },
      ],
    });
    await tx.salesInvoice.update({ where: { id: inv.id }, data: { journalEntryId: je?.id } });

    // Apply order prepayments / deposits automatically
    const deposits = await tx.payment.findMany({ where: { salesOrderId: o.id, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } }, orderBy: { receivedAt: 'asc' } });
    let due = total;
    for (const p of deposits) {
      const free = d(p.amount).minus(d(p.amountAllocated)).minus(d(p.amountRefunded));
      if (free.lte(ZERO) || due.lte(ZERO)) continue;
      const amt = Dec.min(free, due);
      await this.allocateInTx(tx, p.id, inv.id, amt, userId);
      due = due.minus(amt);
    }
    await this.credit.refreshCache(tx, o.customerId);
    await this.audit.log(tx, { userId, action: 'invoice.create', entityType: 'SalesInvoice', entityId: inv.id, after: { number: inv.number, total } });
    return tx.salesInvoice.findUniqueOrThrow({ where: { id: inv.id }, include: { items: true } });
  }

  async voidInvoice(userId: string, id: string, reason: string) {
    return this.prisma.run(async (tx) => {
      const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id }, include: { items: true, allocations: { where: { reversedAt: null } }, creditApplications: true } });
      assertState('invoice', inv.status, ['OPEN', 'OVERDUE', 'DRAFT'], 'void');
      if (inv.allocations.length || inv.creditApplications.length) throw new BusinessRuleError('INVOICE_HAS_PAYMENTS', 'Unapply payments/credits before voiding');
      if (inv.journalEntryId) await this.posting.reverse(tx, inv.journalEntryId, `Void invoice ${inv.number}: ${reason}`, userId);
      for (const it of inv.items) if (it.salesOrderItemId) await tx.salesOrderItem.update({ where: { id: it.salesOrderItemId }, data: { invoicedBaseQty: { decrement: it.baseQuantity } } });
      await this.audit.log(tx, { userId, action: 'invoice.void', entityType: 'SalesInvoice', entityId: id, metadata: { reason } });
      const r = await tx.salesInvoice.update({ where: { id }, data: { status: 'VOID', voidedAt: new Date(), voidReason: reason, balanceDue: 0 } });
      await this.credit.refreshCache(tx, inv.customerId);
      return r;
    });
  }

  private async refreshInvoice(tx: Tx, invoiceId: string) {
    const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const bal = money(d(inv.total).minus(d(inv.amountPaid)).minus(d(inv.amountCredited)));
    if (bal.isNegative()) throw new BusinessRuleError('OVERPAID_INVOICE', `Invoice ${inv.number} would be over-applied`);
    const status = bal.isZero() ? 'PAID' : bal.lt(d(inv.total)) ? 'PARTIALLY_PAID' : inv.dueDate < new Date() ? 'OVERDUE' : 'OPEN';
    return tx.salesInvoice.update({ where: { id: invoiceId }, data: { balanceDue: bal, status } });
  }

  // ------------------------------------------------------------- payments
  /**
   * Every receipt posts Dr <cash/bank/clearing> / Cr Customer Credits; each
   * allocation then posts Dr Customer Credits / Cr AR. This makes deposits,
   * partial payments, overpayments and later re-allocation all the same flow.
   */
  async recordPayment(userId: string | null, input: PaymentInput) {
    return this.prisma.run((tx) => this.recordPaymentInTx(tx, userId, input));
  }

  async recordPaymentInTx(tx: Tx, userId: string | null, input: PaymentInput) {
    const amount = money(d(input.amount));
    if (amount.lte(ZERO)) throw new BusinessRuleError('BAD_AMOUNT', 'Amount must be positive');
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer) throw notFound('Customer', input.customerId);
    const status = input.status ?? 'SUCCEEDED';
    const fee = money(d(input.gatewayFee));
    const pay = await tx.payment.create({
      data: {
        number: await this.seq.next(tx, 'PAYMENT'), customerId: customer.id, salesOrderId: input.salesOrderId, method: input.method, status, amount,
        receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(), reference: input.reference, isDeposit: !!input.isDeposit,
        notes: input.notes, gatewayProvider: input.gatewayProvider, gatewayPaymentId: input.gatewayPaymentId, gatewayFee: fee, createdById: userId,
      },
    });
    if (status !== 'SUCCEEDED') return pay; // gateway payments post when the webhook confirms
    await this.postReceipt(tx, pay.id, userId);
    await this.applyPayment(tx, pay.id, input.allocations, !!input.isDeposit || !!input.salesOrderId, userId);
    await this.credit.refreshCache(tx, customer.id);
    await this.audit.log(tx, { userId, action: 'payment.record', entityType: 'Payment', entityId: pay.id, after: { amount, method: input.method } });
    return tx.payment.findUniqueOrThrow({ where: { id: pay.id }, include: { allocations: true } });
  }

  /** Called for offline methods immediately and for gateway payments on webhook success. */
  async postReceipt(tx: Tx, paymentId: string, userId: string | null) {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (p.journalEntryId) return;
    const depositTo: SystemAccount = DEPOSIT_ACCOUNT[p.method] ?? 'BANK';
    const fee = d(p.gatewayFee);
    const je = await this.posting.post(tx, {
      date: p.receivedAt, memo: `Payment ${p.number} (${p.method}${p.reference ? ' ' + p.reference : ''})`, sourceType: 'PAYMENT', sourceId: p.id, userId,
      lines: [
        { account: depositTo, debit: d(p.amount).minus(fee) },
        { account: 'PAYMENT_FEES', debit: fee },
        { account: 'CUSTOMER_CREDITS', credit: p.amount, customerId: p.customerId },
      ],
    });
    await tx.payment.update({ where: { id: p.id }, data: { journalEntryId: je?.id, status: 'SUCCEEDED' } });
  }

  private async applyPayment(tx: Tx, paymentId: string, allocations: PaymentInput['allocations'], keepUnapplied: boolean, userId: string | null) {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (allocations?.length) {
      const total = sum(allocations.map((a) => d(a.amount)));
      if (total.gt(d(p.amount))) throw new BusinessRuleError('OVER_ALLOCATED', 'Allocations exceed payment amount');
      for (const a of allocations) await this.allocateInTx(tx, p.id, a.invoiceId, money(d(a.amount)), userId);
      return;
    }
    if (keepUnapplied) return;
    // FIFO auto-apply to oldest open invoices
    let free = d(p.amount);
    const open = await tx.salesInvoice.findMany({ where: { customerId: p.customerId, status: { in: ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'] } }, orderBy: [{ dueDate: 'asc' }, { invoiceDate: 'asc' }] });
    for (const inv of open) {
      if (free.lte(ZERO)) break;
      const amt = Dec.min(free, d(inv.balanceDue));
      if (amt.lte(ZERO)) continue;
      await this.allocateInTx(tx, p.id, inv.id, amt, userId);
      free = free.minus(amt);
    }
  }

  async allocate(userId: string, paymentId: string, allocations: { invoiceId: string; amount: number | string }[]) {
    return this.prisma.run(async (tx) => {
      for (const a of allocations) await this.allocateInTx(tx, paymentId, a.invoiceId, money(d(a.amount)), userId);
      const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: true } });
      await this.credit.refreshCache(tx, p.customerId);
      return p;
    });
  }

  async allocateInTx(tx: Tx, paymentId: string, invoiceId: string, amount: Dec, userId: string | null) {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
    if (inv.customerId !== p.customerId) throw new BusinessRuleError('CUSTOMER_MISMATCH', 'Payment and invoice belong to different customers');
    if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status)) throw new BusinessRuleError('PAYMENT_NOT_SETTLED', 'Payment has not settled');
    const free = d(p.amount).minus(d(p.amountAllocated)).minus(d(p.amountRefunded));
    if (amount.gt(free)) throw new BusinessRuleError('OVER_ALLOCATED', `Only ${free} of payment ${p.number} is unallocated`);
    if (amount.gt(d(inv.balanceDue))) throw new BusinessRuleError('OVERPAY_INVOICE', `Invoice ${inv.number} balance is ${inv.balanceDue}`);
    await tx.paymentAllocation.create({ data: { paymentId, invoiceId, amount, allocatedById: userId } });
    await tx.payment.update({ where: { id: paymentId }, data: { amountAllocated: { increment: amount } } });
    await tx.salesInvoice.update({ where: { id: invoiceId }, data: { amountPaid: { increment: amount } } });
    await this.refreshInvoice(tx, invoiceId);
    await this.posting.post(tx, {
      memo: `Apply ${p.number} to ${inv.number}`, sourceType: 'PAYMENT_ALLOCATION', sourceId: p.id, userId,
      lines: [{ account: 'CUSTOMER_CREDITS', debit: amount, customerId: p.customerId }, { account: 'AR', credit: amount, customerId: p.customerId }],
    });
  }

  // --------------------------------------------------------- credit notes
  async applyCreditNote(userId: string, creditNoteId: string, invoiceId: string, amountIn: number | string) {
    return this.prisma.run(async (tx) => {
      const cn = await tx.creditNote.findUniqueOrThrow({ where: { id: creditNoteId } });
      const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      if (cn.customerId !== inv.customerId) throw new BusinessRuleError('CUSTOMER_MISMATCH', 'Credit note and invoice belong to different customers');
      const amount = money(d(amountIn));
      const free = d(cn.total).minus(d(cn.amountApplied)).minus(d(cn.amountRefunded));
      if (amount.gt(free) || amount.gt(d(inv.balanceDue))) throw new BusinessRuleError('OVER_APPLIED', 'Amount exceeds available credit or invoice balance');
      await tx.creditNoteApplication.create({ data: { creditNoteId, invoiceId, amount } });
      const applied = d(cn.amountApplied).plus(amount);
      await tx.creditNote.update({ where: { id: cn.id }, data: { amountApplied: applied, status: applied.plus(d(cn.amountRefunded)).gte(d(cn.total)) ? 'APPLIED' : 'PARTIALLY_APPLIED' } });
      await tx.salesInvoice.update({ where: { id: inv.id }, data: { amountCredited: { increment: amount } } });
      await this.refreshInvoice(tx, inv.id);
      await this.posting.post(tx, {
        memo: `Apply ${cn.number} to ${inv.number}`, sourceType: 'CREDIT_APPLICATION', sourceId: cn.id, userId,
        lines: [{ account: 'CUSTOMER_CREDITS', debit: amount, customerId: cn.customerId }, { account: 'AR', credit: amount, customerId: cn.customerId }],
      });
      await this.credit.refreshCache(tx, cn.customerId);
      await this.audit.log(tx, { userId, action: 'credit_note.apply', entityType: 'CreditNote', entityId: cn.id, metadata: { invoiceId, amount } });
      return tx.creditNote.findUnique({ where: { id: cn.id }, include: { applications: true } });
    });
  }

  // --------------------------------------------------------------- refunds
  /**
   * Refund unapplied money (from a payment or a credit note). Gateway refunds
   * are executed by PaymentsGatewayService before this records them.
   */
  async refundInTx(tx: Tx, userId: string | null, input: { customerId: string; paymentId?: string; creditNoteId?: string; amount: number | string; method: PaymentMethod; reason?: string; gatewayRefundId?: string }) {
    const amount = money(d(input.amount));
    if (input.paymentId) {
      const p = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId } });
      const free = d(p.amount).minus(d(p.amountAllocated)).minus(d(p.amountRefunded));
      if (amount.gt(free)) throw new BusinessRuleError('REFUND_EXCEEDS_UNAPPLIED', `Only ${free} of ${p.number} is unapplied; unapply invoices first or refund via credit note`);
      const refunded = d(p.amountRefunded).plus(amount);
      await tx.payment.update({ where: { id: p.id }, data: { amountRefunded: refunded, status: refunded.gte(d(p.amount)) ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
    } else if (input.creditNoteId) {
      const cn = await tx.creditNote.findUniqueOrThrow({ where: { id: input.creditNoteId } });
      const free = d(cn.total).minus(d(cn.amountApplied)).minus(d(cn.amountRefunded));
      if (amount.gt(free)) throw new BusinessRuleError('REFUND_EXCEEDS_CREDIT', `Only ${free} available on ${cn.number}`);
      const refunded = d(cn.amountRefunded).plus(amount);
      await tx.creditNote.update({ where: { id: cn.id }, data: { amountRefunded: refunded, status: refunded.plus(d(cn.amountApplied)).gte(d(cn.total)) ? 'REFUNDED' : cn.status } });
    } else throw new BusinessRuleError('REFUND_SOURCE_REQUIRED', 'Refund needs a payment or credit note');

    const r = await tx.refund.create({
      data: { number: await this.seq.next(tx, 'REFUND'), customerId: input.customerId, paymentId: input.paymentId, creditNoteId: input.creditNoteId, method: input.method, amount, reason: input.reason, status: 'SUCCEEDED', processedAt: new Date(), gatewayRefundId: input.gatewayRefundId, createdById: userId },
    });
    const from: SystemAccount = DEPOSIT_ACCOUNT[input.method] === 'CUSTOMER_CREDITS' ? 'BANK' : DEPOSIT_ACCOUNT[input.method] ?? 'BANK';
    const je = await this.posting.post(tx, {
      memo: `Refund ${r.number}`, sourceType: 'REFUND', sourceId: r.id, userId,
      lines: [{ account: 'CUSTOMER_CREDITS', debit: amount, customerId: input.customerId }, { account: from, credit: amount }],
    });
    await tx.refund.update({ where: { id: r.id }, data: { journalEntryId: je?.id } });
    await this.credit.refreshCache(tx, input.customerId);
    await this.audit.log(tx, { userId, action: 'refund.create', entityType: 'Refund', entityId: r.id, after: { amount, method: input.method } });
    return r;
  }

  // ------------------------------------------------------------ statements
  async statement(customerId: string, from: Date, to: Date) {
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, include: { addresses: { where: { type: 'BILLING', isDefault: true } } } });
    const arId = (await this.prisma.financialAccount.findUniqueOrThrow({ where: { systemKey: 'AR' } })).id;
    const crId = (await this.prisma.financialAccount.findUniqueOrThrow({ where: { systemKey: 'CUSTOMER_CREDITS' } })).id;
    // Customer balance = AR − unapplied credits, both tracked by customer on journal lines.
    const bal = async (before: Date) => {
      const [r] = await this.prisma.$queryRaw<{ v: Dec | null }[]>`
        SELECT SUM(jl.debit - jl.credit) AS v
        FROM journal_lines jl JOIN journal_entries je ON je.id = jl."journalEntryId"
        WHERE jl."customerId" = ${customerId}::uuid AND jl."accountId" IN (${arId}::uuid, ${crId}::uuid) AND je."postedAt" < ${before}`;
      return money(d(r?.v));
    };
    const opening = await bal(from);
    const lines = await this.prisma.$queryRaw<any[]>`
      SELECT je."postedAt" AS date, je."sourceType" AS type, je.memo AS description,
             SUM(jl.debit) AS debit, SUM(jl.credit) AS credit
      FROM journal_lines jl JOIN journal_entries je ON je.id = jl."journalEntryId"
      WHERE jl."customerId" = ${customerId}::uuid AND jl."accountId" IN (${arId}::uuid, ${crId}::uuid)
        AND je."postedAt" >= ${from} AND je."postedAt" < ${to}
        AND je."sourceType" NOT IN ('PAYMENT_ALLOCATION','CREDIT_APPLICATION')
      GROUP BY je.id ORDER BY je."postedAt"`;
    let running = opening;
    const rows = lines.map((l) => { running = running.plus(d(l.debit)).minus(d(l.credit)); return { ...l, balance: running }; });
    const openInvoices = await this.prisma.salesInvoice.findMany({ where: { customerId, status: { in: ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'] } }, orderBy: { dueDate: 'asc' } });
    const now = Date.now();
    const aging = { current: ZERO, d1_30: ZERO, d31_60: ZERO, d61_90: ZERO, d90_plus: ZERO };
    for (const i of openInvoices) {
      const days = Math.floor((now - i.dueDate.getTime()) / 86_400_000);
      const k = days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus';
      aging[k] = aging[k].plus(d(i.balanceDue));
    }
    return { customer: { id: customer.id, code: customer.code, companyName: customer.companyName }, from, to, opening, closing: running, lines: rows, openInvoices, aging };
  }
}
