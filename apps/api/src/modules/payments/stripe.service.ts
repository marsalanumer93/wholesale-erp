import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { PrismaService } from '../../common/prisma.service';
import { d, money } from '../../common/money';
import { BusinessRuleError } from '../../common/errors';
import { BillingService } from '../sales/billing.service';
import { CreditService } from '../customers/credit.service';

/**
 * Stripe integration (cards + ACH via PaymentIntents). Money is only booked
 * when Stripe confirms via webhook (`payment_intent.succeeded`), and the
 * webhook is idempotent on the PaymentIntent id.
 */
@Injectable()
export class StripeService {
  private readonly log = new Logger(StripeService.name);
  private stripe: Stripe | null;
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, private readonly billing: BillingService, private readonly credit: CreditService) {
    const key = config.get<string>('STRIPE_SECRET_KEY');
    this.stripe = key && !key.endsWith('xxx') ? new Stripe(key) : null;
  }
  get enabled() { return !!this.stripe; }
  private client() { if (!this.stripe) throw new BusinessRuleError('GATEWAY_DISABLED', 'Online payments are not configured'); return this.stripe; }

  private async stripeCustomer(customerId: string) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    if (c.stripeCustomerId) return c.stripeCustomerId;
    const sc = await this.client().customers.create({ name: c.companyName, email: c.email, metadata: { customerId: c.id, code: c.code } });
    await this.prisma.customer.update({ where: { id: c.id }, data: { stripeCustomerId: sc.id } });
    return sc.id;
  }

  /** Create a PaymentIntent for invoices or an order prepayment. Returns client_secret for Stripe Elements. */
  async createIntent(userId: string, input: { customerId: string; invoiceIds?: string[]; salesOrderId?: string; amount?: number | string; method?: 'CARD' | 'ACH' }) {
    let amount = money(d(input.amount));
    if (input.invoiceIds?.length) {
      const inv = await this.prisma.salesInvoice.findMany({ where: { id: { in: input.invoiceIds }, customerId: input.customerId, status: { in: ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'] } } });
      amount = money(inv.reduce((a, i) => a.plus(d(i.balanceDue)), d(0)));
    } else if (input.salesOrderId && amount.isZero()) {
      const o = await this.prisma.salesOrder.findFirstOrThrow({ where: { id: input.salesOrderId, customerId: input.customerId } });
      amount = money(d(o.total).minus(d(o.amountPaid)));
    }
    if (amount.lte(0)) throw new BusinessRuleError('NOTHING_TO_PAY', 'Nothing to pay');
    const pi = await this.client().paymentIntents.create({
      amount: amount.mul(100).toNumber(), currency: 'usd', customer: await this.stripeCustomer(input.customerId),
      payment_method_types: input.method === 'ACH' ? ['us_bank_account'] : ['card'],
      metadata: { customerId: input.customerId, invoiceIds: (input.invoiceIds ?? []).join(','), salesOrderId: input.salesOrderId ?? '', userId },
    }, { idempotencyKey: `pi-${input.customerId}-${input.salesOrderId ?? input.invoiceIds?.join('.')}-${amount}` });
    await this.billing.recordPayment(userId, {
      customerId: input.customerId, method: input.method === 'ACH' ? 'ACH' : 'CARD', amount: amount.toString(), status: 'PROCESSING',
      salesOrderId: input.salesOrderId, gatewayProvider: 'stripe', gatewayPaymentId: pi.id, reference: pi.id,
    }).catch((e) => { if (!String(e?.message).includes('Unique')) throw e; });
    return { clientSecret: pi.client_secret, paymentIntentId: pi.id, amount };
  }

  constructEvent(raw: Buffer, signature: string) {
    return this.client().webhooks.constructEvent(raw, signature, this.config.getOrThrow('STRIPE_WEBHOOK_SECRET'));
  }

  async handleEvent(event: Stripe.Event) {
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object as Stripe.PaymentIntent;
      await this.prisma.run(async (tx) => {
        const p = await tx.payment.findUnique({ where: { gatewayPaymentId: pi.id } });
        if (!p || p.journalEntryId) return; // unknown or already processed (idempotent)
        let fee = d(0);
        try {
          const charge = pi.latest_charge ? await this.client().charges.retrieve(pi.latest_charge as string, { expand: ['balance_transaction'] }) : null;
          const bt = charge?.balance_transaction as Stripe.BalanceTransaction | null;
          if (bt?.fee) fee = d(bt.fee).div(100);
        } catch { /* fee unknown; reconciled from payout report */ }
        await tx.payment.update({ where: { id: p.id }, data: { gatewayFee: fee } });
        await this.billing.postReceipt(tx, p.id, null);
        const invoiceIds = (pi.metadata.invoiceIds || '').split(',').filter(Boolean);
        let free = d(p.amount);
        for (const id of invoiceIds) {
          const inv = await tx.salesInvoice.findUnique({ where: { id } });
          if (!inv || free.lte(0)) continue;
          const amt = free.lt(d(inv.balanceDue)) ? free : d(inv.balanceDue);
          if (amt.gt(0)) { await this.billing.allocateInTx(tx, p.id, id, amt, null); free = free.minus(amt); }
        }
        if (p.salesOrderId) await tx.salesOrder.update({ where: { id: p.salesOrderId }, data: { amountPaid: { increment: p.amount } } });
        await this.credit.refreshCache(tx, p.customerId);
      });
    } else if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
      const pi = event.data.object as Stripe.PaymentIntent;
      await this.prisma.payment.updateMany({ where: { gatewayPaymentId: pi.id, journalEntryId: null }, data: { status: event.type.endsWith('failed') ? 'FAILED' : 'CANCELLED' } });
    } else {
      this.log.debug(`Ignoring Stripe event ${event.type}`);
    }
  }

  async refund(userId: string, paymentId: string, amount: number | string, reason?: string) {
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    let gatewayRefundId: string | undefined;
    if (p.gatewayProvider === 'stripe' && p.gatewayPaymentId) {
      const r = await this.client().refunds.create({ payment_intent: p.gatewayPaymentId, amount: money(d(amount)).mul(100).toNumber(), metadata: { paymentId, userId } }, { idempotencyKey: `rf-${paymentId}-${amount}-${Date.now() / 60000 | 0}` });
      gatewayRefundId = r.id;
    }
    return this.prisma.run((tx) => this.billing.refundInTx(tx, userId, { customerId: p.customerId, paymentId, amount, method: p.method, reason, gatewayRefundId }));
  }
}
