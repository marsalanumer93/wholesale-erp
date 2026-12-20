'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, Checkbox, Field, Input, Modal, PageHeader, Select, Table, useAction } from '@/components/ui';

export default function WarehousesPage() {
  const { can } = useAuth();
  const whs = useApi<any[]>('/inventory/warehouses');
  const [sel, setSel] = useState<string>('');
  const wid = sel || whs.data?.[0]?.id || '';
  const locs = useApi<any[]>(wid ? `/inventory/warehouses/${wid}/locations` : null);
  const [loc, setLoc] = useState({ code: '', name: '', type: 'BIN', isPickable: true });
  const [newWh, setNewWh] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <>
      <PageHeader title="Warehouses & locations" subtitle="Designed for multiple warehouses; stock, costing and reservations are tracked per warehouse."
        actions={can('warehouse.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setNewWh({ code: '', name: '', addressLine1: '', city: '', state: '', postalCode: '' })}>Add warehouse</Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Warehouses" pad={false}>
          <ul className="divide-y divide-gray-100">
            {(whs.data ?? []).map((w) => (
              <li key={w.id}><button onClick={() => setSel(w.id)} className={`w-full px-4 py-3 text-left text-sm ${w.id === wid ? 'bg-brand-50' : 'hover:bg-gray-50'}`}>
                <div className="font-medium">{w.name} <span className="font-mono text-xs text-ink-muted">{w.code}</span></div>
                <div className="text-xs text-ink-muted">{[w.addressLine1, w.city, w.state].filter(Boolean).join(', ')} · {w._count?.locations ?? 0} locations</div>
              </button></li>
            ))}
          </ul>
        </Card>
        <Card className="lg:col-span-2" title="Locations (bins, shelves, zones)" pad={false}>
          <Table dense loading={locs.isLoading} rows={locs.data} cols={[
            { key: 'code', header: 'Code', render: (r: any) => <span className="font-mono">{r.code}</span> }, { key: 'name', header: 'Name', render: (r: any) => r.name ?? '' },
            { key: 'type', header: 'Type', render: (r: any) => r.type ?? '' }, { key: 'isPickable', header: 'Pickable', render: (r: any) => (r.isPickable ? 'Yes' : 'No') },
            { key: 'isActive', header: 'Status', render: (r: any) => <Badge status={r.isActive === false ? 'INACTIVE' : 'ACTIVE'} /> },
            ...(can('warehouse.manage') ? [{ key: 'x', header: '', render: (r: any) => <Button size="sm" variant="ghost" onClick={() => run('t' + r.id, async () => { await api.patch(`/inventory/locations/${r.id}`, { isActive: r.isActive === false }); await locs.mutate(); })}>{r.isActive === false ? 'Activate' : 'Deactivate'}</Button> }] : []),
          ]} />
          {can('warehouse.manage') && wid && (
            <div className="flex flex-wrap items-end gap-2 border-t border-gray-100 p-3">
              <Field label="Code"><Input className="w-28" value={loc.code} onChange={(e) => setLoc({ ...loc, code: e.target.value.toUpperCase() })} placeholder="A-04-02" /></Field>
              <Field label="Name"><Input className="w-40" value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} /></Field>
              <Field label="Type"><Select className="w-32" value={loc.type} onChange={(e) => setLoc({ ...loc, type: e.target.value })} options={['BIN', 'SHELF', 'ZONE', 'RECEIVING', 'SHIPPING', 'QUARANTINE']} /></Field>
              <div className="pb-2"><Checkbox label="Pickable" checked={loc.isPickable} onChange={(v) => setLoc({ ...loc, isPickable: v })} /></div>
              <Button size="sm" disabled={!loc.code} loading={busy === 'loc'} onClick={() => run('loc', async () => { await api.post(`/inventory/warehouses/${wid}/locations`, { ...loc, name: loc.name || undefined }); setLoc({ ...loc, code: '', name: '' }); await locs.mutate(); await whs.mutate(); }, 'Location added')}>Add location</Button>
            </div>
          )}
        </Card>
      </div>
      <Modal open={!!newWh} title="Add warehouse" onClose={() => setNewWh(null)} footer={<Button loading={busy === 'wh'} disabled={!newWh?.code || !newWh?.name} onClick={() => run('wh', async () => { await api.post('/inventory/warehouses', Object.fromEntries(Object.entries(newWh).filter(([, v]) => v))); setNewWh(null); await whs.mutate(); }, 'Warehouse added')}>Save</Button>}>
        {newWh && <div className="grid grid-cols-2 gap-3">
          {(['code', 'name', 'addressLine1', 'city', 'state', 'postalCode'] as const).map((k) => <Field key={k} label={k === 'addressLine1' ? 'Address' : k === 'postalCode' ? 'ZIP' : k[0].toUpperCase() + k.slice(1)}><Input value={newWh[k]} onChange={(e) => setNewWh({ ...newWh, [k]: e.target.value })} /></Field>)}
        </div>}
      </Modal>
    </>
  );
}
