'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Button, Card, ErrorBox, Modal, PageHeader, Pagination, SearchInput, Table } from '@/components/ui';
import { SupplierFields, supplierFrom, supplierPayload } from './supplier-form';

export default function SuppliersPage() {
  const { can } = useAuth();
  const router = useRouter();
  const l = useList('/suppliers');
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<any>(null);
  return (
    <>
      <PageHeader title="Suppliers" actions={can('supplier.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setF(supplierFrom())}>New supplier</Button>} />
      <Card pad={false}>
        <div className="border-b border-gray-100 p-3"><SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Name or code…" /></div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/suppliers/${r.id}`} cols={[
          { key: 'code', header: 'Code' }, { key: 'name', header: 'Name' }, { key: 'contactName', header: 'Contact', render: (r) => [r.contactName, r.email].filter(Boolean).join(' · ') || '—' },
          { key: 'paymentTerms', header: 'Terms', render: (r) => fmt.label(r.paymentTerms) }, { key: 'leadTimeDays', header: 'Lead time', render: (r) => r.leadTimeDays ? `${r.leadTimeDays} days` : '—' },
          { key: 'apBalance', header: 'We owe', align: 'right', render: (r) => fmt.money(r.apBalance) }, { key: 'isActive', header: 'Status', render: (r) => <Badge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
      <Modal open={!!f} wide title="New supplier" onClose={() => setF(null)} footer={<Button disabled={!f?.name} onClick={async () => { setErr(null); try { const s = await api.post('/suppliers', supplierPayload(f!)); router.push(`/admin/suppliers/${s.id}`); } catch (e) { setErr(e); } }}>Create supplier</Button>}>
        <ErrorBox error={err} />{f && <SupplierFields f={f} setF={setF} />}
      </Modal>
    </>
  );
}
