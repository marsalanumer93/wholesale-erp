'use client';
import { useAuth } from '@/lib/auth';
import { daysAgoISO, fmt, todayISO, toNum } from '@/lib/format';
import { useList } from './use-list';
import { Card, Input, Pagination, Select, Table } from './ui';

/** Paged inventory ledger, optionally for one variant. */
export function MovementsTab({ variantId }: { variantId?: string }) {
  const { can } = useAuth();
  const l = useList('/inventory/movements', { variantId: variantId ?? '', type: '', from: daysAgoISO(30), to: todayISO() + 'T23:59:59' }, 50);
  const types = ['PURCHASE_RECEIPT', 'PURCHASE_RETURN', 'SALE_SHIPMENT', 'SALES_RETURN_RESTOCK', 'SALES_RETURN_DAMAGED', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'COUNT_GAIN', 'COUNT_LOSS', 'DAMAGE_WRITE_OFF', 'MARK_DAMAGED', 'OPENING_BALANCE'];
  return (
    <Card pad={false}>
      <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
        <Select className="w-56" value={l.filters.type} onChange={(e) => l.set('type', e.target.value)} placeholder="All movement types" options={types} />
        <Input aria-label="From" type="date" className="w-40" value={l.filters.from} onChange={(e) => l.set('from', e.target.value)} />
        <Input aria-label="To" type="date" className="w-40" value={l.filters.to.slice(0, 10)} onChange={(e) => l.set('to', e.target.value ? e.target.value + 'T23:59:59' : '')} />
      </div>
      <Table dense loading={l.isLoading} rows={l.rows} empty="No movements in this period." cols={[
        { key: 'occurredAt', header: 'When', render: (r) => fmt.dateTime(r.occurredAt) }, { key: 'sequence', header: '#', align: 'right' },
        ...(variantId ? [] : [{ key: 'sku', header: 'SKU', render: (r: any) => r.variant?.sku }]),
        { key: 'type', header: 'Type', render: (r) => fmt.label(r.type) }, { key: 'bucket', header: 'Bucket', render: (r) => fmt.label(r.bucket) },
        { key: 'quantity', header: 'Qty', align: 'right', render: (r) => <span className={toNum(r.quantity) < 0 ? 'text-red-700' : 'text-emerald-700'}>{toNum(r.quantity) > 0 ? '+' : ''}{fmt.qty(r.quantity)}</span> },
        { key: 'qtyAfter', header: 'Balance after', align: 'right', render: (r) => fmt.qty(r.qtyAfter) },
        ...(can('product.view_cost') ? [{ key: 'unitCost', header: 'Unit cost', align: 'right' as const, render: (r: any) => fmt.price(r.unitCost) }, { key: 'avg', header: 'Avg after', align: 'right' as const, render: (r: any) => fmt.price(r.avgCostAfter) }] : []),
        { key: 'batch', header: 'Batch', render: (r) => r.batch?.batchNumber ?? '' }, { key: 'source', header: 'Source', render: (r) => fmt.label(r.sourceType) }, { key: 'reason', header: 'Reason', render: (r) => r.reason ?? '' },
      ]} />
      <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
    </Card>
  );
}

