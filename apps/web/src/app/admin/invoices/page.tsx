'use client';
import { fmt } from '@/lib/format';
import { INVOICE_STATUSES } from '@/lib/constants';
import { useList } from '@/components/use-list';
import { Badge, Card, Checkbox, PageHeader, Pagination, SearchInput, Select, Table } from '@/components/ui';

export default function InvoicesPage() {
  const l = useList('/invoices', { status: '', overdue: '' });
  return (
    <>
      <PageHeader title="Invoices" subtitle="Accounts receivable" />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 p-3">
          <SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Invoice # or customer…" />
          <Select className="w-44" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={INVOICE_STATUSES} />
          <Checkbox label="Overdue only" checked={l.filters.overdue === 'true'} onChange={(v) => l.set('overdue', v ? 'true' : '')} />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/invoices/${r.id}`} cols={[
          { key: 'number', header: 'Invoice' },
          { key: 'customer', header: 'Customer', render: (r) => r.customer?.companyName },
          { key: 'invoiceDate', header: 'Date', render: (r) => fmt.date(r.invoiceDate) },
          { key: 'dueDate', header: 'Due', render: (r) => <span className={r.balanceDue > 0 && new Date(r.dueDate) < new Date() && r.status !== 'VOID' ? 'font-medium text-red-700' : ''}>{fmt.date(r.dueDate)}</span> },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
          { key: 'total', header: 'Total', align: 'right', render: (r) => fmt.money(r.total) },
          { key: 'balanceDue', header: 'Balance', align: 'right', render: (r) => fmt.money(r.balanceDue) },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
    </>
  );
}
