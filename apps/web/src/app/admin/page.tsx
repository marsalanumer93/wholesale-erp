'use client';
import Link from 'next/link';
import { AlertTriangle, PackageX } from 'lucide-react';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { Badge, Card, ErrorBox, PageHeader, Spinner, Stat, Table } from '@/components/ui';
import { BarList, ChartOrTable, TrendChart } from '@/components/charts';

export default function DashboardPage() {
  const { can } = useAuth();
  const { data, error } = useApi<any>(can('dashboard.view') ? '/dashboard' : null, { refreshInterval: 60_000 });
  if (!can('dashboard.view')) return <PageHeader title="Welcome" subtitle="Use the menu to get started." />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  const k = data.kpis;
  const series = data.salesChart.map((d: any) => ({ day: d.day, value: toNum(d.sales), sub: `${d.invoices} invoice${d.invoices === 1 ? '' : 's'}` }));
  const total30 = series.reduce((s: number, d: any) => s + d.value, 0);

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Updated ${fmt.dateTime(data.generatedAt)}`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Revenue this month" value={fmt.money(k.revenueMonth)} sub={`Today ${fmt.money(k.revenueToday)} · This week ${fmt.money(k.revenueWeek)}`} />
        <Stat label="Gross profit (30 days)" value={k.grossProfit30d === null ? '—' : fmt.money(k.grossProfit30d)} sub="Revenue less cost of goods sold" />
        <Stat label="Open orders" value={k.pendingOrders} sub={`${k.awaitingApproval} awaiting approval`} href="/admin/orders" tone={k.awaitingApproval > 0 ? 'warn' : undefined} />
        <Stat label="Accounts receivable" value={fmt.money(k.outstandingReceivables)} sub={`${fmt.money(k.overdueReceivables)} overdue`} href="/admin/invoices" tone={toNum(k.overdueReceivables) > 0 ? 'bad' : undefined} />
        <Stat label="Inventory value" value={k.inventoryValue === null ? '—' : fmt.money(k.inventoryValue)} sub={`${k.totalProducts} active products`} href="/admin/inventory" />
        <Stat label="Supplier payables" value={k.supplierPayables === null ? '—' : fmt.money(k.supplierPayables)} href="/admin/bills" />
        <Stat label="Customers" value={k.totalCustomers} sub={`${k.pendingCustomers} pending approval`} href="/admin/customers" tone={k.pendingCustomers > 0 ? 'warn' : undefined} />
        <Stat label="Total sales (all time)" value={fmt.money(k.totalSales)} sub={`${k.totalOrders} orders`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={<>Daily sales, last 30 days <span className="ml-2 font-normal text-ink-muted">{fmt.money(total30)} total</span></>}>
          <ChartOrTable
            chart={<TrendChart data={series} label="Daily invoiced sales" />}
            table={<Table dense cols={[{ key: 'day', header: 'Date', render: (r: any) => fmt.date(r.day + 'T00:00:00') }, { key: 'invoices', header: 'Invoices', align: 'right' }, { key: 'sales', header: 'Sales', align: 'right', render: (r: any) => fmt.money(r.sales) }]} rows={[...data.salesChart].reverse()} />}
          />
        </Card>
        <Card title="Best sellers, last 30 days">
          {data.bestSellers.length === 0 ? <p className="py-8 text-center text-sm text-ink-muted">No invoiced sales in the last 30 days.</p> : (
            <ChartOrTable
              chart={<BarList rows={data.bestSellers.map((b: any) => ({ label: b.name, sub: b.sku, value: toNum(b.revenue), hint: `${fmt.qty(b.qty)} units` }))} />}
              table={<Table dense cols={[{ key: 'sku', header: 'SKU' }, { key: 'qty', header: 'Units', align: 'right', render: (r: any) => fmt.qty(r.qty) }, { key: 'revenue', header: 'Revenue', align: 'right', render: (r: any) => fmt.money(r.revenue) }]} rows={data.bestSellers} />}
            />
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={<span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-amber-600" />Low stock</span>} actions={<Link className="text-xs text-brand-700 hover:underline" href="/admin/inventory?filter=low">View all</Link>} pad={false}>
          <Table dense rows={data.lowStock} empty="No items below their minimum level." rowHref={(r: any) => `/admin/inventory/${r.id}`} cols={[
            { key: 'sku', header: 'SKU' }, { key: 'name', header: 'Product' },
            { key: 'available', header: 'Available', align: 'right', render: (r: any) => fmt.qty(r.available) },
            { key: 'minStockLevel', header: 'Minimum', align: 'right', render: (r: any) => fmt.qty(r.minStockLevel) },
            { key: 'incoming', header: 'Incoming', align: 'right', render: (r: any) => fmt.qty(r.incoming) },
          ]} />
        </Card>
        <Card title={<span className="inline-flex items-center gap-1.5"><PackageX className="h-4 w-4 text-red-600" />Out of stock</span>} actions={<Link className="text-xs text-brand-700 hover:underline" href="/admin/inventory?filter=out">View all</Link>} pad={false}>
          <Table dense rows={data.outOfStock} empty="Everything is in stock." rowHref={(r: any) => `/admin/inventory/${r.id}`} cols={[
            { key: 'sku', header: 'SKU' }, { key: 'name', header: 'Product' }, { key: 'incoming', header: 'Incoming', align: 'right', render: (r: any) => fmt.qty(r.incoming) },
          ]} />
        </Card>
      </div>

      <Card className="mt-4" title="Recent transactions" pad={false}>
        <Table dense rows={data.recentTransactions} rowHref={(r: any) => r.kind === 'ORDER' ? `/admin/orders/${r.id}` : r.kind === 'PAYMENT' ? `/admin/payments?focus=${r.id}` : `/admin/purchase-orders?receipt=${r.id}`} cols={[
          { key: 'number', header: 'Document' }, { key: 'kind', header: 'Type', render: (r: any) => fmt.label(r.kind) }, { key: 'party', header: 'Customer / supplier' },
          { key: 'status', header: 'Status', render: (r: any) => <Badge status={r.status} /> }, { key: 'amount', header: 'Amount', align: 'right', render: (r: any) => fmt.money(r.amount) },
          { key: 'at', header: 'When', render: (r: any) => fmt.dateTime(r.at) },
        ]} />
      </Card>
    </>
  );
}
