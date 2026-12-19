import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { d, Dec, money, ZERO } from '../../common/money';

export interface CreditPosition {
  creditLimit: Dec;
  openInvoices: Dec;       // AR balance due
  openOrders: Dec;         // un-invoiced value of open credit orders (incl. tax)
  unappliedCredits: Dec;   // deposits, unapplied payments, open credit notes
  exposure: Dec;           // openInvoices + openOrders − unappliedCredits
  available: Dec;          // creditLimit − exposure
  overdue: Dec;
  onHold: boolean;
}

const OPEN_ORDER_STATUSES = ['PENDING_APPROVAL', 'CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED'] as const;

/**
 * Available credit = credit limit − (open AR + open, un-invoiced credit orders − unapplied credits).
 * Computed from source documents (not cached counters) so it is always correct.
 */
@Injectable()
export class CreditService {
  constructor(private readonly prisma: PrismaService) {}

  async position(customerId: string, tx: Tx | PrismaService = this.prisma, excludeOrderId?: string): Promise<CreditPosition> {
    const acct = await tx.customerCreditAccount.findUnique({ where: { customerId } });
    const [ar] = await tx.$queryRaw<{ open: Dec | null; overdue: Dec | null }[]>`
      SELECT SUM("balanceDue") AS open,
             SUM(CASE WHEN "dueDate" < now() THEN "balanceDue" ELSE 0 END) AS overdue
      FROM sales_invoices WHERE "customerId" = ${customerId}::uuid AND status IN ('OPEN','PARTIALLY_PAID','OVERDUE')`;
    const [orders] = await tx.$queryRaw<{ v: Dec | null }[]>`
      SELECT SUM(
        (i."lineTotal" + i."taxAmount") *
        GREATEST(i."baseQuantity" - i."invoicedBaseQty" - i."cancelledBaseQty", 0) / NULLIF(i."baseQuantity", 0)
      ) AS v
      FROM sales_order_items i JOIN sales_orders o ON o.id = i."salesOrderId"
      WHERE o."customerId" = ${customerId}::uuid
        AND o.status::text IN (${Prisma.join([...OPEN_ORDER_STATUSES])})
        AND o."paymentTerms" <> 'PREPAID'
        AND (${excludeOrderId ?? null}::uuid IS NULL OR o.id <> ${excludeOrderId ?? null}::uuid)`;
    const [credits] = await tx.$queryRaw<{ v: Dec | null }[]>`
      SELECT
        COALESCE((SELECT SUM(amount - "amountAllocated" - "amountRefunded") FROM payments
                   WHERE "customerId" = ${customerId}::uuid AND status IN ('SUCCEEDED','PARTIALLY_REFUNDED')), 0)
      + COALESCE((SELECT SUM(total - "amountApplied" - "amountRefunded") FROM credit_notes
                   WHERE "customerId" = ${customerId}::uuid AND status IN ('OPEN','PARTIALLY_APPLIED')), 0) AS v`;
    const openInvoices = money(d(ar?.open));
    const openOrders = money(d(orders?.v));
    const unapplied = money(d(credits?.v));
    const exposure = Dec.max(ZERO, openInvoices.plus(openOrders).minus(unapplied));
    const limit = d(acct?.creditLimit);
    return {
      creditLimit: limit, openInvoices, openOrders, unappliedCredits: unapplied, exposure,
      available: money(limit.minus(exposure)), overdue: money(d(ar?.overdue)), onHold: !!acct?.creditHold,
    };
  }

  /** Does adding `amount` of new credit exposure fit? */
  async check(customerId: string, amount: Dec, tx: Tx | PrismaService = this.prisma, excludeOrderId?: string) {
    const p = await this.position(customerId, tx, excludeOrderId);
    const reasons: string[] = [];
    if (p.onHold) reasons.push('CREDIT_HOLD');
    if (p.overdue.gt(ZERO)) reasons.push('OVERDUE_INVOICES');
    if (amount.gt(p.available)) reasons.push('CREDIT_LIMIT');
    return { ok: reasons.length === 0, reasons, position: p };
  }

  /** Refresh denormalised counters on the credit account (for fast list views). */
  async refreshCache(tx: Tx, customerId: string) {
    const p = await this.position(customerId, tx);
    await tx.customerCreditAccount.upsert({
      where: { customerId },
      create: { customerId, arBalance: p.openInvoices, unappliedCredit: p.unappliedCredits },
      update: { arBalance: p.openInvoices, unappliedCredit: p.unappliedCredits },
    });
  }
}
