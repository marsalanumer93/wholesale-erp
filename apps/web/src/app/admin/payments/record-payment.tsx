'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { fmt, todayISO, toNum } from '@/lib/format';
import { PAYMENT_METHODS } from '@/lib/constants';
import { CustomerSelect } from '@/components/pickers';
import { Button, ErrorBox, Field, Input, Modal, Select, Table, Textarea } from '@/components/ui';
import { useToast } from '@/lib/toast';

/** Record a manual receipt (check, ACH, wire, cash) and allocate it to open invoices. */
export function RecordPaymentModal({ customerId: fixed, invoiceId, defaultAmount, onClose, onDone }: { customerId?: string; invoiceId?: string; defaultAmount?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [customerId, setCustomerId] = useState(fixed ?? '');
  const [f, setF] = useState({ method: 'CHECK', amount: defaultAmount ?? '', reference: '', receivedAt: todayISO(), notes: '' });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [auto, setAuto] = useState(!invoiceId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const { data } = useApi(customerId ? `/invoices?customerId=${customerId}&pageSize=200` : null);
  const open = rowsOf(data).filter((i: any) => toNum(i.balanceDue) > 0 && i.status !== 'VOID');
  useEffect(() => { if (invoiceId && defaultAmount) setAlloc({ [invoiceId]: defaultAmount }); }, [invoiceId, defaultAmount]);
  const allocated = Object.values(alloc).reduce((s, v) => s + toNum(v), 0);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const allocations = auto ? undefined : Object.entries(alloc).filter(([, v]) => toNum(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount }));
      const p = await api.post('/payments', { customerId, method: f.method, amount: f.amount, reference: f.reference || undefined, receivedAt: f.receivedAt ? new Date(f.receivedAt).toISOString() : undefined, notes: f.notes || undefined, allocations });
      toast.success(`Payment ${p.number} recorded`);
      onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <Modal open wide title="Record payment" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!customerId || !(toNum(f.amount) > 0) || (!auto && allocated > toNum(f.amount) + 0.001)} onClick={submit}>Record payment</Button></>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {!fixed && <Field label="Customer" className="col-span-2 md:col-span-3"><CustomerSelect value={customerId} onChange={setCustomerId} /></Field>}
        <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={PAYMENT_METHODS} /></Field>
        <Field label="Amount" required><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Received on"><Input type="date" value={f.receivedAt} onChange={(e) => setF({ ...f, receivedAt: e.target.value })} /></Field>
        <Field label="Reference (check #, ACH trace…)" className="col-span-2"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2 md:col-span-3"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      {customerId && (
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-4 text-sm">
            <label className="flex items-center gap-1.5"><input type="radio" checked={auto} onChange={() => setAuto(true)} />Apply automatically, oldest invoice first</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={!auto} onChange={() => setAuto(false)} />Choose invoices</label>
          </div>
          {!auto && (
            <>
              <Table dense rows={open} empty="No open invoices — the payment will be held as unapplied credit." cols={[
                { key: 'number', header: 'Invoice' }, { key: 'dueDate', header: 'Due', render: (i: any) => fmt.date(i.dueDate) },
                { key: 'balanceDue', header: 'Balance', align: 'right', render: (i: any) => fmt.money(i.balanceDue) },
                { key: 'a', header: 'Apply', render: (i: any) => <Input aria-label={`Apply to ${i.number}`} className="w-28" inputMode="decimal" value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} /> },
              ]} />
              <p className={`mt-2 text-right text-sm ${allocated > toNum(f.amount) + 0.001 ? 'text-red-700' : 'text-ink-muted'}`}>Allocated {fmt.money(allocated)} of {fmt.money(f.amount || 0)}; the rest stays as customer credit.</p>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
