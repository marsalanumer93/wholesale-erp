'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, ListPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/lib/toast';
import { fmt, toNum } from '@/lib/format';
import { ProductImage, QtyStepper, addToCart, useCart } from '@/components/store';
import { StockLabel } from '@/components/product-card';
import { Button, ErrorBox, Modal, Select, Spinner, Input, cx } from '@/components/ui';

export default function ProductPage() {
  const { slug } = useParams<{ slug: string }>();
  const { data: p, error, isLoading } = useApi<any>(`/store/products/${slug}`);
  const { enabled } = useCart();
  const { user } = useAuth();
  const toast = useToast();
  const [vid, setVid] = useState('');
  const [unitId, setUnitId] = useState('');
  const [qty, setQty] = useState('1');
  const [img, setImg] = useState(0);
  const [busy, setBusy] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const v = useMemo(() => p?.variants.find((x: any) => x.id === vid) ?? p?.variants[0], [p, vid]);
  useEffect(() => { if (v) { setUnitId(p.baseUnit.id); setQty(String(Math.max(1, toNum(v.price?.minOrderQty)))); } }, [v?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (isLoading) return <Spinner />;
  if (error || !p) return <ErrorBox error={error ?? { message: 'Product not found' }} />;
  const isBase = !unitId || unitId === p.baseUnit.id;
  const unit = isBase ? { code: p.baseUnit.code, factor: 1 } : v.units.find((u: any) => u.unitId === unitId);
  const unitPrice = v.price ? (isBase ? v.price.unitPrice : v.price.units.find((u: any) => u.unitId === unitId)?.unitPrice) : null;
  const baseQty = toNum(qty) * toNum(unit?.factor ?? 1);
  const moq = toNum(v.price?.minOrderQty);
  const belowMoq = moq > 0 && baseQty < moq;
  const tierFor = (bq: number) => [...(v.price?.tiers ?? [])].sort((a, b) => toNum(b.minQuantity) - toNum(a.minQuantity)).find((t) => bq >= toNum(t.minQuantity));
  const add = async () => {
    setBusy(true);
    try { await addToCart(v.id, isBase ? undefined : unitId, qty); toast.success(`Added ${fmt.qty(qty)} ${unit?.code} to your cart`); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-8">
      <nav className="flex items-center gap-1 text-sm text-ink-muted"><Link href="/catalog" className="hover:text-ink">Catalog</Link>{p.category && <><ChevronRight className="h-3.5 w-3.5" /><Link href={`/catalog?category=${p.category.slug}`} className="hover:text-ink">{p.category.name}</Link></>}</nav>
      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <ProductImage fileId={p.images[img]?.fileId} alt={p.images[img]?.alt ?? p.name} className="aspect-square w-full rounded-lg border border-gray-200 p-6" />
          {p.images.length > 1 && <div className="mt-3 flex gap-2">{p.images.map((im: any, i: number) => (
            <button key={im.fileId} onClick={() => setImg(i)} aria-label={`Image ${i + 1}`} className={cx('h-16 w-16 overflow-hidden rounded border', i === img ? 'border-brand-500 ring-1 ring-brand-500' : 'border-gray-200')}><ProductImage fileId={im.fileId} alt="" className="h-full w-full" /></button>
          ))}</div>}
        </div>
        <div>
          {p.brand && <div className="text-sm uppercase tracking-wide text-ink-muted">{p.brand}</div>}
          <h1 className="mt-1 text-2xl font-semibold">{p.name}</h1>
          <div className="mt-1 text-sm text-ink-muted">SKU <span className="font-mono">{v.sku}</span>{v.barcode && <> · UPC <span className="font-mono">{v.barcode}</span></>}</div>
          {p.shortDescription && <p className="mt-3 text-ink-muted">{p.shortDescription}</p>}

          {p.variants.length > 1 && (
            <div className="mt-5"><div className="mb-1.5 text-sm font-medium">Option</div>
              <div className="flex flex-wrap gap-2">{p.variants.map((x: any) => (
                <button key={x.id} onClick={() => setVid(x.id)} className={cx('rounded-md border px-3 py-1.5 text-sm', x.id === v.id ? 'border-brand-600 bg-brand-50 font-medium text-brand-800' : 'border-gray-300 bg-white hover:border-gray-400', !x.inStock && 'text-ink-muted')}>{x.name}</button>
              ))}</div>
            </div>
          )}

          <div className="mt-5 rounded-lg border border-gray-200 bg-white p-4">
            {p.pricesHidden ? (
              <div className="text-sm"><p className="font-medium">Trade prices are available to approved customers.</p><p className="mt-1 text-ink-muted">{user ? 'Your account is awaiting approval.' : <><Link href={`/login?next=/products/${p.slug}`} className="text-brand-700 underline">Sign in</Link> or <Link href="/register" className="text-brand-700 underline">apply for an account</Link>.</>}</p></div>
            ) : (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-semibold">{fmt.price(unitPrice)}</span><span className="text-ink-muted">per {unit?.code}{!isBase && ` (${fmt.qty(unit.factor)} ${p.baseUnit.code})`}</span>
                  {isBase && toNum(v.price.listUnitPrice) > toNum(v.price.unitPrice) && <span className="text-sm text-ink-muted line-through">{fmt.price(v.price.listUnitPrice)}</span>}
                </div>
                {v.price.source === 'CUSTOMER_SPECIFIC' && <div className="mt-1 text-sm text-emerald-700">Your contract price</div>}
                {v.price.source === 'CUSTOMER_GROUP' && <div className="mt-1 text-sm text-emerald-700">Your group price</div>}
                {v.price.units.length > 0 && (
                  <table className="mt-3 w-full text-sm"><tbody>
                    <tr className="border-t border-gray-100"><td className="py-1.5">{p.baseUnit.name}</td><td className="py-1.5 text-right">{fmt.price(v.price.unitPrice)}</td><td className="py-1.5 pl-4 text-right text-ink-muted">1 {p.baseUnit.code}</td></tr>
                    {v.price.units.map((u: any) => <tr key={u.unitId} className="border-t border-gray-100"><td className="py-1.5">{u.name}</td><td className="py-1.5 text-right">{fmt.price(u.unitPrice)}</td><td className="py-1.5 pl-4 text-right text-ink-muted">{fmt.qty(u.factor)} {p.baseUnit.code} · {fmt.price(toNum(u.unitPrice) / toNum(u.factor))}/{p.baseUnit.code}</td></tr>)}
                  </tbody></table>
                )}
                {v.price.tiers?.length > 0 && (
                  <div className="mt-3"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Volume pricing (per {p.baseUnit.code})</div>
                    <div className="flex flex-wrap gap-2">{[...v.price.tiers].sort((a: any, b: any) => toNum(a.minQuantity) - toNum(b.minQuantity)).map((t: any) => (
                      <span key={t.minQuantity} className={cx('rounded border px-2 py-1 text-xs', tierFor(baseQty) === t ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-gray-200')}>{fmt.qty(t.minQuantity)}+ · {fmt.price(t.unitPrice)}</span>
                    ))}</div>
                    {v.price.source !== 'QUANTITY_TIER' && v.price.source !== 'STANDARD' && <p className="mt-1 text-xs text-ink-muted">Your account price applies instead where it is lower.</p>}
                  </div>
                )}
              </>
            )}
            <div className="mt-4 flex items-center justify-between"><StockLabel available={v.available} inStock={v.inStock} />{moq > 1 && !p.pricesHidden && <span className="text-sm text-ink-muted">Minimum order {fmt.qty(moq)} {p.baseUnit.code}</span>}</div>
            {enabled && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <QtyStepper value={qty} onChange={setQty} />
                {v.units.length > 0 && <Select className="w-40" value={unitId} onChange={(e) => setUnitId(e.target.value)} aria-label="Unit" options={[{ value: p.baseUnit.id, label: p.baseUnit.name }, ...v.units.map((u: any) => ({ value: u.unitId, label: `${u.name} (${fmt.qty(u.factor)})` }))]} />}
                <Button loading={busy} disabled={!(toNum(qty) > 0)} onClick={add}>Add to cart</Button>
                <Button variant="secondary" icon={<ListPlus className="h-4 w-4" />} onClick={() => setListOpen(true)}>Save to list</Button>
              </div>
            )}
            {enabled && unitPrice != null && toNum(qty) > 0 && (
              <div className="mt-3 text-sm text-ink-muted">
                {fmt.qty(baseQty)} {p.baseUnit.code} · line total about <span className="font-medium text-ink">{fmt.money(toNum(unitPrice) * toNum(qty))}</span> before volume pricing
                {belowMoq && <div className="mt-1 text-amber-700">Below the minimum order of {fmt.qty(moq)} {p.baseUnit.code}.</div>}
                {v.price?.nextBreak && baseQty < toNum(v.price.nextBreak.baseQuantity) && <div className="mt-1 text-emerald-700">Order {fmt.qty(toNum(v.price.nextBreak.baseQuantity) - baseQty)} more {p.baseUnit.code} to pay {fmt.price(v.price.nextBreak.unitPrice)} each.</div>}
              </div>
            )}
          </div>
          {v.bundle?.length > 0 && (
            <div className="mt-5"><h2 className="mb-1 text-sm font-semibold">This kit contains</h2>
              <ul className="list-inside list-disc text-sm text-ink-muted">{v.bundle.map((b: any) => <li key={b.id}>{fmt.qty(b.quantity)} × {b.component.product.name} {b.component.name !== 'Default' && `(${b.component.name})`}</li>)}</ul>
            </div>
          )}
        </div>
      </div>
      {(p.description || (p.attributes && Object.keys(p.attributes).length > 0)) && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          {p.description && <section><h2 className="mb-2 text-lg font-semibold">Description</h2><div className="whitespace-pre-line text-sm leading-6 text-ink">{p.description}</div></section>}
          {p.attributes && Object.keys(p.attributes).length > 0 && (
            <section><h2 className="mb-2 text-lg font-semibold">Specifications</h2>
              <dl className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white text-sm">{Object.entries(p.attributes).map(([k, val]) => <div key={k} className="flex justify-between gap-4 px-3 py-2"><dt className="text-ink-muted">{k}</dt><dd className="text-right">{String(val)}</dd></div>)}</dl>
            </section>
          )}
        </div>
      )}
      {listOpen && <SaveToList variantId={v.id} unitId={isBase ? undefined : unitId} qty={qty} onClose={() => setListOpen(false)} />}
    </div>
  );
}

function SaveToList({ variantId, unitId, qty, onClose }: { variantId: string; unitId?: string; qty: string; onClose: () => void }) {
  const { data: lists, mutate } = useApi<any[]>('/store/lists');
  const [name, setName] = useState('');
  const [err, setErr] = useState<any>(null);
  const toast = useToast();
  const save = async (listId?: string) => {
    setErr(null);
    try {
      if (listId) await api.post(`/store/lists/${listId}/items`, { variantId, unitId, quantity: qty });
      else await api.post('/store/lists', { name, items: [{ variantId, unitId, quantity: qty }] });
      await mutate(); toast.success('Saved to list'); onClose();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal open title="Save to an order list" onClose={onClose}>
      <ErrorBox error={err} />
      <div className="space-y-2">
        {(lists ?? []).map((l) => <button key={l.id} onClick={() => save(l.id)} className="flex w-full items-center justify-between rounded-md border border-gray-200 px-3 py-2 text-left text-sm hover:border-brand-500"><span className="font-medium">{l.name}</span><span className="text-ink-muted">{l.items.length} items</span></button>)}
        <div className="flex gap-2 pt-2"><Input placeholder="New list name, e.g. Weekly restock" value={name} onChange={(e) => setName(e.target.value)} /><Button disabled={!name.trim()} onClick={() => save()}>Create</Button></div>
      </div>
    </Modal>
  );
}
