'use client';
import { useState } from 'react';
import { FileDown, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Pagination, SearchInput, Select, Table, Tabs, Textarea } from '@/components/ui';
import { useToast } from '@/lib/toast';
import { RecordPaymentModal } from './record-payment';

export default function PaymentsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('payments');
  const [record, setRecord] = useState(false);
  const l = useList('/payments');
  const cn = useApi<any[]>('/credit-notes');
  const rf = useApi<any[]>('/refunds');
  const [allocFor, setAllocFor] = useState<any>(null);
  const [refundFor, setRefundFor] = useState<{ payment?: any; creditNote?: any } | null>(null);
  const [applyFor, setApplyFor] = useState<any>(null);

  return (
    <>
      <PageHeader title="Payments" subtitle="Customer receipts, credit notes and refunds" actions={can('payment.record') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setRecord(true)}>Record payment</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'payments', label: 'Payments' }, { key: 'credit', label: 'Credit notes' }, { key: 'refunds', label: 'Refunds' }]} />
      {tab === 'payments' && (
        <Card pad={false}>
          <div className="border-b border-gray-100 p-3"><SearchInput className="w-72" value={l.filters.search} onChange={(v) => l.set('search', v)} placeholder="Payment # or reference…" /></div>
          <Table loading={l.isLoading} rows={l.rows} cols={[
            { key: 'number', header: 'Payment', render: (r) => <span className="font-medium">{r.number}</span> },
            { key: 'customer', header: 'Customer', render: (r) => r.customer?.companyName },
            { key: 'receivedAt', header: 'Received', render: (r) => fmt.date(r.receivedAt) },
            { key: 'method', header: 'Method', render: (r) => <>{fmt.label(r.method)}{r.reference && <span className="text-xs text-ink-muted"> · {r.reference}</span>}</> },
            { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
            { key: 'applied', header: 'Applied to', render: (r) => r.allocations.map((a: any) => a.invoice.number).join(', ') || (r.isDeposit ? 'Order deposit' : '—') },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmt.money(r.amount) },
            { key: 'unapplied', header: 'Unapplied', align: 'right', render: (r) => fmt.money(toNum(r.amount) - toNum(r.amountAllocated) - toNum(r.amountRefunded)) },
            { key: 'x', header: '', render: (r) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" aria-label="Receipt PDF" onClick={() => api.openPdf(`/payments/${r.id}/receipt.pdf`)}><FileDown className="h-4 w-4" /></Button>
                {r.status === 'SUCCEEDED' && toNum(r.amount) - toNum(r.amountAllocated) - toNum(r.amountRefunded) > 0.004 && can('payment.record') && <Button size="sm" variant="secondary" onClick={() => setAllocFor(r)}>Apply</Button>}
                {r.status === 'SUCCEEDED' && toNum(r.amount) - toNum(r.amountAllocated) - toNum(r.amountRefunded) > 0.004 && can('payment.refund') && <Button size="sm" variant="secondary" onClick={() => setRefundFor({ payment: r })}>Refund</Button>}
              </div>) },
          ]} />
          <Pagination page={l.page} pageSize={l.pageSize} total={l.total} onPage={l.setPage} />
        </Card>
      )}
      {tab === 'credit' && (
        <Card pad={false}>
          <Table loading={cn.isLoading} rows={cn.data} empty="No credit notes." cols={[
            { key: 'number', header: 'Credit note', render: (r) => <span className="font-medium">{r.number}</span> }, { key: 'customer', header: 'Customer', render: (r) => r.customer?.companyName },
            { key: 'issuedAt', header: 'Issued', render: (r) => fmt.date(r.issuedAt) }, { key: 'reason', header: 'Reason' },
            { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
            { key: 'total', header: 'Total', align: 'right', render: (r) => fmt.money(r.total) },
            { key: 'remaining', header: 'Remaining', align: 'right', render: (r) => fmt.money(toNum(r.total) - toNum(r.amountApplied) - toNum(r.amountRefunded)) },
            { key: 'x', header: '', render: (r) => toNum(r.total) - toNum(r.amountApplied) - toNum(r.amountRefunded) > 0.004 && (
              <div className="flex justify-end gap-1">
                {can('payment.record') && <Button size="sm" variant="secondary" onClick={() => setApplyFor(r)}>Apply to invoice</Button>}
                {can('payment.refund') && <Button size="sm" variant="secondary" onClick={() => setRefundFor({ creditNote: r })}>Refund</Button>}
              </div>) },
          ]} />
        </Card>
      )}
      {tab === 'refunds' && (
        <Card pad={false}>
          <Table loading={rf.isLoading} rows={rf.data} empty="No refunds issued." cols={[
            { key: 'number', header: 'Refund' }, { key: 'createdAt', header: 'Date', render: (r) => fmt.date(r.createdAt) }, { key: 'method', header: 'Method', render: (r) => fmt.label(r.method) },
            { key: 'reason', header: 'Reason' }, { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmt.money(r.amount) },
          ]} />
        </Card>
      )}
      {record && <RecordPaymentModal onClose={() => setRecord(false)} onDone={() => { setRecord(false); l.mutate(); }} />}
      {allocFor && <AllocateModal payment={allocFor} onClose={() => setAllocFor(null)} onDone={() => { setAllocFor(null); l.mutate(); }} />}
      {applyFor && <ApplyCreditModal note={applyFor} onClose={() => setApplyFor(null)} onDone={() => { setApplyFor(null); cn.mutate(); }} />}
      {refundFor && <RefundModal target={refundFor} onClose={() => setRefundFor(null)} onDone={() => { setRefundFor(null); l.mutate(); cn.mutate(); rf.mutate(); }} />}
    </>
  );
}

