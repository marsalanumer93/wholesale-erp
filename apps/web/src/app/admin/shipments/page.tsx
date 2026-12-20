'use client';
import { fmt } from '@/lib/format';
import { SHIPMENT_STATUSES } from '@/lib/constants';
import { useApi } from '@/lib/hooks';
import { useList } from '@/components/use-list';
import { Badge, Card, Input, PageHeader, Pagination, Select, Table } from '@/components/ui';

export default function ShipmentsPage() {
  const l = useList('/shipments', { status: '', driverId: '', date: '' });
  const { data: drivers } = useApi<any[]>('/admin/drivers');
  return (
    <>
      <PageHeader title="Shipments" subtitle="Picking, packing, dispatch and delivery" />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
          <Select className="w-48" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={SHIPMENT_STATUSES} />
          <Select className="w-48" value={l.filters.driverId} onChange={(e) => l.set('driverId', e.target.value)} placeholder="All drivers" options={(drivers ?? []).map((d) => ({ value: d.id, label: fmt.name(d.user) }))} />
          <Input aria-label="Scheduled date" type="date" className="w-44" value={l.filters.date} onChange={(e) => l.set('date', e.target.value)} />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/shipments/${r.id}`} cols={[
          { key: 'number', header: 'Shipment' },
          { key: 'order', header: 'Order', render: (r) => r.salesOrder?.number },
          { key: 'customer', header: 'Customer', render: (r) => r.salesOrder?.customer?.companyName },
          { key: 'deliveryMethod', header: 'Method', render: (r) => fmt.label(r.deliveryMethod) },
          { key: 'who', header: 'Driver / carrier', render: (r) => r.driver ? fmt.name(r.driver.user) : r.carrier ?? '—' },
          { key: 'scheduledDate', header: 'Scheduled', render: (r) => fmt.date(r.scheduledDate) },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
    </>
  );
}
