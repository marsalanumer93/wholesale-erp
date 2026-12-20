'use client';
import { Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { CUSTOMER_STATUSES } from '@/lib/constants';
import { useList } from '@/components/use-list';
import { Badge, Card, LinkButton, PageHeader, Pagination, SearchInput, Select, Table } from '@/components/ui';

export default function CustomersPage() {
  const { can } = useAuth();
  const l = useList('/customers', { status: '' });
  return (
    <>
      <PageHeader title="Customers" subtitle="Business accounts, terms and credit" actions={can('customer.manage') && <LinkButton variant="primary" href="/admin/customers/new" icon={<Plus className="h-4 w-4" />}>New customer</LinkButton>} />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
          <SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Company, code or email…" />
          <Select className="w-48" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={CUSTOMER_STATUSES} />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/customers/${r.id}`} cols={[
          { key: 'code', header: 'Code' },
          { key: 'companyName', header: 'Company' },
          { key: 'email', header: 'Email' },
          { key: 'group', header: 'Group', render: (r) => r.group?.name ?? '—' },
          { key: 'rep', header: 'Sales rep', render: (r) => r.salesRep ? fmt.name(r.salesRep.user) : '—' },
          { key: 'paymentTerms', header: 'Terms', render: (r) => fmt.label(r.paymentTerms) },
          { key: 'limit', header: 'Credit limit', align: 'right', render: (r) => fmt.money(r.creditAccount?.creditLimit) },
          { key: 'ar', header: 'AR balance', align: 'right', render: (r) => fmt.money(r.creditAccount?.arBalance) },
          { key: 'status', header: 'Status', render: (r) => <>{<Badge status={r.status} />}{r.creditAccount?.creditHold && <span className="ml-1"><Badge tone="red">Credit hold</Badge></span>}</> },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
    </>
  );
}
