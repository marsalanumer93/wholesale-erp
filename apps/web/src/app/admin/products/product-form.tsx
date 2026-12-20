'use client';
import { Plus, Trash2 } from 'lucide-react';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { PickedVariant, VariantPicker } from '@/components/pickers';
import { Button, Card, Checkbox, Field, Input, Select, Textarea } from '@/components/ui';

export interface UnitRow { unitId: string; conversionFactor: string; barcode: string; isSellable: boolean; isPurchasable: boolean }
export interface VariantRow {
  id?: string; sku: string; barcode: string; name: string; wholesalePrice: string; msrp: string; standardCost: string; minOrderQty: string; orderMultiple: string;
  minStockLevel: string; reorderQty: string; weightKg: string; isActive: boolean; units: UnitRow[]; bundleComponents: { componentVariantId: string; label: string; quantity: string }[];
}
export interface ProductFormState {
  name: string; slug: string; shortDescription: string; description: string; type: string; status: string; categoryId: string; brandId: string; baseUnitId: string;
  taxable: boolean; trackBatches: boolean; trackExpiry: boolean; isVisibleOnline: boolean; variants: VariantRow[];
}
export const emptyVariant = (): VariantRow => ({ sku: '', barcode: '', name: '', wholesalePrice: '', msrp: '', standardCost: '', minOrderQty: '', orderMultiple: '', minStockLevel: '', reorderQty: '', weightKg: '', isActive: true, units: [], bundleComponents: [] });
export const emptyProduct = (): ProductFormState => ({ name: '', slug: '', shortDescription: '', description: '', type: 'STANDARD', status: 'ACTIVE', categoryId: '', brandId: '', baseUnitId: '', taxable: true, trackBatches: false, trackExpiry: false, isVisibleOnline: true, variants: [emptyVariant()] });

const s = (v: any) => (v === null || v === undefined ? '' : String(Number(v)));
export function fromApi(p: any): ProductFormState {
  return {
    name: p.name, slug: p.slug, shortDescription: p.shortDescription ?? '', description: p.description ?? '', type: p.type, status: p.status, categoryId: p.categoryId ?? '', brandId: p.brandId ?? '', baseUnitId: p.baseUnitId,
    taxable: p.taxable, trackBatches: p.trackBatches, trackExpiry: p.trackExpiry, isVisibleOnline: p.isVisibleOnline,
    variants: p.variants.map((v: any) => ({
      id: v.id, sku: v.sku, barcode: v.barcode ?? '', name: v.name ?? '', wholesalePrice: s(v.wholesalePrice), msrp: s(v.msrp), standardCost: s(v.standardCost), minOrderQty: s(v.minOrderQty), orderMultiple: s(v.orderMultiple),
      minStockLevel: s(v.minStockLevel), reorderQty: s(v.reorderQty), weightKg: s(v.weightKg), isActive: v.isActive,
      units: (v.units ?? []).map((u: any) => ({ unitId: u.unitId, conversionFactor: s(u.conversionFactor), barcode: u.barcode ?? '', isSellable: u.isSellable, isPurchasable: u.isPurchasable })),
      bundleComponents: (v.bundleComponents ?? []).map((b: any) => ({ componentVariantId: b.componentVariantId, label: `${b.component.sku}`, quantity: s(b.quantity) })),
    })),
  };
}
const opt = (v: string) => (v === '' ? undefined : v);
export function toApi(f: ProductFormState, canCost: boolean) {
  return {
    name: f.name, slug: opt(f.slug), shortDescription: opt(f.shortDescription), description: opt(f.description), type: f.type, status: f.status,
    categoryId: f.categoryId || null, brandId: f.brandId || null, baseUnitId: f.baseUnitId, taxable: f.taxable, trackBatches: f.trackBatches, trackExpiry: f.trackExpiry, isVisibleOnline: f.isVisibleOnline,
    variants: f.variants.map((v, i) => ({
      id: v.id, sku: v.sku.trim().toUpperCase(), barcode: opt(v.barcode), name: opt(v.name), isDefault: i === 0, wholesalePrice: v.wholesalePrice, msrp: opt(v.msrp),
      standardCost: canCost ? opt(v.standardCost) : undefined, minOrderQty: opt(v.minOrderQty), orderMultiple: opt(v.orderMultiple), minStockLevel: opt(v.minStockLevel), reorderQty: opt(v.reorderQty), weightKg: opt(v.weightKg), isActive: v.isActive,
      units: v.units.filter((u) => u.unitId && u.conversionFactor).map((u) => ({ unitId: u.unitId, conversionFactor: u.conversionFactor, barcode: opt(u.barcode), isSellable: u.isSellable, isPurchasable: u.isPurchasable })),
      bundleComponents: f.type === 'BUNDLE' ? v.bundleComponents.map((b) => ({ componentVariantId: b.componentVariantId, quantity: b.quantity })) : undefined,
    })),
  };
}

