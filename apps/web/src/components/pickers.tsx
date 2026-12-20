'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { cx, Input, Select } from './ui';

export interface PickedVariant {
  id: string; sku: string; name: string; productName: string; wholesalePrice: string; standardCost?: string;
  baseUnit: { id: string; code: string }; units: { unitId: string; code: string; factor: string }[];
  trackBatches?: boolean; trackExpiry?: boolean;
}

/** Type-ahead search over products/variants by name, SKU or barcode. */
export function VariantPicker({ onPick, placeholder = 'Search product, SKU or scan barcode…', autoFocus }: { onPick: (v: PickedVariant) => void; placeholder?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<PickedVariant[]>([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!q.trim()) { setItems([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api.get(`/products?pageSize=15&status=ACTIVE&search=${encodeURIComponent(q.trim())}`);
        const out: PickedVariant[] = [];
        for (const p of r.data) for (const v of p.variants) out.push({
          id: v.id, sku: v.sku, name: v.name ? `${p.name} — ${v.name}` : p.name, productName: p.name, wholesalePrice: v.wholesalePrice, standardCost: v.standardCost,
          baseUnit: { id: p.baseUnit.id, code: p.baseUnit.code }, trackBatches: p.trackBatches, trackExpiry: p.trackExpiry,
          units: (v.units ?? []).map((u: any) => ({ unitId: u.unitId, code: u.unit?.code, factor: u.conversionFactor })),
        });
        setItems(out); setHi(0); setOpen(true);
      } catch { setItems([]); }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const pick = (v: PickedVariant) => { onPick(v); setQ(''); setItems([]); setOpen(false); };
  return (
    <div ref={box} className="relative">
      <Input autoFocus={autoFocus} value={q} placeholder={placeholder} aria-label="Find product" onChange={(e) => setQ(e.target.value)} onFocus={() => items.length && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(items.length - 1, h + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
          if (e.key === 'Enter') { e.preventDefault(); const exact = items.find((i) => i.sku.toLowerCase() === q.trim().toLowerCase()); if (exact ?? items[hi]) pick(exact ?? items[hi]); }
        }} />
      {open && items.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-gray-200 bg-white py-1 text-sm shadow-lg">
          {items.map((v, i) => (
            <li key={v.id}>
              <button type="button" onMouseEnter={() => setHi(i)} onClick={() => pick(v)} className={cx('flex w-full items-center justify-between px-3 py-1.5 text-left', i === hi && 'bg-brand-50')}>
                <span><span className="font-mono text-xs text-ink-muted">{v.sku}</span> <span className="text-ink">{v.name}</span></span>
                <span className="text-xs text-ink-muted">${Number(v.wholesalePrice).toFixed(2)}/{v.baseUnit.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Unit selector for a picked variant: base unit + configured pack units. */
export function UnitSelect({ v, value, onChange }: { v: PickedVariant; value: string; onChange: (id: string) => void }) {
  const opts = [{ value: v.baseUnit.id, label: `${v.baseUnit.code} (1)` }, ...v.units.filter((u) => u.unitId !== v.baseUnit.id).map((u) => ({ value: u.unitId, label: `${u.code} (${Number(u.factor)})` }))];
  return <Select aria-label="Unit" value={value} onChange={(e) => onChange(e.target.value)} options={opts} className="w-32" />;
}
export const factorOf = (v: PickedVariant, unitId: string) => (unitId === v.baseUnit.id ? 1 : Number(v.units.find((u) => u.unitId === unitId)?.factor ?? 1));

export function CustomerSelect({ value, onChange, className, allowEmpty }: { value: string; onChange: (id: string, c?: any) => void; className?: string; allowEmpty?: string }) {
  const { data } = useApi('/customers?pageSize=500&status=ACTIVE');
  const rows = rowsOf(data);
  return <Select aria-label="Customer" className={className} value={value} placeholder={allowEmpty ?? 'Select customer…'} onChange={(e) => onChange(e.target.value, rows.find((c: any) => c.id === e.target.value))}
    options={rows.map((c: any) => ({ value: c.id, label: `${c.companyName} (${c.code})` }))} />;
}
export function SupplierSelect({ value, onChange, className, allowEmpty }: { value: string; onChange: (id: string) => void; className?: string; allowEmpty?: string }) {
  const { data } = useApi('/suppliers?pageSize=500');
  return <Select aria-label="Supplier" className={className} value={value} placeholder={allowEmpty ?? 'Select supplier…'} onChange={(e) => onChange(e.target.value)}
    options={rowsOf(data).map((s: any) => ({ value: s.id, label: `${s.name} (${s.code})` }))} />;
}
