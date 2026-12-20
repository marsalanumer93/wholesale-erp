'use client';
import { Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { ORDER_STATUSES } from '@/lib/constants';
import { fmt } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Card, LinkButton, PageHeader, Pagination, SearchInput, Select, Table } from '@/components/ui';


export default function OrdersPage() {
  const { can } = useAuth();
  const l = useList('/orders', { status: '' });
  return (
    <>
      <PageHeader title="Sales orders" subtitle="Manual and online orders" actions={can('order.create') && <LinkButton variant="primary" href="/admin/orders/new" icon={<Plus className="h-4 w-4" />}>New order</LinkButton>} />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
          <SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Order #, customer PO, customer…" />
          <Select className="w-52" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={ORDER_STATUSES} />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/orders/${r.id}`} cols={[
          { key: 'number', header: 'Order' },
          { key: 'customer', header: 'Customer', render: (r) => r.customer?.companyName },
          { key: 'orderDate', header: 'Date', render: (r) => fmt.date(r.orderDate) },
          { key: 'channel', header: 'Channel', render: (r) => fmt.label(r.channel) },
          { key: 'paymentTerms', header: 'Terms', render: (r) => fmt.label(r.paymentTerms) },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
          { key: 'total', header: 'Total', align: 'right', render: (r) => fmt.money(r.total) },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
    </>
  );
}