function InvoiceAmountModal({ title, customerId, max, onClose, submit }: { title: string; customerId: string; max: number; onClose: () => void; submit: (rows: { invoiceId: string; amount: string }[]) => Promise<void> }) {
  const { data } = useApi(`/invoices?customerId=${customerId}&pageSize=200`);
  const open = rowsOf(data).filter((i: any) => toNum(i.balanceDue) > 0 && i.status !== 'VOID');
  const [a, setA] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  const total = Object.values(a).reduce((s, v) => s + toNum(v), 0);
  return (
    <Modal open wide title={title} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={total <= 0 || total > max + 0.001} onClick={async () => {
      setBusy(true); setErr(null);
      try { await submit(Object.entries(a).filter(([, v]) => toNum(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount }))); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Apply {fmt.money(total)}</Button></>}>
      <ErrorBox error={err} />
      <p className="mb-2 text-sm text-ink-muted">Available to apply: <strong className="text-ink">{fmt.money(max)}</strong></p>
      <Table dense rows={open} empty="This customer has no open invoices." cols={[
        { key: 'number', header: 'Invoice' }, { key: 'dueDate', header: 'Due', render: (i: any) => fmt.date(i.dueDate) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (i: any) => fmt.money(i.balanceDue) },
        { key: 'x', header: 'Apply', render: (i: any) => <Input aria-label={`Apply to ${i.number}`} className="w-28" inputMode="decimal" value={a[i.id] ?? ''} onChange={(e) => setA({ ...a, [i.id]: e.target.value })} /> },
      ]} />
    </Modal>
  );
}
function AllocateModal({ payment, onClose, onDone }: { payment: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  return <InvoiceAmountModal title={`Apply ${payment.number}`} customerId={payment.customerId} max={toNum(payment.amount) - toNum(payment.amountAllocated) - toNum(payment.amountRefunded)} onClose={onClose}
    submit={async (rows) => { await api.post(`/payments/${payment.id}/allocate`, { allocations: rows }); toast.success('Payment applied'); onDone(); }} />;
}
function ApplyCreditModal({ note, onClose, onDone }: { note: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  return <InvoiceAmountModal title={`Apply credit note ${note.number}`} customerId={note.customerId} max={toNum(note.total) - toNum(note.amountApplied) - toNum(note.amountRefunded)} onClose={onClose}
    submit={async (rows) => { for (const r of rows) await api.post(`/credit-notes/${note.id}/apply`, r); toast.success('Credit applied'); onDone(); }} />;
}
function RefundModal({ target, onClose, onDone }: { target: { payment?: any; creditNote?: any }; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const src = target.payment ?? target.creditNote;
  const max = target.payment ? toNum(src.amount) - toNum(src.amountAllocated) - toNum(src.amountRefunded) : toNum(src.total) - toNum(src.amountApplied) - toNum(src.amountRefunded);
  const [f, setF] = useState({ amount: max.toFixed(2), method: 'BANK_TRANSFER', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<any>(null);
  return (
    <Modal open title={`Refund ${src.number}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!(toNum(f.amount) > 0) || toNum(f.amount) > max + 0.001} onClick={async () => {
      setBusy(true); setErr(null);
      try { await api.post('/refunds', { paymentId: target.payment?.id, creditNoteId: target.creditNote?.id, amount: f.amount, method: target.creditNote ? f.method : undefined, reason: f.reason || undefined }); toast.success('Refund issued'); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Issue refund</Button></>}>
      <ErrorBox error={err} />
      <div className="space-y-3">
        <Field label={`Amount (max ${fmt.money(max)})`}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        {target.creditNote && <Field label="Refund method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={['BANK_TRANSFER', 'ACH', 'CHECK', 'CASH']} /></Field>}
        <Field label="Reason"><Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {target.payment?.gatewayProvider === 'stripe' && <p className="text-xs text-ink-muted">This payment was taken online; the refund is sent back to the card through Stripe.</p>}
      </div>
    </Modal>
  );
}
