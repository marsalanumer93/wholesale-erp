'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, PageHeader, Select, Table } from '@/components/ui';

export default function CountsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const { data, isLoading } = useApi<any[]>('/inventory/counts');
  const { data: whs } = useApi<any[]>('/inventory/warehouses');
  const { data: cats } = useApi<any[]>('/categories');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ warehouseId: '', categoryId: '', blindCount: true, notes: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PageHeader title="Stock counts" subtitle="Cycle and full physical counts; variances post through an adjustment" actions={can('inventory.count') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Start count</Button>} />
      <Card pad={false}>
        <Table loading={isLoading} rows={data} empty="No counts yet." rowHref={(r) => `/admin/inventory/counts/${r.id}`} cols={[
          { key: 'number', header: 'Count' }, { key: 'scope', header: 'Scope', render: (r) => fmt.label(r.scope) }, { key: 'blindCount', header: 'Blind', render: (r) => (r.blindCount ? 'Yes' : 'No') },
          { key: 'items', header: 'Items', align: 'right', render: (r) => r._count.items }, { key: 'startedAt', header: 'Started', render: (r) => fmt.dateTime(r.startedAt) },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
        ]} />
      </Card>
      <Modal open={open} title="Start stock count" onClose={() => setOpen(false)} footer={<Button loading={busy} onClick={async () => {
        setBusy(true); setErr(null);
        try { const c = await api.post('/inventory/counts', { warehouseId: f.warehouseId || whs?.[0]?.id, categoryId: f.categoryId || undefined, blindCount: f.blindCount, notes: f.notes || undefined }); router.push(`/admin/inventory/counts/${c.id}`); } catch (e) { setErr(e); } finally { setBusy(false); }
      }}>Start count</Button>}>
        <ErrorBox error={err} />
        <div className="space-y-3">
          <Field label="Warehouse"><Select value={f.warehouseId || whs?.[0]?.id || ''} onChange={(e) => setF({ ...f, warehouseId: e.target.value })} options={(whs ?? []).map((w) => ({ value: w.id, label: w.name }))} /></Field>
          <Field label="Category" hint="Leave blank for a full count"><Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })} placeholder="All products (full count)" options={(cats ?? []).map((c) => ({ value: c.id, label: c.name }))} /></Field>
          <Checkbox label="Blind count (counters don't see expected quantities)" checked={f.blindCount} onChange={(v) => setF({ ...f, blindCount: v })} />
          <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Modal>
    </>
  );
}
