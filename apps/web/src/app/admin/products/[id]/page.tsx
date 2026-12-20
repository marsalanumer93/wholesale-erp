'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Archive, Barcode, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { api, API_BASE } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Spinner, Table, useAction } from '@/components/ui';
import { fromApi, ProductFields, ProductFormState, toApi } from '../product-form';

export default function ProductDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: p, error, mutate } = useApi<any>(`/products/${id}`);
  const [f, setF] = useState<ProductFormState | null>(null);
  const [err, setErr] = useState<any>(null);
  const { busy, run } = useAction();
  useEffect(() => { if (p) setF(fromApi(p)); }, [p]);
  if (error) return <ErrorBox error={error} />;
  if (!p || !f) return <Spinner />;

  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    await run('save', async () => { try { await api.patch(`/products/${id}`, toApi(f, can('product.view_cost'))); await mutate(); } catch (x) { setErr(x); window.scrollTo(0, 0); throw x; } }, 'Product saved');
  };

  return (
    <form onSubmit={save}>
      <PageHeader back="/admin/products" title={<span className="flex items-center gap-3">{p.name} <Badge status={p.status} /></span>} subtitle={`${p.category?.name ?? 'Uncategorized'} · ${p.brand?.name ?? 'No brand'} · base unit ${p.baseUnit.code}`}
        actions={<>
          {can('product.archive') && p.status !== 'ARCHIVED' && <Button type="button" variant="ghost" icon={<Archive className="h-4 w-4" />} loading={busy === 'archive'} onClick={() => run('archive', async () => { await api.post(`/products/${id}/archive`); await mutate(); }, 'Product archived')}>Archive</Button>}
          {can('product.update') && <Button type="submit" loading={busy === 'save'}>Save changes</Button>}
        </>} />
      <ErrorBox error={err} />
      <div className="mt-2 grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2"><ProductFields f={f} setF={setF} /></div>
        <div className="space-y-4">
          <Card title="Stock">
            {p.variants.map((v: any) => {
              const b = v.balances[0];
              return (
                <div key={v.id} className="mb-3 text-sm last:mb-0">
                  <div className="flex items-center justify-between"><span className="font-mono">{v.sku}</span><Link href={`/admin/inventory/${v.id}`} className="text-xs text-brand-700 hover:underline">Stock card →</Link></div>
                  <div className="mt-1 grid grid-cols-3 gap-2 text-xs">
                    <div><div className="text-ink-muted">On hand</div><div className="font-medium">{fmt.qty(b?.onHandQty ?? 0)}</div></div>
                    <div><div className="text-ink-muted">Available</div><div className="font-medium">{fmt.qty(toNum(b?.onHandQty) - toNum(b?.reservedQty))}</div></div>
                    <div><div className="text-ink-muted">Incoming</div><div className="font-medium">{fmt.qty(b?.incomingQty ?? 0)}</div></div>
                    {can('product.view_cost') && <><div><div className="text-ink-muted">Avg cost</div><div className="font-medium">{fmt.price(b?.averageCost ?? v.standardCost)}</div></div><div><div className="text-ink-muted">Value</div><div className="font-medium">{fmt.money(b?.totalValue ?? 0)}</div></div></>}
                  </div>
                </div>
              );
            })}
          </Card>
          <Card title="Barcodes">
            {p.variants.map((v: any) => (
              <div key={v.id} className="mb-3 last:mb-0">
                <div className="mb-1 text-xs text-ink-muted">{v.sku}</div>
                {v.barcode ? <BarcodeImg code={v.barcode} /> : can('product.update') && <Button type="button" size="sm" variant="secondary" icon={<Barcode className="h-4 w-4" />} onClick={() => run('bc', async () => { await api.post(`/variants/${v.id}/barcode`); await mutate(); }, 'Barcode generated')}>Generate EAN-13</Button>}
              </div>
            ))}
          </Card>
          {can('pricing.view') && p.variants.map((v: any) => <TiersCard key={v.id} variant={v} unit={p.baseUnit.code} onChange={mutate} />)}
          <ImagesCard product={p} onChange={mutate} />
        </div>
      </div>
    </form>
  );
}

