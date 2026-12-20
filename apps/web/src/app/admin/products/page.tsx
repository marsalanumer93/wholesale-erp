'use client';
import { useRef, useState } from 'react';
import { Download, Plus, Settings2, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Button, Card, ErrorBox, LinkButton, Modal, PageHeader, Pagination, SearchInput, Select, Table } from '@/components/ui';

export default function ProductsPage() {
  const { can } = useAuth();
  const l = useList('/products', { status: 'ACTIVE', categoryId: '' });
  const { data: cats } = useApi<any[]>('/categories');
  const [importing, setImporting] = useState(false);
  return (
    <>
      <PageHeader title="Products" subtitle="Catalog, variants, pack sizes and barcodes" actions={<>
        {can('product.create') && <LinkButton href="/admin/products/setup" icon={<Settings2 className="h-4 w-4" />}>Categories, brands &amp; units</LinkButton>}
        {can('product.import') && <>
          <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={() => api.download('/products/export.csv', 'products.csv')}>Export CSV</Button>
          <Button variant="secondary" icon={<Upload className="h-4 w-4" />} onClick={() => setImporting(true)}>Import</Button>
        </>}
        {can('product.create') && <LinkButton variant="primary" href="/admin/products/new" icon={<Plus className="h-4 w-4" />}>New product</LinkButton>}
      </>} />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-gray-100 p-3">
          <SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Name, SKU or barcode…" />
          <Select className="w-44" value={l.filters.status} onChange={(e) => l.set('status', e.target.value)} placeholder="All statuses" options={['ACTIVE', 'DRAFT', 'ARCHIVED']} />
          <Select className="w-52" value={l.filters.categoryId} onChange={(e) => l.set('categoryId', e.target.value)} placeholder="All categories" options={(cats ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        </div>
        <Table loading={l.isLoading} rows={l.rows} rowHref={(r) => `/admin/products/${r.id}`} cols={[
          { key: 'name', header: 'Product' },
          { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs">{r.variants.map((v: any) => v.sku).join(', ')}</span> },
          { key: 'category', header: 'Category', render: (r) => r.category?.name ?? '—' },
          { key: 'brand', header: 'Brand', render: (r) => r.brand?.name ?? '—' },
          { key: 'type', header: 'Type', render: (r) => fmt.label(r.type) },
          { key: 'price', header: 'Wholesale', align: 'right', render: (r) => `${fmt.price(r.variants[0]?.wholesalePrice)}/${r.baseUnit.code}` },
          { key: 'stock', header: 'On hand', align: 'right', render: (r) => fmt.qty(r.variants.reduce((s: number, v: any) => s + v.balances.reduce((a: number, b: any) => a + toNum(b.onHandQty), 0), 0)) },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
        ]} />
        <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
      </Card>
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={() => { setImporting(false); l.mutate(); }} />}
    </>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const send = async (dryRun: boolean) => {
    const f = file.current?.files?.[0];
    if (!f) return setErr(new Error('Choose a CSV file first'));
    setBusy(true); setErr(null);
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await api.post(`/products/import?dryRun=${dryRun}`, fd);
      setResult({ ...r, dryRun });
      if (!dryRun && !(r.errors?.length)) onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide title="Import products from CSV" onClose={onClose} footer={<>
      <Button variant="secondary" loading={busy} onClick={() => send(true)}>Validate (dry run)</Button>
      <Button loading={busy} onClick={() => send(false)}>Import</Button>
    </>}>
      <div className="space-y-3 text-sm">
        <p className="text-ink-muted">Rows are matched on SKU: existing SKUs are updated, new SKUs are created. Stock levels are never imported — use an inventory adjustment for opening balances. <button className="text-brand-700 hover:underline" onClick={() => api.download('/products/import-template.csv', 'products-template.csv')}>Download template</button></p>
        <input ref={file} type="file" accept=".csv,text/csv" aria-label="CSV file" className="block text-sm" />
        <ErrorBox error={err} />
        {result && (
          <div className="rounded-md border border-gray-200 p-3">
            <p className="font-medium">{result.dryRun ? `Checked ${result.rows} rows: ${result.errors?.length ? `${result.errors.length} errors` : 'no errors, ready to import'}` : `Imported ${result.rows} rows: ${result.created} created, ${result.updated} updated`}</p>
            {result.errors?.length > 0 && <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-5 text-red-700">{result.errors.map((e: any, i: number) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>}
          </div>
        )}
      </div>
    </Modal>
  );
}
