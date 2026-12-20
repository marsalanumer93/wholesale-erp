'use client';
import { Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { PO_STATUSES } from '@/lib/constants';
import { useList } from '@/components/use-list';
import { SupplierSelect } from '@/components/pickers';
import { Badge, Card, LinkButton, PageHeader, Pagination, Select, Table } from '@/components/ui';

export default function PurchaseOrdersPage() {
  const { can } = useAuth();
  const l = useList('/purchase-orders', { status: '', supplierId: '' });
  return (
    <>
      <PageHeader title="Purchase orders" subtitle="Inventory increases only when accepted goods are received against a PO." actions={can('po.create') && <LinkButton variant="primary" href="/admin/purchase-orders/new" icon={<Plus className="h-4 w-4" />}>New purchase order</LinkButton>} />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
          <Select className="w-52" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={PO_STATUSES} />
          <SupplierSelect className="w-64" value={l.filters.supplierId} onChange={(v) => l.set('supplierId', v)} allowEmpty="All suppliers" />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/purchase-orders/${r.id}`} cols={[
          { key: 'number', header: 'PO' }, { key: 'supplier', header: 'Supplier', render: (r) => r.supplier?.name },
          { key: 'orderDate', header: 'Ordered', render: (r) => fmt.date(r.orderDate) }, { key: 'expectedDate', header: 'Expected', render: (r) => fmt.date(r.expectedDate) },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> }, { key: 'total', header: 'Total', align: 'right', render: (r) => fmt.money(r.total) },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
    </>
  );
}
