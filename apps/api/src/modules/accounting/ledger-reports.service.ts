import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { d, Dec, money, sum, ZERO } from '../../common/money';

export interface Range { from: Date; to: Date }

@Injectable()
export class LedgerReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async trialBalance(asOf: Date) {
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT a.code, a.name, a.type, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
      FROM financial_accounts a LEFT JOIN journal_lines l ON l."accountId" = a.id
      LEFT JOIN journal_entries e ON e.id = l."journalEntryId"
      WHERE e.id IS NULL OR e."entryDate" <= ${asOf}::date
      GROUP BY a.id ORDER BY a.code`;
    const out = rows.map((r) => {
      const net = d(r.debit).minus(d(r.credit));
      return { code: r.code, name: r.name, type: r.type, debit: net.gt(0) ? money(net) : ZERO, credit: net.lt(0) ? money(net.neg()) : ZERO };
    }).filter((r) => !r.debit.isZero() || !r.credit.isZero());
    return { asOf, rows: out, totalDebit: money(sum(out.map((r) => r.debit))), totalCredit: money(sum(out.map((r) => r.credit))) };
  }

  private async byType(range: Range) {
    return this.prisma.$queryRaw<{ code: string; name: string; type: string; subtype: string | null; net: Dec }[]>`
      SELECT a.code, a.name, a.type::text, a.subtype, SUM(l.credit - l.debit) AS net
      FROM journal_lines l JOIN journal_entries e ON e.id = l."journalEntryId" JOIN financial_accounts a ON a.id = l."accountId"
      WHERE e."entryDate" BETWEEN ${range.from}::date AND ${range.to}::date AND a.type IN ('REVENUE','COST_OF_GOODS_SOLD','EXPENSE')
      GROUP BY a.id ORDER BY a.code`;
  }

  async profitAndLoss(range: Range) {
    const rows = await this.byType(range);
    const section = (t: string, sign: 1 | -1) => rows.filter((r) => r.type === t).map((r) => ({ code: r.code, name: r.name, amount: money(d(r.net).mul(sign)) }));
    const revenue = section('REVENUE', 1), cogs = section('COST_OF_GOODS_SOLD', -1), expenses = section('EXPENSE', -1);
    const totalRevenue = money(sum(revenue.map((r) => r.amount))), totalCogs = money(sum(cogs.map((r) => r.amount))), totalExpenses = money(sum(expenses.map((r) => r.amount)));
    const grossProfit = totalRevenue.minus(totalCogs);
    return {
      ...range, revenue, totalRevenue, cogs, totalCogs, grossProfit,
      grossMarginPct: totalRevenue.isZero() ? ZERO : money(grossProfit.div(totalRevenue).mul(100)),
      expenses, totalExpenses, netIncome: grossProfit.minus(totalExpenses),
    };
  }

  async balanceSheet(asOf: Date) {
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT a.code, a.name, a.type::text AS type, SUM(l.debit - l.credit) AS net
      FROM journal_lines l JOIN journal_entries e ON e.id = l."journalEntryId" JOIN financial_accounts a ON a.id = l."accountId"
      WHERE e."entryDate" <= ${asOf}::date GROUP BY a.id ORDER BY a.code`;
    const pick = (t: string, sign: 1 | -1) => rows.filter((r) => r.type === t).map((r) => ({ code: r.code, name: r.name, amount: money(d(r.net).mul(sign)) }));
    const assets = pick('ASSET', 1), liabilities = pick('LIABILITY', -1), equity = pick('EQUITY', -1);
    const earnings = money(rows.filter((r) => ['REVENUE', 'COST_OF_GOODS_SOLD', 'EXPENSE'].includes(r.type)).reduce((a, r) => a.minus(d(r.net)), ZERO));
    equity.push({ code: '—', name: 'Current period earnings', amount: earnings });
    const totalAssets = money(sum(assets.map((a) => a.amount))), totalLiabilities = money(sum(liabilities.map((a) => a.amount))), totalEquity = money(sum(equity.map((a) => a.amount)));
    return { asOf, assets, liabilities, equity, totalAssets, totalLiabilities, totalEquity, balanced: totalAssets.equals(totalLiabilities.plus(totalEquity)) };
  }

  async arAging(asOf = new Date()) {
    return this.prisma.$queryRaw<any[]>`
      SELECT c.id AS "customerId", c.code, c."companyName",
        SUM(CASE WHEN i."dueDate" >= ${asOf} THEN i."balanceDue" ELSE 0 END) AS current,
        SUM(CASE WHEN i."dueDate" < ${asOf} AND i."dueDate" >= ${asOf}::timestamp - interval '30 days' THEN i."balanceDue" ELSE 0 END) AS "d1_30",
        SUM(CASE WHEN i."dueDate" < ${asOf}::timestamp - interval '30 days' AND i."dueDate" >= ${asOf}::timestamp - interval '60 days' THEN i."balanceDue" ELSE 0 END) AS "d31_60",
        SUM(CASE WHEN i."dueDate" < ${asOf}::timestamp - interval '60 days' AND i."dueDate" >= ${asOf}::timestamp - interval '90 days' THEN i."balanceDue" ELSE 0 END) AS "d61_90",
        SUM(CASE WHEN i."dueDate" < ${asOf}::timestamp - interval '90 days' THEN i."balanceDue" ELSE 0 END) AS "d90_plus",
        SUM(i."balanceDue") AS total
      FROM sales_invoices i JOIN customers c ON c.id = i."customerId"
      WHERE i.status IN ('OPEN','PARTIALLY_PAID','OVERDUE') AND i."balanceDue" > 0
      GROUP BY c.id ORDER BY total DESC`;
  }

  async apAging(asOf = new Date()) {
    return this.prisma.$queryRaw<any[]>`
      SELECT s.id AS "supplierId", s.code, s.name,
        SUM(CASE WHEN i."dueDate" >= ${asOf}::date THEN i."balanceDue" ELSE 0 END) AS current,
        SUM(CASE WHEN i."dueDate" < ${asOf}::date AND i."dueDate" >= ${asOf}::date - 30 THEN i."balanceDue" ELSE 0 END) AS "d1_30",
        SUM(CASE WHEN i."dueDate" < ${asOf}::date - 30 AND i."dueDate" >= ${asOf}::date - 60 THEN i."balanceDue" ELSE 0 END) AS "d31_60",
        SUM(CASE WHEN i."dueDate" < ${asOf}::date - 60 THEN i."balanceDue" ELSE 0 END) AS "d60_plus",
        SUM(i."balanceDue") AS total
      FROM supplier_invoices i JOIN suppliers s ON s.id = i."supplierId"
      WHERE i.status IN ('OPEN','PARTIALLY_PAID') AND i."balanceDue" > 0
      GROUP BY s.id ORDER BY total DESC`;
  }

  /** Sales tax collected (invoices) less tax reversed (credit notes), by rate. */
  async taxSummary(range: Range) {
    const collected = await this.prisma.$queryRaw<any[]>`
      SELECT COALESCE(t.name,'Untaxed') AS rate, COALESCE(t.rate,0) AS pct, SUM(ii."lineTotal") AS "taxableSales", SUM(ii."taxAmount") AS tax
      FROM sales_invoice_items ii JOIN sales_invoices i ON i.id = ii."invoiceId" LEFT JOIN tax_rates t ON t.id = ii."taxRateId"
      WHERE i.status <> 'VOID' AND i."invoiceDate" BETWEEN ${range.from} AND ${range.to}
      GROUP BY t.name, t.rate ORDER BY t.name`;
    const [cn] = await this.prisma.$queryRaw<{ tax: Dec | null }[]>`SELECT SUM("taxAmount") AS tax FROM credit_notes WHERE status <> 'VOID' AND "issuedAt" BETWEEN ${range.from} AND ${range.to}`;
    const totalCollected = money(sum(collected.map((r) => d(r.tax))));
    const reversed = money(d(cn?.tax));
    return { ...range, collected, totalCollected, reversedOnCredits: reversed, netPayable: totalCollected.minus(reversed) };
  }

  async generalLedger(accountCode: string, range: Range) {
    const acct = await this.prisma.financialAccount.findUniqueOrThrow({ where: { code: accountCode } });
    const lines = await this.prisma.journalLine.findMany({
      where: { accountId: acct.id, journalEntry: { entryDate: { gte: range.from, lte: range.to } } },
      include: { journalEntry: { select: { number: true, entryDate: true, memo: true, sourceType: true, sourceId: true } } },
      orderBy: { journalEntry: { entryDate: 'asc' } },
    });
    return { account: acct, lines };
  }

  manualWhere(q: { sourceType?: string; from?: Date; to?: Date }): Prisma.JournalEntryWhereInput {
    return { sourceType: q.sourceType, entryDate: { gte: q.from, lte: q.to } };
  }
}
