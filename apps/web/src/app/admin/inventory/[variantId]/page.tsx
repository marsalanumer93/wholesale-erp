'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { MovementsTab } from '@/components/movements';
import { Card, PageHeader, Spinner, Stat, Table } from '@/components/ui';

export default function StockCard() {
  const { variantId } = useParams<{ variantId: string }>();
  const { can } = useAuth();
  const { data } = useApi<any>(`/inventory/stock/${variantId}`);
  if (!data) return <Spinner />;
  const b = data.balances[0];
  const v = data.variant;
  return (
    <>
      <PageHeader back="/admin/inventory" title={`Stock card · ${v.sku}`} subtitle={<>{v.product.name}{v.name ? ` · ${v.name}` : ''} · min {fmt.qty(v.minStockLevel)} · reorder {fmt.qty(v.reorderQty)} · <Link className="text-brand-700 hover:underline" href={`/admin/products/${v.productId}`}>Product</Link></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="On hand" value={fmt.qty(b?.onHandQty ?? 0)} />
        <Stat label="Reserved" value={fmt.qty(b?.reservedQty ?? 0)} />
        <Stat label="Available" value={fmt.qty(toNum(b?.onHandQty) - toNum(b?.reservedQty))} />
        <Stat label="Incoming (open POs)" value={fmt.qty(b?.incomingQty ?? 0)} />
        <Stat label="Damaged" value={fmt.qty(b?.damagedQty ?? 0)} />
        {can('product.view_cost') && <Stat label="Weighted avg cost" value={fmt.price(b?.averageCost ?? 0)} sub={`Value ${fmt.money(b?.totalValue ?? 0)}`} />}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Bin locations" pad={false}>
          <Table dense rows={data.bins} empty="No stock in bins." cols={[
            { key: 'loc', header: 'Bin', render: (r: any) => r.location?.code ?? 'Unassigned' }, { key: 'bucket', header: 'Bucket', render: (r: any) => fmt.label(r.bucket) },
            { key: 'batch', header: 'Batch', render: (r: any) => r.batch ? `${r.batch.batchNumber}${r.batch.expiryDate ? ` · exp ${fmt.date(r.batch.expiryDate)}` : ''}` : '—' },
            { key: 'quantity', header: 'Qty', align: 'right', render: (r: any) => fmt.qty(r.quantity) },
          ]} />
        </Card>
        <Card title="Active reservations" pad={false}>
          <Table dense rows={data.reservations} empty="Nothing reserved." cols={[
            { key: 'o', header: 'Order', render: (r: any) => <Link className="text-brand-700 hover:underline" href={`/admin/orders/${r.salesOrderId}`}>{r.salesOrder.number}</Link> },
            { key: 'c', header: 'Customer', render: (r: any) => r.salesOrder.customer.companyName }, { key: 'quantity', header: 'Qty', align: 'right', render: (r: any) => fmt.qty(r.quantity) },
            { key: 'createdAt', header: 'Since', render: (r: any) => fmt.date(r.createdAt) },
          ]} />
        </Card>
      </div>
      {can('product.view_cost') && (
        <Card className="mt-4" title="Cost history (weighted average)" pad={false}>
          <Table dense rows={data.costHistory} empty="No cost changes yet." cols={[
            { key: 'createdAt', header: 'When', render: (r: any) => fmt.dateTime(r.createdAt) },
            { key: 'qtyBefore', header: 'Qty before', align: 'right', render: (r: any) => fmt.qty(r.qtyBefore) },
            { key: 'avgCostBefore', header: 'Avg before', align: 'right', render: (r: any) => fmt.price(r.avgCostBefore) },
            { key: 'qtyIn', header: 'Qty received', align: 'right', render: (r: any) => fmt.qty(r.qtyIn) },
            { key: 'unitCostIn', header: 'Landed cost', align: 'right', render: (r: any) => fmt.price(r.unitCostIn) },
            { key: 'qtyAfter', header: 'Qty after', align: 'right', render: (r: any) => fmt.qty(r.qtyAfter) },
            { key: 'avgCostAfter', header: 'New avg', align: 'right', render: (r: any) => <span className="font-medium">{fmt.price(r.avgCostAfter)}</span> },
          ]} />
        </Card>
      )}
      <h2 className="mb-2 mt-6 text-sm font-semibold">Ledger</h2>
      <MovementsTab variantId={variantId} />
    </>
  );
}
