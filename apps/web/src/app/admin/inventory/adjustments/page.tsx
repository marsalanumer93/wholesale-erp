'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { ADJUSTMENT_REASONS } from '@/lib/constants';
import { PickedVariant, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Table, Textarea, useAction } from '@/components/ui';

export default function AdjustmentsPage() {
  const { can, user } = useAuth();
  const { data, mutate, isLoading } = useApi<any[]>('/inventory/adjustments?pageSize=100');
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  return (
    <>
      <PageHeader title="Stock adjustments" subtitle="Write-offs, found stock, opening balances and damage moves. Adjustments need a second person to approve before they post."
        actions={can('inventory.adjust') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>New adjustment</Button>} />
      <Card pad={false}>
        <Table loading={isLoading} rows={data} empty="No adjustments yet." cols={[
          { key: 'number', header: 'Adjustment', render: (r) => <span className="font-medium">{r.number}</span> }, { key: 'createdAt', header: 'Created', render: (r) => fmt.date(r.createdAt) },
          { key: 'reasonCode', header: 'Reason', render: (r) => fmt.label(r.reasonCode) },
          { key: 'items', header: 'Lines', render: (r) => r.items.map((i: any) => `${i.variant.sku} ${toNum(i.quantityChange) > 0 ? '+' : ''}${fmt.qty(i.quantityChange)}${i.moveToBucket ? ` → ${fmt.label(i.moveToBucket)}` : ''}`).join(', ') },
          { key: 'notes', header: 'Notes', render: (r) => <span className="block max-w-xs truncate">{r.notes ?? ''}</span> },
          { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
          { key: 'x', header: '', render: (r) => ['DRAFT', 'PENDING_APPROVAL'].includes(r.status) && can('inventory.adjust_approve') && (
            r.createdById === user?.id ? <span className="text-xs text-ink-muted">Awaiting another approver</span> : (
            <div className="flex justify-end gap-1">
              <Button size="sm" variant="secondary" loading={busy === 'r' + r.id} onClick={() => run('r' + r.id, async () => { await api.post(`/inventory/adjustments/${r.id}/reject`); await mutate(); }, 'Adjustment rejected')}>Reject</Button>
              <Button size="sm" loading={busy === 'a' + r.id} onClick={() => run('a' + r.id, async () => { await api.post(`/inventory/adjustments/${r.id}/approve`); await mutate(); }, 'Adjustment approved and posted')}>Approve &amp; post</Button>
            </div>)) },
        ]} />
      </Card>
      {open && <NewAdjustment onClose={() => setOpen(false)} onDone={() => { setOpen(false); mutate(); }} />}
    </>
  );
}

type Line = { v: PickedVariant; quantityChange: string; mode: 'ON_HAND' | 'DAMAGE_MOVE' | 'DAMAGED_WRITE_OFF'; unitCost: string; notes: string };
function NewAdjustment({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const { data: whs } = useApi<any[]>('/inventory/warehouses');
  const [h, setH] = useState({ warehouseId: '', reasonCode: 'DAMAGE', notes: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const wh = h.warehouseId || whs?.[0]?.id || '';
  const upd = (i: number, p: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await api.post('/inventory/adjustments', {
        warehouseId: wh, reasonCode: h.reasonCode, notes: h.notes || undefined, submit: true,
        items: lines.map((l) => l.mode === 'DAMAGE_MOVE'
          ? { variantId: l.v.id, quantityChange: String(-Math.abs(toNum(l.quantityChange))), bucket: 'ON_HAND', moveToBucket: 'DAMAGED', notes: l.notes || undefined }
          : { variantId: l.v.id, quantityChange: l.quantityChange, bucket: l.mode === 'DAMAGED_WRITE_OFF' ? 'DAMAGED' : 'ON_HAND', unitCost: toNum(l.quantityChange) > 0 && l.unitCost ? l.unitCost : undefined, notes: l.notes || undefined }),
      });
      onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide title="New stock adjustment" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!lines.length || lines.some((l) => !toNum(l.quantityChange))} onClick={submit}>Submit for approval</Button></>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-3 gap-3">
        <Field label="Warehouse"><Select value={wh} onChange={(e) => setH({ ...h, warehouseId: e.target.value })} options={(whs ?? []).map((w) => ({ value: w.id, label: w.name }))} /></Field>
        <Field label="Reason"><Select value={h.reasonCode} onChange={(e) => setH({ ...h, reasonCode: e.target.value })} options={ADJUSTMENT_REASONS} /></Field>
        <Field label="Notes"><Input value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
      </div>
      <div className="my-3"><VariantPicker onPick={(v) => setLines([...lines, { v, quantityChange: '', mode: 'ON_HAND', unitCost: '', notes: '' }])} /></div>
      <Table dense rows={lines.map((l, i) => ({ ...l, i }))} empty="Add the items to adjust." cols={[
        { key: 'sku', header: 'Item', render: (l: any) => <><span className="font-mono">{l.v.sku}</span> <span className="text-ink-muted">{l.v.name}</span></> },
        { key: 'mode', header: 'Action', render: (l: any) => <Select aria-label="Action" className="w-56" value={l.mode} onChange={(e) => upd(l.i, { mode: e.target.value as Line['mode'] })} options={[{ value: 'ON_HAND', label: 'Change sellable stock (+/−)' }, { value: 'DAMAGE_MOVE', label: 'Move sellable → damaged' }, { value: 'DAMAGED_WRITE_OFF', label: 'Write off damaged stock (−)' }]} /> },
        { key: 'q', header: `Qty (base units)`, render: (l: any) => <Input aria-label="Quantity change" className="w-24" inputMode="decimal" placeholder={l.mode === 'ON_HAND' ? '+5 or -3' : 'qty'} value={l.quantityChange} onChange={(e) => upd(l.i, { quantityChange: e.target.value })} /> },
        ...(can('product.view_cost') ? [{ key: 'c', header: 'Unit cost (for increases)', render: (l: any) => l.mode === 'ON_HAND' && toNum(l.quantityChange) > 0 ? <Input aria-label="Unit cost" className="w-24" inputMode="decimal" placeholder="Avg cost" value={l.unitCost} onChange={(e) => upd(l.i, { unitCost: e.target.value })} /> : '' }] : []),
        { key: 'n', header: 'Line note', render: (l: any) => <Input aria-label="Line note" className="w-40" value={l.notes} onChange={(e) => upd(l.i, { notes: e.target.value })} /> },
        { key: 'x', header: '', render: (l: any) => <button aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== l.i))}><Trash2 className="h-4 w-4 text-ink-faint" /></button> },
      ]} />
      <p className="mt-3 text-xs text-ink-muted">Decreases are valued at the current weighted-average cost and post to inventory shrinkage. Increases use the cost you enter (or the current average) and update the average.</p>
    </Modal>
  );
}
