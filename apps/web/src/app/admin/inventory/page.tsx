'use client';
import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { daysAgoISO, fmt, todayISO, toNum } from '@/lib/format';
import { useList } from '@/components/use-list';
import { MovementsTab } from '@/components/movements';
import { BarList, ChartOrTable } from '@/components/charts';
import { Badge, Card, Input, PageHeader, Pagination, SearchInput, Select, Spinner, Table, Tabs } from '@/components/ui';

export default function InventoryPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('stock');
  return (
    <>
      <PageHeader title="Inventory" subtitle="Balances come only from the inventory ledger — every change is a posted, audited transaction." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'stock', label: 'Stock levels' }, { key: 'movements', label: 'Movement history' }, { key: 'expiring', label: 'Expiring batches' },
        ...(can('product.view_cost') ? [{ key: 'valuation', label: 'Valuation' }] : []), ...(can('inventory.reconcile') ? [{ key: 'recon', label: 'Ledger check' }] : []),
      ]} />
      {tab === 'stock' && <StockTab />}
      {tab === 'movements' && <MovementsTab />}
      {tab === 'expiring' && <ExpiringTab />}
      {tab === 'valuation' && <ValuationTab />}
      {tab === 'recon' && <ReconTab />}
    </>
  );
}

function StockTab() {
  const { can } = useAuth();
  const l = useList('/inventory/stock', { filter: '' }, 50);
  useEffect(() => { const f = new URLSearchParams(window.location.search).get('filter'); if (f) l.set('filter', f); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card pad={false}>
      <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
        <SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Name, SKU or scan barcode…" />
        <Select className="w-44" value={l.filters.filter} onChange={(e) => l.set('filter', e.target.value)} placeholder="All items" options={[{ value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }]} />
      </div>
      <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/inventory/${r.variantId}`} cols={[
        { key: 'sku', header: 'SKU' }, { key: 'name', header: 'Product', render: (r) => <>{r.name}{r.variantName && <span className="text-ink-muted"> · {r.variantName}</span>}</> },
        { key: 'onHand', header: 'On hand', align: 'right', render: (r) => fmt.qty(r.onHand) },
        { key: 'reserved', header: 'Reserved', align: 'right', render: (r) => fmt.qty(r.reserved) },
        { key: 'available', header: 'Available', align: 'right', render: (r) => <span className={toNum(r.available) <= 0 ? 'font-medium text-red-700' : toNum(r.available) <= toNum(r.minStockLevel) ? 'font-medium text-amber-700' : ''}>{fmt.qty(r.available)}</span> },
        { key: 'incoming', header: 'Incoming', align: 'right', render: (r) => fmt.qty(r.incoming) },
        { key: 'backordered', header: 'Backordered', align: 'right', render: (r) => fmt.qty(r.backordered) },
        { key: 'damaged', header: 'Damaged', align: 'right', render: (r) => fmt.qty(r.damaged) },
        { key: 'minStockLevel', header: 'Min', align: 'right', render: (r) => fmt.qty(r.minStockLevel) },
        { key: 'unit', header: 'Unit' },
        ...(can('product.view_cost') ? [
          { key: 'averageCost', header: 'Avg cost', align: 'right' as const, render: (r: any) => fmt.price(r.averageCost) },
          { key: 'value', header: 'Value', align: 'right' as const, render: (r: any) => fmt.money(r.value) },
        ] : []),
      ]} />
      <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
    </Card>
  );
}

function ExpiringTab() {
  const [days, setDays] = useState('60');
  const { data, isLoading } = useApi<any[]>(`/inventory/batches/expiring?days=${days}`);
  return (
    <Card pad={false}>
      <div className="flex items-center gap-2 border-b border-gray-100 p-3 text-sm">Expiring within <Select aria-label="Days" className="w-28" value={days} onChange={(e) => setDays(e.target.value)} options={['30', '60', '90', '180'].map((d) => ({ value: d, label: `${d} days` }))} /></div>
      <Table loading={isLoading} rows={data} empty="No batches expiring in this window." cols={[
        { key: 'sku', header: 'SKU', render: (r) => r.variant.sku }, { key: 'name', header: 'Product', render: (r) => r.variant.product.name },
        { key: 'batch', header: 'Batch', render: (r) => r.batch.batchNumber }, { key: 'exp', header: 'Expires', render: (r) => { const d = new Date(r.batch.expiryDate); return <span className={d < new Date() ? 'font-medium text-red-700' : ''}>{fmt.date(d)}</span>; } },
        { key: 'loc', header: 'Bin', render: (r) => r.location?.code ?? 'Unassigned' }, { key: 'quantity', header: 'Qty', align: 'right', render: (r) => fmt.qty(r.quantity) },
      ]} />
    </Card>
  );
}

function ValuationTab() {
  const { data } = useApi<any>('/inventory/valuation');
  if (!data) return <Spinner />;
  return (
    <Card title={`Inventory value at weighted-average cost: ${fmt.money(data.total)}`}>
      <ChartOrTable
        chart={<BarList rows={data.byCategory.map((c: any) => ({ label: c.category ?? 'Uncategorized', sub: `${c.skus} SKUs`, value: toNum(c.value) }))} />}
        table={<Table dense rows={data.byCategory} cols={[{ key: 'category', header: 'Category' }, { key: 'skus', header: 'SKUs', align: 'right' }, { key: 'units', header: 'Units', align: 'right', render: (r: any) => fmt.qty(r.units) }, { key: 'value', header: 'Value', align: 'right', render: (r: any) => fmt.money(r.value) }]} />}
      />
    </Card>
  );
}

function ReconTab() {
  const { data } = useApi<any>('/inventory/reconciliation');
  if (!data) return <Spinner />;
  return (
    <Card title="Ledger reconciliation">
      {data.inBalance
        ? <p className="flex items-center gap-2 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5" />Every balance matches the sum of its ledger transactions.</p>
        : <>
          <p className="mb-3 flex items-center gap-2 text-sm text-red-800"><AlertTriangle className="h-5 w-5" />{data.differences.length} balance(s) differ from the ledger. Investigate before posting further adjustments.</p>
          <Table dense rows={data.differences} cols={Object.keys(data.differences[0] ?? {}).map((k) => ({ key: k, header: fmt.label(k), render: (r: any) => String(r[k]) }))} />
        </>}
      <p className="mt-3 text-xs text-ink-muted">Checked live: on-hand and damaged quantities in every balance row are recomputed from the append-only ledger. <Badge tone="gray">Read-only</Badge></p>
    </Card>
  );
}
