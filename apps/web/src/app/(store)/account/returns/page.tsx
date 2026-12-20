'use client';
import { useApi } from '@/lib/hooks';
import { fmt, toNum } from '@/lib/format';
import { Badge, Card, ErrorBox, Table } from '@/components/ui';

export default function MyReturnsPage() {
  const { data, error, isLoading } = useApi<any[]>('/store/returns');
  return (
    <>
      <ErrorBox error={error} />
      <Card pad={false} title="Returns">
        <Table loading={isLoading} rows={data} empty="No returns. Start a return from an order’s page." cols={[
          { key: 'number', header: 'RMA', render: (r) => <span className="font-mono">{r.number}</span> }, { key: 'createdAt', header: 'Requested', render: (r) => fmt.date(r.createdAt) },
          { key: 'reason', header: 'Reason' }, { key: 'items', header: 'Units', align: 'right', render: (r) => fmt.qty(r.items.reduce((s: number, i: any) => s + toNum(i.requestedBaseQty), 0)) },
          { key: 'credit', header: 'Credit', align: 'right', render: (r) => r.creditNote ? <span>{fmt.money(r.creditNote.total)} <span className="font-mono text-xs text-ink-muted">{r.creditNote.number}</span></span> : '—' },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
        ]} />
      </Card>
      <p className="mt-3 text-sm text-ink-muted">Approved returns are credited to your account and applied to open invoices, or refunded to your original payment method.</p>
    </>
  );
}
