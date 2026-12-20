'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, todayISO, toNum } from '@/lib/format';
import { PickedVariant, SupplierSelect, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, PageHeader, Select, Table, Tabs } from '@/components/ui';
import { useToast } from '@/lib/toast';

export default function BillsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('bills');
  const bills = useApi<any[]>('/supplier-invoices');
  const pays = useApi<any[]>(can('supplier_payment.manage') ? '/supplier-payments' : null);
  const rets = useApi<any[]>('/purchase-returns');
  const [pay, setPay] = useState(false);
  const [ret, setRet] = useState(false);
  return (
    <>
      <PageHeader title="Bills & supplier payments" subtitle="Accounts payable" actions={<>
        {can('po.return') && <Button variant="secondary" onClick={() => setRet(true)}>Return to supplier</Button>}
        {can('supplier_payment.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setPay(true)}>Pay supplier</Button>}
      </>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'bills', label: 'Bills' }, { key: 'payments', label: 'Payments' }, { key: 'returns', label: 'Supplier returns' }]} />
      {tab === 'bills' && <Card pad={false}><Table loading={bills.isLoading} rows={bills.data} empty="No bills. Enter bills from a received purchase order." cols={[
        { key: 'number', header: 'Ref' }, { key: 'supplierInvoiceNo', header: 'Supplier bill #' }, { key: 'supplier', header: 'Supplier', render: (r) => r.supplier?.name },
        { key: 'invoiceDate', header: 'Date', render: (r) => fmt.date(r.invoiceDate) }, { key: 'dueDate', header: 'Due', render: (r) => <span className={toNum(r.balanceDue) > 0 && new Date(r.dueDate) < new Date() ? 'font-medium text-red-700' : ''}>{fmt.date(r.dueDate)}</span> },
        { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> }, { key: 'total', header: 'Total', align: 'right', render: (r) => fmt.money(r.total) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (r) => fmt.money(r.balanceDue) },
      ]} /></Card>}
      {tab === 'payments' && <Card pad={false}><Table loading={pays.isLoading} rows={pays.data} empty="No supplier payments." cols={[
        { key: 'number', header: 'Payment' }, { key: 'supplier', header: 'Supplier', render: (r) => r.supplier?.name }, { key: 'paidAt', header: 'Paid', render: (r) => fmt.date(r.paidAt) },
        { key: 'method', header: 'Method', render: (r) => `${fmt.label(r.method)}${r.reference ? ` · ${r.reference}` : ''}` }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmt.money(r.amount) },
      ]} /></Card>}
      {tab === 'returns' && <Card pad={false}><Table loading={rets.isLoading} rows={rets.data} empty="No supplier returns." cols={[
        { key: 'number', header: 'Return' }, { key: 'supplier', header: 'Supplier', render: (r) => r.supplier?.name }, { key: 'createdAt', header: 'Date', render: (r) => fmt.date(r.createdAt) },
        { key: 'reason', header: 'Reason' }, { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> }, { key: 'total', header: 'Credit expected', align: 'right', render: (r) => fmt.money(r.totalAmount) },
      ]} /></Card>}
      {pay && <PayModal onClose={() => setPay(false)} onDone={() => { setPay(false); bills.mutate(); pays.mutate(); }} />}
      {ret && <ReturnModal onClose={() => setRet(false)} onDone={() => { setRet(false); rets.mutate(); }} />}
    </>
  );
}

function PayModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState('');
  const { data: bills } = useApi<any[]>('/supplier-invoices');
  const open = (bills ?? []).filter((b) => b.supplierId === supplierId && toNum(b.balanceDue) > 0);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [f, setF] = useState({ method: 'ACH', reference: '', paidAt: todayISO(), notes: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const total = Object.values(alloc).reduce((s, v) => s + toNum(v), 0);
  return (
    <Modal open wide title="Pay supplier" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!supplierId || total <= 0} onClick={async () => {
      setBusy(true); setErr(null);
      try { await api.post('/supplier-payments', { supplierId, method: f.method, amount: total.toFixed(2), paidAt: new Date(f.paidAt).toISOString(), reference: f.reference || undefined, notes: f.notes || undefined, allocations: Object.entries(alloc).filter(([, v]) => toNum(v) > 0).map(([supplierInvoiceId, amount]) => ({ supplierInvoiceId, amount })) }); toast.success('Payment recorded'); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Pay {fmt.money(total)}</Button></>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="Supplier" className="col-span-2"><SupplierSelect value={supplierId} onChange={(v) => { setSupplierId(v); setAlloc({}); }} /></Field>
        <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={['ACH', 'BANK_TRANSFER', 'CHECK', 'CARD', 'CASH']} /></Field>
        <Field label="Paid on"><Input type="date" value={f.paidAt} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></Field>
        <Field label="Reference" className="col-span-2"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
      {supplierId && <div className="mt-4"><Table dense rows={open} empty="No open bills for this supplier." cols={[
        { key: 'supplierInvoiceNo', header: 'Bill #' }, { key: 'dueDate', header: 'Due', render: (b: any) => fmt.date(b.dueDate) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (b: any) => fmt.money(b.balanceDue) },
        { key: 'x', header: 'Pay', render: (b: any) => <div className="flex items-center gap-2"><Input aria-label={`Pay ${b.supplierInvoiceNo}`} className="w-28" inputMode="decimal" value={alloc[b.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [b.id]: e.target.value })} /><button className="text-xs text-brand-700" onClick={() => setAlloc({ ...alloc, [b.id]: String(toNum(b.balanceDue)) })}>Full</button></div> },
      ]} /></div>}
    </Modal>
  );
}

function ReturnModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState('');
  const [reason, setReason] = useState('');
  const [fromDamaged, setFromDamaged] = useState(true);
  const [lines, setLines] = useState<{ v: PickedVariant; qty: string }[]>([]);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open wide title="Return goods to supplier" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!supplierId || !lines.length} onClick={async () => {
      setBusy(true); setErr(null);
      try { await api.post('/purchase-returns', { supplierId, reason: reason || undefined, fromDamaged, items: lines.map((l) => ({ variantId: l.v.id, baseQuantity: l.qty })) }); toast.success('Supplier return posted — stock reduced'); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Post return</Button></>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Supplier"><SupplierSelect value={supplierId} onChange={setSupplierId} /></Field>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
      <div className="my-3"><Checkbox label="Return from damaged stock (goods flagged damaged at receiving)" checked={fromDamaged} onChange={setFromDamaged} /></div>
      <VariantPicker onPick={(v) => setLines([...lines, { v, qty: '' }])} />
      <div className="mt-3"><Table dense rows={lines.map((l, i) => ({ ...l, i }))} cols={[
        { key: 'sku', header: 'SKU', render: (l: any) => l.v.sku }, { key: 'n', header: 'Product', render: (l: any) => l.v.name },
        { key: 'q', header: 'Qty (base units)', render: (l: any) => <Input aria-label="Quantity" className="w-24" inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === l.i ? { ...x, qty: e.target.value } : x)))} /> },
        { key: 'x', header: '', render: (l: any) => <button aria-label="Remove" onClick={() => setLines(lines.filter((_, j) => j !== l.i))}><Trash2 className="h-4 w-4 text-ink-faint" /></button> },
      ]} /></div>
      <p className="mt-3 text-xs text-ink-muted">Returned units leave inventory at their current average cost; the amount is recorded as a credit due from the supplier.</p>
    </Modal>
  );
}
