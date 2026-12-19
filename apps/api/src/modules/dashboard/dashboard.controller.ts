import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, can, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { d, Dec, money } from '../../common/money';
import { CacheService } from '../../common/cache.service';

@ApiTags('Dashboard') @ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService, private readonly cache: CacheService) {}

  @Get() @RequirePermissions('dashboard.view')
  async get(@CurrentUser() u: AuthUser) {
    const data = await this.cache.wrap('dashboard:v1', 60, () => this.compute());
    // Hide financial figures from roles without financial/cost access
    if (!can(u, 'reports.financial') && !can(u, 'product.view_cost'))
      return { ...data, kpis: { ...data.kpis, grossProfit30d: null, inventoryValue: null, supplierPayables: null } };
    return data;
  }

  private async compute() {
    const p = this.prisma;
    const one = async <T>(q: Promise<T[]>) => (await q)[0];
    const sales = await one(p.$queryRaw<{ today: Dec; week: Dec; month: Dec; total: Dec }[]>`
      SELECT COALESCE(SUM(subtotal) FILTER (WHERE "invoiceDate" >= date_trunc('day', now())),0) AS "today",
             COALESCE(SUM(subtotal) FILTER (WHERE "invoiceDate" >= date_trunc('week', now())),0) AS "week",
             COALESCE(SUM(subtotal) FILTER (WHERE "invoiceDate" >= date_trunc('month', now())),0) AS "month",
             COALESCE(SUM(subtotal),0) AS "total"
      FROM sales_invoices WHERE status <> 'VOID'`);
    const gp = await one(p.$queryRaw<{ rev: Dec; cogs: Dec }[]>`
      SELECT COALESCE(SUM(CASE WHEN a.type='REVENUE' THEN l.credit-l.debit END),0) AS rev,
             COALESCE(SUM(CASE WHEN a.type='COST_OF_GOODS_SOLD' THEN l.debit-l.credit END),0) AS cogs
      FROM journal_lines l JOIN journal_entries e ON e.id=l."journalEntryId" JOIN financial_accounts a ON a.id=l."accountId"
      WHERE e."entryDate" >= now() - interval '30 days'`);
    const counts = await one(p.$queryRaw<any[]>`
      SELECT (SELECT COUNT(*) FROM sales_orders WHERE status <> 'DRAFT')::int AS orders,
             (SELECT COUNT(*) FROM sales_orders WHERE status IN ('PENDING_APPROVAL','CONFIRMED','PICKING','PACKED','PARTIALLY_SHIPPED'))::int AS "pendingOrders",
             (SELECT COUNT(*) FROM sales_orders WHERE status = 'PENDING_APPROVAL')::int AS "awaitingApproval",
             (SELECT COUNT(*) FROM customers WHERE "deletedAt" IS NULL AND status='ACTIVE')::int AS customers,
             (SELECT COUNT(*) FROM customers WHERE status='PENDING_APPROVAL')::int AS "pendingCustomers",
             (SELECT COUNT(*) FROM products WHERE "deletedAt" IS NULL AND status='ACTIVE')::int AS products,
             (SELECT COALESCE(SUM("totalValue"),0) FROM inventory_balances) AS "inventoryValue",
             (SELECT COALESCE(SUM("balanceDue"),0) FROM sales_invoices WHERE status IN ('OPEN','PARTIALLY_PAID','OVERDUE')) AS receivables,
             (SELECT COALESCE(SUM("balanceDue"),0) FROM sales_invoices WHERE status IN ('OPEN','PARTIALLY_PAID','OVERDUE') AND "dueDate" < now()) AS overdue,
             (SELECT COALESCE(SUM("balanceDue"),0) FROM supplier_invoices WHERE status IN ('OPEN','PARTIALLY_PAID')) AS payables`);
    const lowStock = await p.$queryRaw<any[]>`
      SELECT v.id, v.sku, p.name, b."onHandQty"-b."reservedQty" AS available, v."minStockLevel", b."incomingQty" AS incoming
      FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId"
      WHERE p.status='ACTIVE' AND v."minStockLevel" > 0 AND b."onHandQty"-b."reservedQty" <= v."minStockLevel" AND b."onHandQty"-b."reservedQty" > 0
      ORDER BY 4 ASC LIMIT 10`;
    const outOfStock = await p.$queryRaw<any[]>`
      SELECT v.id, v.sku, p.name, COALESCE(b."incomingQty",0) AS incoming FROM product_variants v JOIN products p ON p.id=v."productId"
      LEFT JOIN inventory_balances b ON b."variantId"=v.id
      WHERE p.status='ACTIVE' AND p.type='STANDARD' AND v."deletedAt" IS NULL AND COALESCE(b."onHandQty",0)-COALESCE(b."reservedQty",0) <= 0 LIMIT 10`;
    const chart = await p.$queryRaw<any[]>`
      SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(SUM(i.subtotal),0) AS sales, COUNT(i.id)::int AS invoices
      FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d
      LEFT JOIN sales_invoices i ON date_trunc('day', i."invoiceDate") = d AND i.status <> 'VOID'
      GROUP BY d ORDER BY d`;
    const best = await p.$queryRaw<any[]>`
      SELECT v.sku, p.name, SUM(ii."baseQuantity") AS qty, SUM(ii."lineTotal") AS revenue
      FROM sales_invoice_items ii JOIN sales_invoices i ON i.id=ii."invoiceId" JOIN product_variants v ON v.id=ii."variantId" JOIN products p ON p.id=v."productId"
      WHERE i.status <> 'VOID' AND i."invoiceDate" >= now() - interval '30 days' GROUP BY v.id, p.name ORDER BY revenue DESC LIMIT 10`;
    const recent = await p.$queryRaw<any[]>`
      (SELECT 'ORDER' AS kind, o.id, o.number, c."companyName" AS party, o.total AS amount, o.status::text AS status, o."createdAt" AS at FROM sales_orders o JOIN customers c ON c.id=o."customerId" ORDER BY o."createdAt" DESC LIMIT 8)
      UNION ALL
      (SELECT 'PAYMENT', p.id, p.number, c."companyName", p.amount, p.status::text, p."createdAt" FROM payments p JOIN customers c ON c.id=p."customerId" ORDER BY p."createdAt" DESC LIMIT 8)
      UNION ALL
      (SELECT 'RECEIPT', g.id, g.number, s.name, NULL, g.status::text, g."createdAt" FROM goods_receipts g JOIN suppliers s ON s.id=g."supplierId" ORDER BY g."createdAt" DESC LIMIT 8)
      ORDER BY at DESC LIMIT 15`;
    return {
      kpis: {
        totalSales: money(d(sales.total)), revenueToday: money(d(sales.today)), revenueWeek: money(d(sales.week)), revenueMonth: money(d(sales.month)),
        grossProfit30d: money(d(gp.rev).minus(d(gp.cogs))), totalOrders: counts.orders, pendingOrders: counts.pendingOrders, awaitingApproval: counts.awaitingApproval,
        totalCustomers: counts.customers, pendingCustomers: counts.pendingCustomers, totalProducts: counts.products, inventoryValue: money(d(counts.inventoryValue)),
        outstandingReceivables: money(d(counts.receivables)), overdueReceivables: money(d(counts.overdue)), supplierPayables: money(d(counts.payables)),
      },
      lowStock, outOfStock, salesChart: chart, bestSellers: best, recentTransactions: recent, generatedAt: new Date(),
    };
  }
}
