'use client';
import { useList } from '@/components/use-list';
import { fmt } from '@/lib/format';
import { Badge, Card, Pagination, SearchInput, Table } from '@/components/ui';

export default function MyOrdersPage() {
  const list = useList('/store/orders', { search: '' }, 20);
  return (
    <Card pad={false} title="Orders">
      <div className="border-b border-gray-100 px-4 py-3"><SearchInput value={list.filters.search} onChange={(v) => list.set('search', v)} placeholder="Order or PO number" /></div>
      <Table loading={list.isLoading} rows={list.rows} rowHref={(o) => `/account/orders/${o.id}`} empty="No orders yet." cols={[
        { key: 'number', header: 'Order', render: (o) => <span className="font-mono">{o.number}</span> }, { key: 'orderDate', header: 'Placed', render: (o) => fmt.date(o.orderDate) },
        { key: 'customerPo', header: 'Your PO', render: (o) => o.customerPo ?? '' }, { key: 'deliveryMethod', header: 'Delivery', render: (o) => fmt.label(o.deliveryMethod) },
        { key: 'total', header: 'Total', align: 'right', render: (o) => fmt.money(o.total) }, { key: 'status', header: 'Status', render: (o) => <Badge status={o.status} /> },
      ]} />
      <Pagination page={list.page} pageSize={20} total={list.total} onPage={list.setPage} />
    </Card>
  );
}
