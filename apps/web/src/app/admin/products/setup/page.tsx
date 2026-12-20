'use client';
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Button, Card, Field, Input, PageHeader, Select, Table, useAction } from '@/components/ui';

export default function CatalogSetup() {
  const { can } = useAuth();
  const cats = useApi<any[]>('/categories');
  const brands = useApi<any[]>('/brands');
  const units = useApi<any[]>('/units');
  const { busy, run } = useAction();
  const [c, setC] = useState({ name: '', parentId: '' });
  const [b, setB] = useState('');
  const [u, setU] = useState({ code: '', name: '' });
  return (
    <>
      <PageHeader title="Categories, brands & units" back="/admin/products" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Categories" pad={false}>
          <Table dense rows={cats.data} cols={[
            { key: 'name', header: 'Name', render: (r: any) => r.parentId ? <span className="pl-4 text-ink-muted">↳ <span className="text-ink">{r.name}</span></span> : <span className="font-medium">{r.name}</span> },
            { key: 'n', header: 'Products', align: 'right', render: (r: any) => r._count?.products ?? 0 },
            ...(can('product.archive') ? [{ key: 'x', header: '', render: (r: any) => <button aria-label={`Delete ${r.name}`} onClick={() => run('del', async () => { await api.del(`/categories/${r.id}`); await cats.mutate(); }, 'Category removed')}><Trash2 className="h-4 w-4 text-ink-faint hover:text-red-600" /></button> }] : []),
          ]} />
          {can('product.create') && (
            <div className="space-y-2 border-t border-gray-100 p-3">
              <Field label="New category"><Input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
              <Select aria-label="Parent category" value={c.parentId} onChange={(e) => setC({ ...c, parentId: e.target.value })} placeholder="Top level" options={(cats.data ?? []).filter((x) => !x.parentId).map((x) => ({ value: x.id, label: `Under ${x.name}` }))} />
              <Button size="sm" disabled={!c.name} loading={busy === 'c'} onClick={() => run('c', async () => { await api.post('/categories', { name: c.name, parentId: c.parentId || undefined }); setC({ name: '', parentId: '' }); await cats.mutate(); }, 'Category added')}>Add category</Button>
            </div>
          )}
        </Card>
        <Card title="Brands" pad={false}>
          <Table dense rows={brands.data} cols={[{ key: 'name', header: 'Name' }]} />
          {can('product.create') && (
            <div className="flex items-end gap-2 border-t border-gray-100 p-3">
              <Field label="New brand" className="flex-1"><Input value={b} onChange={(e) => setB(e.target.value)} /></Field>
              <Button size="sm" disabled={!b} loading={busy === 'b'} onClick={() => run('b', async () => { await api.post('/brands', { name: b }); setB(''); await brands.mutate(); }, 'Brand added')}>Add</Button>
            </div>
          )}
        </Card>
        <Card title="Units of measure" pad={false}>
          <Table dense rows={units.data} cols={[{ key: 'code', header: 'Code', render: (r: any) => <span className="font-mono">{r.code}</span> }, { key: 'name', header: 'Name' }]} />
          {can('product.create') && (
            <div className="flex items-end gap-2 border-t border-gray-100 p-3">
              <Field label="Code"><Input className="w-20" value={u.code} onChange={(e) => setU({ ...u, code: e.target.value.toUpperCase() })} /></Field>
              <Field label="Name" className="flex-1"><Input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></Field>
              <Button size="sm" disabled={!u.code || !u.name} loading={busy === 'u'} onClick={() => run('u', async () => { await api.post('/units', u); setU({ code: '', name: '' }); await units.mutate(); }, 'Unit added')}>Add</Button>
            </div>
          )}
          <p className="border-t border-gray-100 p-3 text-xs text-ink-muted">How many base units each pack holds is set per product (e.g. 1 Case = 24 Pieces).</p>
        </Card>
      </div>
    </>
  );
}
