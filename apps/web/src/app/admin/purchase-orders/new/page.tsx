'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmt, toNum } from '@/lib/format';
import { PickedVariant, SupplierSelect, UnitSelect, VariantPicker, factorOf } from '@/components/pickers';
import { Button, Card, ErrorBox, Field, Input, PageHeader, Select, Table, Textarea } from '@/components/ui';

interface Line { key: string; v: PickedVariant; unitId: string; quantity: string; unitCost: string }

export default function NewPO() {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState('');
  const [h, setH] = useState({ warehouseId: '', expectedDate: '', freightAmount: '', taxAmount: '', supplierRef: '', notes: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const { data: whs } = useApi<any[]>('/inventory/warehouses');
  const { data: sup } = useApi<any>(supplierId ? `/suppliers/${supplierId}` : null);
  useEffect(() => { const s = new URLSearchParams(window.location.search).get('supplierId'); if (s) setSupplierId(s); }, []);

  const add = (v: PickedVariant) => {
    const sp = sup?.products?.find((p: any) => p.variantId === v.id);
    const caseUnit = v.units.find((u) => u.unitId !== v.baseUnit.id);
    const unitId = caseUnit?.unitId ?? v.baseUnit.id;
    const baseCost = sp ? toNum(sp.unitCost) : toNum(v.standardCost);
    setLines([...lines, { key: crypto.randomUUID(), v, unitId, quantity: '1', unitCost: baseCost ? String(+(baseCost * factorOf(v, unitId)).toFixed(4)) : '' }]);
  };
  const upd = (k: string, p: Partial<Line>) => setLines(lines.map((l) => (l.key === k ? { ...l, ...p } : l)));
  const subtotal = lines.reduce((s, l) => s + toNum(l.quantity) * toNum(l.unitCost), 0);
  const submit = async (andSubmit: boolean) => {
    setBusy(true); setErr(null);
    try {
      const po = await api.post('/purchase-orders', {
        supplierId, warehouseId: h.warehouseId || undefined, expectedDate: h.expectedDate || undefined, freightAmount: h.freightAmount || undefined, taxAmount: h.taxAmount || undefined,
        supplierRef: h.supplierRef || undefined, notes: h.notes || undefined, items: lines.map((l) => ({ variantId: l.v.id, unitId: l.unitId, quantity: l.quantity, unitCost: l.unitCost })),
      });
      if (andSubmit) await api.post(`/purchase-orders/${po.id}/submit`);
      router.push(`/admin/purchase-orders/${po.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const ok = supplierId && lines.length && lines.every((l) => toNum(l.quantity) > 0 && l.unitCost !== '');

  return (
    <>
      <PageHeader title="New purchase order" back="/admin/purchase-orders" actions={<>
        <Button variant="secondary" disabled={!ok} loading={busy} onClick={() => submit(false)}>Save draft</Button>
        <Button disabled={!ok} loading={busy} onClick={() => submit(true)}>Submit for approval</Button>
      </>} />
      <ErrorBox error={err} />
      <div className="mt-2 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Items" pad={false}>
          <div className="space-y-3 p-3">
            <SupplierSelect value={supplierId} onChange={setSupplierId} />
            {supplierId && <VariantPicker onPick={add} />}
          </div>
          <Table rows={lines} empty="Choose a supplier, then add products." cols={[
            { key: 'sku', header: 'Product', render: (l) => <div><div className="font-medium">{l.v.name}</div><div className="font-mono text-xs text-ink-muted">{l.v.sku}</div></div> },
            { key: 'unit', header: 'Unit', render: (l) => <UnitSelect v={l.v} value={l.unitId} onChange={(id) => upd(l.key, { unitId: id })} /> },
            { key: 'q', header: 'Qty', render: (l) => <Input aria-label="Quantity" className="w-20" inputMode="decimal" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} /> },
            { key: 'c', header: 'Cost / unit', render: (l) => <Input aria-label="Unit cost" className="w-24" inputMode="decimal" value={l.unitCost} onChange={(e) => upd(l.key, { unitCost: e.target.value })} /> },
            { key: 'base', header: 'Base qty', align: 'right', render: (l) => fmt.qty(toNum(l.quantity) * factorOf(l.v, l.unitId)) },
            { key: 't', header: 'Total', align: 'right', render: (l) => fmt.money(toNum(l.quantity) * toNum(l.unitCost)) },
            { key: 'x', header: '', render: (l) => <button aria-label="Remove" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4 text-ink-faint" /></button> },
          ]} />
          <div className="border-t border-gray-100 px-4 py-3 text-right text-sm">Subtotal <span className="ml-2 font-semibold">{fmt.money(subtotal)}</span> · Total <span className="ml-1 font-semibold">{fmt.money(subtotal + toNum(h.freightAmount) + toNum(h.taxAmount))}</span></div>
        </Card>
        <Card title="Details">
          <div className="space-y-3">
            <Field label="Receive into"><Select value={h.warehouseId || whs?.[0]?.id || ''} onChange={(e) => setH({ ...h, warehouseId: e.target.value })} options={(whs ?? []).map((w) => ({ value: w.id, label: w.name }))} /></Field>
            <Field label="Expected delivery"><Input type="date" value={h.expectedDate} onChange={(e) => setH({ ...h, expectedDate: e.target.value })} /></Field>
            <Field label="Estimated inbound freight" hint="Actual freight is entered at receiving and added to landed cost"><Input inputMode="decimal" value={h.freightAmount} onChange={(e) => setH({ ...h, freightAmount: e.target.value })} /></Field>
            <Field label="Tax"><Input inputMode="decimal" value={h.taxAmount} onChange={(e) => setH({ ...h, taxAmount: e.target.value })} /></Field>
            <Field label="Supplier reference / quote #"><Input value={h.supplierRef} onChange={(e) => setH({ ...h, supplierRef: e.target.value })} /></Field>
            <Field label="Notes to supplier"><Textarea value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
          </div>
        </Card>
      </div>
    </>
  );
}