function BarcodeImg({ code }: { code: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    const at = localStorage.getItem('wh.access');
    fetch(`${API_BASE}/barcodes/${encodeURIComponent(code)}.png`, { headers: at ? { authorization: `Bearer ${at}` } : {} }).then((r) => r.ok ? r.blob() : null).then((b) => { if (b) { url = URL.createObjectURL(b); setSrc(url); } });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [code]);
  return src ? <img src={src} alt={`Barcode ${code}`} className="h-16" /> : <span className="font-mono text-sm">{code}</span>;
}

function TiersCard({ variant, unit, onChange }: { variant: any; unit: string; onChange: () => void }) {
  const { can } = useAuth();
  const { data, mutate } = useApi<any[]>(`/pricing/tiers/${variant.id}`);
  const [n, setN] = useState({ minQuantity: '', unitPrice: '' });
  const { run } = useAction();
  return (
    <Card title={`Quantity breaks · ${variant.sku}`} pad={false}>
      <Table dense rows={data?.filter((t: any) => !t.effectiveTo || new Date(t.effectiveTo) > new Date())} empty="No quantity breaks." cols={[
        { key: 'minQuantity', header: `From (${unit})`, align: 'right', render: (t: any) => fmt.qty(t.minQuantity) },
        { key: 'unitPrice', header: 'Price', align: 'right', render: (t: any) => fmt.price(t.unitPrice) },
        { key: 'pct', header: 'vs list', align: 'right', render: (t: any) => `${((1 - toNum(t.unitPrice) / toNum(variant.wholesalePrice)) * 100).toFixed(1)}% off` },
        ...(can('pricing.manage') ? [{ key: 'x', header: '', render: (t: any) => <button type="button" aria-label="Delete break" onClick={() => run('d', async () => { await api.del(`/pricing/tiers/${t.id}`); await mutate(); onChange(); })}><Trash2 className="h-4 w-4 text-ink-faint hover:text-red-600" /></button> }] : []),
      ]} />
      {can('pricing.manage') && (
        <div className="flex items-end gap-2 border-t border-gray-100 p-3">
          <Field label="From qty"><Input inputMode="decimal" className="w-24" value={n.minQuantity} onChange={(e) => setN({ ...n, minQuantity: e.target.value })} /></Field>
          <Field label="Price"><Input inputMode="decimal" className="w-24" value={n.unitPrice} onChange={(e) => setN({ ...n, unitPrice: e.target.value })} /></Field>
          <Button type="button" size="sm" icon={<Plus className="h-3 w-3" />} disabled={!n.minQuantity || !n.unitPrice} onClick={() => run('t', async () => { await api.post('/pricing/tiers', { variantId: variant.id, ...n }); setN({ minQuantity: '', unitPrice: '' }); await mutate(); onChange(); }, 'Quantity break added')}>Add</Button>
        </div>
      )}
    </Card>
  );
}

function ImagesCard({ product, onChange }: { product: any; onChange: () => void }) {
  const { can } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();
  const upload = (file: File) => run('img', async () => {
    const u = await api.post('/files/upload-url', { fileName: file.name, contentType: file.type, sizeBytes: file.size, purpose: 'product' });
    const r = await fetch(u.uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': file.type } });
    if (!r.ok) throw new Error(`Upload to storage failed (${r.status}). Check the file storage settings.`);
    await api.post(`/products/${product.id}/images`, { fileId: u.fileId, altText: product.name, sortOrder: product.images.length });
    onChange();
  }, 'Image uploaded');
  return (
    <Card title="Images" actions={can('product.update') && <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
      <Button type="button" size="sm" variant="secondary" loading={busy === 'img'} icon={<ImagePlus className="h-4 w-4" />} onClick={() => input.current?.click()}>Upload</Button>
    </>}>
      {product.images.length === 0 ? <p className="text-sm text-ink-muted">No images yet.</p> : (
        <div className="grid grid-cols-3 gap-2">
          {product.images.map((i: any) => (
            <div key={i.id} className="group relative aspect-square overflow-hidden rounded border border-gray-200 bg-gray-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${API_BASE}/files/public/${i.fileId}`} alt={i.altText ?? ''} className="h-full w-full object-cover" />
              {can('product.update') && <button type="button" aria-label="Remove image" className="absolute right-1 top-1 hidden rounded bg-white/90 p-1 group-hover:block" onClick={() => run('rm', async () => { await api.del(`/products/${product.id}/images/${i.id}`); onChange(); })}><Trash2 className="h-3 w-3 text-red-600" /></button>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