export function ProductFields({ f, setF }: { f: ProductFormState; setF: (f: ProductFormState) => void }) {
  const { can } = useAuth();
  const { data: cats } = useApi<any[]>('/categories');
  const { data: brands } = useApi<any[]>('/brands');
  const { data: units } = useApi<any[]>('/units');
  const set = (k: keyof ProductFormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const setV = (i: number, patch: Partial<VariantRow>) => setF({ ...f, variants: f.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const unitOpts = (units ?? []).map((u) => ({ value: u.id, label: `${u.code} — ${u.name}` }));
  const catOpts = (cats ?? []).map((c) => ({ value: c.id, label: c.parentId ? `  ↳ ${c.name}` : c.name }));

  return (
    <div className="space-y-4">
      <Card title="Product">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Name" required><Input required value={f.name} onChange={set('name')} /></Field>
          <Field label="URL slug" hint="Generated from the name if blank"><Input value={f.slug} onChange={set('slug')} /></Field>
          <Field label="Short description" className="md:col-span-2"><Input value={f.shortDescription} onChange={set('shortDescription')} /></Field>
          <Field label="Description" className="md:col-span-2"><Textarea rows={4} value={f.description} onChange={set('description')} /></Field>
          <Field label="Category"><Select value={f.categoryId} onChange={set('categoryId')} placeholder="None" options={catOpts} /></Field>
          <Field label="Brand"><Select value={f.brandId} onChange={set('brandId')} placeholder="None" options={(brands ?? []).map((b) => ({ value: b.id, label: b.name }))} /></Field>
          <Field label="Base unit (stock is counted in this unit)" required><Select required value={f.baseUnitId} onChange={set('baseUnitId')} placeholder="Select…" options={unitOpts} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={f.type} onChange={set('type')} options={['STANDARD', 'BUNDLE']} /></Field>
            <Field label="Status"><Select value={f.status} onChange={set('status')} options={['ACTIVE', 'DRAFT', 'ARCHIVED']} /></Field>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 md:col-span-2">
            <Checkbox label="Taxable" checked={f.taxable} onChange={(v) => setF({ ...f, taxable: v })} />
            <Checkbox label="Visible in online store" checked={f.isVisibleOnline} onChange={(v) => setF({ ...f, isVisibleOnline: v })} />
            <Checkbox label="Track batches / lots" checked={f.trackBatches} onChange={(v) => setF({ ...f, trackBatches: v })} />
            <Checkbox label="Track expiry dates" checked={f.trackExpiry} onChange={(v) => setF({ ...f, trackExpiry: v })} />
          </div>
        </div>
      </Card>

      {f.variants.map((v, i) => (
        <Card key={v.id ?? i} title={f.variants.length > 1 ? `Variant ${i + 1}${v.name ? ` — ${v.name}` : ''}` : 'SKU, pricing & stock rules'}
          actions={f.variants.length > 1 && !v.id && <Button size="sm" variant="ghost" onClick={() => setF({ ...f, variants: f.variants.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>}>
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="SKU" required><Input required value={v.sku} onChange={(e) => setV(i, { sku: e.target.value })} /></Field>
            <Field label="Barcode (UPC/EAN)" hint="Leave blank to generate later"><Input value={v.barcode} onChange={(e) => setV(i, { barcode: e.target.value })} /></Field>
            <Field label="Variant name" hint="e.g. Size L, Blue"><Input value={v.name} onChange={(e) => setV(i, { name: e.target.value })} /></Field>
            <div className="flex items-end pb-2"><Checkbox label="Active" checked={v.isActive} onChange={(x) => setV(i, { isActive: x })} /></div>
            <Field label="Wholesale price / base unit" required><Input required inputMode="decimal" value={v.wholesalePrice} onChange={(e) => setV(i, { wholesalePrice: e.target.value })} /></Field>
            <Field label="MSRP"><Input inputMode="decimal" value={v.msrp} onChange={(e) => setV(i, { msrp: e.target.value })} /></Field>
            {can('product.view_cost') && <Field label="Standard cost" hint="Used until the first receipt sets the average cost"><Input inputMode="decimal" value={v.standardCost} onChange={(e) => setV(i, { standardCost: e.target.value })} /></Field>}
            <Field label="Weight (kg)"><Input inputMode="decimal" value={v.weightKg} onChange={(e) => setV(i, { weightKg: e.target.value })} /></Field>
            <Field label="Minimum order qty"><Input inputMode="decimal" value={v.minOrderQty} onChange={(e) => setV(i, { minOrderQty: e.target.value })} /></Field>
            <Field label="Order multiple"><Input inputMode="decimal" value={v.orderMultiple} onChange={(e) => setV(i, { orderMultiple: e.target.value })} /></Field>
            <Field label="Minimum stock level" hint="Low-stock alert threshold"><Input inputMode="decimal" value={v.minStockLevel} onChange={(e) => setV(i, { minStockLevel: e.target.value })} /></Field>
            <Field label="Reorder quantity"><Input inputMode="decimal" value={v.reorderQty} onChange={(e) => setV(i, { reorderQty: e.target.value })} /></Field>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between"><h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Pack sizes (units of measure)</h4>
              <Button size="sm" variant="secondary" icon={<Plus className="h-3 w-3" />} onClick={() => setV(i, { units: [...v.units, { unitId: '', conversionFactor: '', barcode: '', isSellable: true, isPurchasable: true }] })}>Add pack size</Button></div>
            {v.units.length === 0 && <p className="text-xs text-ink-muted">Sold and stocked in the base unit only. Add Box, Case or Pallet with how many base units each contains.</p>}
            {v.units.map((u, k) => (
              <div key={k} className="mb-2 flex flex-wrap items-center gap-2">
                <Select aria-label="Pack unit" className="w-44" value={u.unitId} placeholder="Unit…" options={unitOpts.filter((o) => o.value !== f.baseUnitId)} onChange={(e) => setV(i, { units: v.units.map((x, j) => (j === k ? { ...x, unitId: e.target.value } : x)) })} />
                <span className="text-sm text-ink-muted">=</span>
                <Input aria-label="Base units per pack" className="w-24" inputMode="decimal" placeholder="Qty" value={u.conversionFactor} onChange={(e) => setV(i, { units: v.units.map((x, j) => (j === k ? { ...x, conversionFactor: e.target.value } : x)) })} />
                <span className="text-sm text-ink-muted">base units</span>
                <Input aria-label="Pack barcode" className="w-40" placeholder="Pack barcode" value={u.barcode} onChange={(e) => setV(i, { units: v.units.map((x, j) => (j === k ? { ...x, barcode: e.target.value } : x)) })} />
                <Checkbox label="Sell" checked={u.isSellable} onChange={(x) => setV(i, { units: v.units.map((y, j) => (j === k ? { ...y, isSellable: x } : y)) })} />
                <Checkbox label="Buy" checked={u.isPurchasable} onChange={(x) => setV(i, { units: v.units.map((y, j) => (j === k ? { ...y, isPurchasable: x } : y)) })} />
                <button aria-label="Remove pack size" onClick={() => setV(i, { units: v.units.filter((_, j) => j !== k) })}><Trash2 className="h-4 w-4 text-ink-faint hover:text-red-600" /></button>
              </div>
            ))}
          </div>

          {f.type === 'BUNDLE' && (
            <div className="mt-4">
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Bundle components (per 1 bundle)</h4>
              {v.bundleComponents.map((b, k) => (
                <div key={k} className="mb-2 flex items-center gap-2 text-sm">
                  <span className="w-48 font-mono">{b.label}</span>
                  <Input aria-label="Component quantity" className="w-24" inputMode="decimal" value={b.quantity} onChange={(e) => setV(i, { bundleComponents: v.bundleComponents.map((x, j) => (j === k ? { ...x, quantity: e.target.value } : x)) })} />
                  <button aria-label="Remove component" onClick={() => setV(i, { bundleComponents: v.bundleComponents.filter((_, j) => j !== k) })}><Trash2 className="h-4 w-4 text-ink-faint" /></button>
                </div>
              ))}
              <div className="max-w-md"><VariantPicker placeholder="Add component…" onPick={(p: PickedVariant) => setV(i, { bundleComponents: [...v.bundleComponents, { componentVariantId: p.id, label: `${p.sku} ${p.name}`, quantity: '1' }] })} /></div>
              <p className="mt-1 text-xs text-ink-muted">Bundles have no stock of their own: availability and picking come from the components.</p>
            </div>
          )}
        </Card>
      ))}
      <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setF({ ...f, variants: [...f.variants, emptyVariant()] })}>Add variant</Button>
    </div>
  );
}
