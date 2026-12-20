'use client';
import Link from 'next/link';
import { useState } from 'react';
import { fmt, toNum } from '@/lib/format';
import { useToast } from '@/lib/toast';
import { Button } from '@/components/ui';
import { ProductImage, addToCart, useCart } from '@/components/store';

export function StockLabel({ available, inStock }: { available: any; inStock: boolean }) {
  if (!inStock) return <span className="text-xs font-medium text-amber-700">Backorder</span>;
  return <span className="text-xs font-medium text-emerald-700">In stock{toNum(available) < 50 ? ` · ${fmt.qty(available)} left` : ''}</span>;
}

export function ProductCard({ p }: { p: any }) {
  const { enabled } = useCart();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const v = p.variants[0];
  const single = p.variants.length === 1;
  const moq = Math.max(1, toNum(v?.price?.minOrderQty));
  const anyStock = p.variants.some((x: any) => x.inStock);
  const quickAdd = async () => {
    setBusy(true);
    try { await addToCart(v.id, undefined, moq); toast.success(`Added ${fmt.qty(moq)} × ${p.name}`); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-card">
      <Link href={`/products/${p.slug}`} className="block"><ProductImage fileId={p.images[0]?.fileId} alt={p.images[0]?.alt ?? p.name} className="aspect-square w-full p-3" /></Link>
      <div className="flex flex-1 flex-col gap-1 border-t border-gray-100 p-3">
        {p.brand && <div className="text-xs uppercase tracking-wide text-ink-muted">{p.brand}</div>}
        <Link href={`/products/${p.slug}`} className="line-clamp-2 text-sm font-medium text-ink hover:text-brand-700">{p.name}</Link>
        <div className="text-xs text-ink-muted">{single ? <span className="font-mono">{v?.sku}</span> : `${p.variants.length} options`}</div>
        <div className="mt-auto pt-2">
          {p.pricesHidden ? (
            <div className="text-sm text-ink-muted">Sign in for trade price</div>
          ) : p.fromPrice != null ? (
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-semibold text-ink">{!single && 'from '}{fmt.price(p.fromPrice)}</span>
              <span className="text-xs text-ink-muted">/ {p.baseUnit.code}</span>
              {single && v?.price && toNum(v.price.listUnitPrice) > toNum(v.price.unitPrice) && <span className="text-xs text-ink-muted line-through">{fmt.price(v.price.listUnitPrice)}</span>}
            </div>
          ) : null}
          {single && v?.price?.units?.[0] && <div className="text-xs text-ink-muted">{fmt.price(v.price.units[0].unitPrice)} / {v.price.units[0].code} of {fmt.qty(v.price.units[0].factor)}</div>}
          <div className="mt-1 flex items-center justify-between">
            <StockLabel available={single ? v?.available : 100} inStock={anyStock} />
            {moq > 1 && !p.pricesHidden && <span className="text-xs text-ink-muted">Min {fmt.qty(moq)}</span>}
          </div>
        </div>
        {enabled && (single
          ? <Button size="sm" className="mt-2 w-full justify-center" loading={busy} onClick={quickAdd}>Add {moq > 1 ? fmt.qty(moq) : ''} to cart</Button>
          : <Link href={`/products/${p.slug}`} className="mt-2 inline-flex h-8 items-center justify-center rounded-md border border-gray-300 text-sm font-medium hover:bg-gray-50">Choose options</Link>)}
      </div>
    </div>
  );
}
