'use client';
import { useState } from 'react';
import { useApi } from '@/lib/hooks';
import { fmt } from '@/lib/format';
import { Badge, Card, PageHeader, Select, Table } from '@/components/ui';

export default function ReturnsPage() {
  const [status, setStatus] = useState('');
  const { data, isLoading } = useApi<any[]>(`/returns${status ? `?status=${status}` : ''}`);
  return (
    <>
      <PageHeader title="Returns" subtitle="Return authorizations (RMA), inspection and credit" />
      <Card pad={false}>
        <div className="border-b border-gray-100 p-3"><Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={['REQUESTED', 'AUTHORIZED', 'REJECTED', 'RECEIVED', 'INSPECTED', 'COMPLETED', 'CANCELLED']} /></div>
        <Table loading={isLoading} rows={data} empty="No returns." rowHref={(r) => `/admin/returns/${r.id}`} cols={[
          { key: 'number', header: 'RMA' }, { key: 'customer', header: 'Customer', render: (r) => r.customer?.companyName }, { key: 'order', header: 'Order', render: (r) => r.salesOrder?.number },
          { key: 'reason', header: 'Reason' }, { key: 'resolution', header: 'Resolution', render: (r) => fmt.label(r.resolution) },
          { key: 'createdAt', header: 'Requested', render: (r) => fmt.date(r.createdAt) }, { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
          { key: 'credit', header: 'Credit note', render: (r) => r.creditNote ? `${r.creditNote.number} · ${fmt.money(r.creditNote.total)}` : '—' },
        ]} />
      </Card>
    </>
  );
}
