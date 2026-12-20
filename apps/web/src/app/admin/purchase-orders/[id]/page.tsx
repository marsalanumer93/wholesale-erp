'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, todayISO, toNum } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, PageHeader, PromptModal, Select, Spinner, Table, Textarea, useAction } from '@/components/ui';
import { useToast } from '@/lib/toast';

export default function PODetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: po, error, mutate } = useApi<any>(`/purchase-orders/${id}`);
  const { busy, run } = useAction();
  const [modal, setModal] = useState<'reject' | 'cancel' | 'receive' | 'bill' | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (!po) return <Spinner />;
  const act = (k: string, path: string, body: any, msg: string) => run(k, async () => { await api.post(`/purchase-orders/${id}/${path}`, body); await mutate(); setModal(null); }, msg);
  const receivable = ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status);

  return (
    <>
      <PageHeader back="/admin/purchase-orders" title={<span className="flex items-center gap-3">{po.number} <Badge status={po.status} /></span>}
        subtitle={<><Link className="text-brand-700 hover:underline" href={`/admin/suppliers/${po.supplierId}`}>{po.supplier.name}</Link> · {po.warehouse.name} · ordered {fmt.date(po.orderDate)}</>}
        actions={<>
          <Button variant="secondary" icon={<FileDown className="h-4 w-4" />} onClick={() => api.openPdf(`/purchase-orders/${id}/pdf`)}>PDF</Button>
          {po.status === 'DRAFT' && can('po.create') && <Button loading={busy === 'submit'} onClick={() => act('submit', 'submit', {}, 'Submitted')}>Submit for approval</Button>}
          {po.status === 'PENDING_APPROVAL' && can('po.approve') && <>
            <Button variant="secondary" onClick={() => setModal('reject')}>Reject</Button>
            <Button loading={busy === 'approve'} onClick={() => act('approve', 'approve', {}, 'PO approved')}>Approve</Button>
          </>}
          {po.status === 'APPROVED' && can('po.create') && <Button variant="secondary" loading={busy === 'send'} onClick={() => act('send', 'send', {}, 'Marked as sent to supplier')}>Mark sent</Button>}
          {receivable && can('po.receive') && <Button onClick={() => setModal('receive')}>Receive goods</Button>}
          {po.receipts.length > 0 && can('supplier_invoice.manage') && <Button variant="secondary" onClick={() => setModal('bill')}>Enter supplier bill</Button>}
          {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED'].includes(po.status) && can('po.create') && <Button variant="ghost" className="text-red-700" onClick={() => setModal('cancel')}>Cancel PO</Button>}
        </>} />
      {po.rejectedReason && <div className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">Rejected: {po.rejectedReason}</div>}

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Lines" pad={false}>
            <Table rows={po.items} cols={[
              { key: 'sku', header: 'Product', render: (i: any) => <div><div>{i.variant.product.name}</div><div className="font-mono text-xs text-ink-muted">{i.variant.sku}</div></div> },
              { key: 'quantity', header: 'Ordered', align: 'right', render: (i: any) => <>{fmt.qty(i.quantity)} {i.unit?.code}<div className="text-xs text-ink-muted">{fmt.qty(i.baseQuantity)} base</div></> },
              { key: 'unitCost', header: 'Cost', align: 'right', render: (i: any) => fmt.price(i.unitCost) },
              { key: 'received', header: 'Received', align: 'right', render: (i: any) => fmt.qty(i.receivedBaseQty) },
              { key: 'damaged', header: 'Damaged / rejected', align: 'right', render: (i: any) => `${fmt.qty(i.damagedBaseQty)} / ${fmt.qty(i.rejectedBaseQty)}` },
              { key: 'open', header: 'Open', align: 'right', render: (i: any) => <span className="font-medium">{fmt.qty(toNum(i.baseQuantity) - toNum(i.receivedBaseQty))}</span> },
              { key: 'lineTotal', header: 'Total', align: 'right', render: (i: any) => fmt.money(i.lineTotal) },
            ]} />
            <div className="ml-auto max-w-xs space-y-1 border-t border-gray-100 p-4 text-sm">
              {[['Subtotal', po.subtotal], ['Freight', po.freightAmount], ['Tax', po.taxAmount]].map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-ink-muted">{k}</span><span className="tabular-nums">{fmt.money(v)}</span></div>)}
              <div className="flex justify-between border-t border-gray-100 pt-1 font-semibold"><span>Total</span><span>{fmt.money(po.total)}</span></div>
            </div>
          </Card>
          <Card title="Goods receipts" pad={false}>
            <Table rows={po.receipts} empty="Nothing received yet." cols={[
              { key: 'number', header: 'Receipt' }, { key: 'receivedAt', header: 'Received', render: (r: any) => fmt.dateTime(r.receivedAt) },
              { key: 'freightAmount', header: 'Freight', align: 'right', render: (r: any) => fmt.money(r.freightAmount) },
              { key: 'freightCapitalized', header: 'Freight treatment', render: (r: any) => (r.freightCapitalized ? `Capitalized (${fmt.label(r.freightAllocation)})` : 'Expensed') },
              { key: 'status', header: 'Status', render: (r: any) => <Badge status={r.status} /> },
            ]} />
          </Card>
          {po.invoices?.length > 0 && (
            <Card title="Supplier bills" pad={false}>
              <Table rows={po.invoices} cols={[{ key: 'supplierInvoiceNo', header: 'Bill #' }, { key: 'invoiceDate', header: 'Date', render: (b: any) => fmt.date(b.invoiceDate) }, { key: 'status', header: 'Status', render: (b: any) => <Badge status={b.status} /> }, { key: 'total', header: 'Total', align: 'right', render: (b: any) => fmt.money(b.total) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (b: any) => fmt.money(b.balanceDue) }]} />
            </Card>
          )}
        </div>
        <Card title="Details">
          <KV cols={1} items={[['Expected', fmt.date(po.expectedDate)], ['Supplier ref', po.supplierRef ?? '—'], ['Submitted', fmt.dateTime(po.submittedAt)], ['Approved', fmt.dateTime(po.approvedAt)], ['Sent', fmt.dateTime(po.sentAt)], ['Notes', po.notes ?? '—']]} />
        </Card>
      </div>

      <PromptModal open={modal === 'reject'} title="Reject purchase order" label="Reason" danger confirmLabel="Reject" onClose={() => setModal(null)} onSubmit={(reason) => act('reject', 'reject', { reason }, 'PO rejected')} />
      <PromptModal open={modal === 'cancel'} title="Cancel purchase order" label="Reason" danger confirmLabel="Cancel PO" onClose={() => setModal(null)} onSubmit={(reason) => act('cancel', 'cancel', { reason }, 'PO cancelled')} />
      {modal === 'receive' && <ReceiveModal po={po} onClose={() => setModal(null)} onDone={async () => { await mutate(); setModal(null); }} />}
      {modal === 'bill' && <BillModal po={po} onClose={() => setModal(null)} onDone={async () => { await mutate(); setModal(null); }} />}
    </>
  );
}

function ReceiveModal({ po, onClose, onDone }: { po: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = po.items.filter((i: any) => toNum(i.baseQuantity) - toNum(i.receivedBaseQty) > 0);
  const { data: locs } = useApi<any[]>(`/inventory/warehouses/${po.warehouseId}/locations`);
  const [rows, setRows] = useState<Record<string, any>>(Object.fromEntries(open.map((i: any) => [i.id, { acceptedQty: String(toNum(i.baseQuantity) - toNum(i.receivedBaseQty)), damagedQty: '', rejectedQty: '', locationId: '', batchNumber: '', expiryDate: '', inspectionNotes: '' }])));
  const [h, setH] = useState({ freightAmount: '', freightAllocation: '', carrier: '', packingSlipRef: '', notes: '', receivedAt: todayISO() });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const set = (id: string, k: string, v: string) => setRows({ ...rows, [id]: { ...rows[id], [k]: v } });
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post(`/purchase-orders/${po.id}/receipts`, {
        freightAmount: h.freightAmount || undefined, freightAllocation: h.freightAllocation || undefined, carrier: h.carrier || undefined, packingSlipRef: h.packingSlipRef || undefined, notes: h.notes || undefined,
        receivedAt: h.receivedAt ? new Date(h.receivedAt).toISOString() : undefined,
        items: Object.entries(rows).filter(([, v]) => toNum(v.acceptedQty) + toNum(v.damagedQty) + toNum(v.rejectedQty) > 0).map(([purchaseOrderItemId, v]) => ({
          purchaseOrderItemId, acceptedQty: v.acceptedQty || '0', damagedQty: v.damagedQty || undefined, rejectedQty: v.rejectedQty || undefined, locationId: v.locationId || undefined,
          batchNumber: v.batchNumber || undefined, expiryDate: v.expiryDate || undefined, inspectionNotes: v.inspectionNotes || undefined,
        })),
      });
      toast.success(`Receipt ${r.number ?? ''} posted — stock and average cost updated`);
      onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide title={`Receive against ${po.number}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={submit}>Post receipt</Button></>}>
      <ErrorBox error={err} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="Received on"><Input type="date" value={h.receivedAt} onChange={(e) => setH({ ...h, receivedAt: e.target.value })} /></Field>
        <Field label="Inbound freight charge"><Input inputMode="decimal" value={h.freightAmount} onChange={(e) => setH({ ...h, freightAmount: e.target.value })} /></Field>
        <Field label="Freight allocation"><Select value={h.freightAllocation} onChange={(e) => setH({ ...h, freightAllocation: e.target.value })} placeholder="Company default" options={['BY_VALUE', 'BY_QUANTITY', 'BY_WEIGHT']} /></Field>
        <Field label="Carrier"><Input value={h.carrier} onChange={(e) => setH({ ...h, carrier: e.target.value })} /></Field>
        <Field label="Packing slip #"><Input value={h.packingSlipRef} onChange={(e) => setH({ ...h, packingSlipRef: e.target.value })} /></Field>
        <Field label="Notes" className="md:col-span-3"><Input value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
      </div>
      <Table dense rows={open} cols={[
        { key: 'sku', header: 'SKU', render: (i: any) => <span className="font-mono">{i.variant.sku}</span> },
        { key: 'open', header: 'Open (base)', align: 'right', render: (i: any) => fmt.qty(toNum(i.baseQuantity) - toNum(i.receivedBaseQty)) },
        { key: 'a', header: 'Accepted', render: (i: any) => <Input aria-label={`Accepted ${i.variant.sku}`} className="w-20" inputMode="decimal" value={rows[i.id].acceptedQty} onChange={(e) => set(i.id, 'acceptedQty', e.target.value)} /> },
        { key: 'd', header: 'Damaged', render: (i: any) => <Input aria-label={`Damaged ${i.variant.sku}`} className="w-20" inputMode="decimal" value={rows[i.id].damagedQty} onChange={(e) => set(i.id, 'damagedQty', e.target.value)} /> },
        { key: 'r', header: 'Rejected', render: (i: any) => <Input aria-label={`Rejected ${i.variant.sku}`} className="w-20" inputMode="decimal" value={rows[i.id].rejectedQty} onChange={(e) => set(i.id, 'rejectedQty', e.target.value)} /> },
        { key: 'l', header: 'Put away to', render: (i: any) => <Select aria-label="Bin" className="w-32" value={rows[i.id].locationId} onChange={(e) => set(i.id, 'locationId', e.target.value)} placeholder="Unassigned" options={(locs ?? []).filter((l) => l.isActive !== false).map((l) => ({ value: l.id, label: l.code }))} /> },
        { key: 'b', header: 'Batch / lot', render: (i: any) => <Input aria-label="Batch" className="w-24" placeholder={i.variant.product.trackBatches ? 'Required' : ''} value={rows[i.id].batchNumber} onChange={(e) => set(i.id, 'batchNumber', e.target.value)} /> },
        { key: 'e', header: 'Expiry', render: (i: any) => <Input aria-label="Expiry" type="date" className="w-36" value={rows[i.id].expiryDate} onChange={(e) => set(i.id, 'expiryDate', e.target.value)} /> },
        { key: 'n', header: 'Inspection notes', render: (i: any) => <Input aria-label="Inspection notes" className="w-36" value={rows[i.id].inspectionNotes} onChange={(e) => set(i.id, 'inspectionNotes', e.target.value)} /> },
      ]} />
      <p className="mt-3 text-xs text-ink-muted">Quantities are in base units. Only accepted units increase sellable stock and the weighted-average cost (purchase cost plus allocated freight). Damaged units are held in the damaged bucket for a supplier return; rejected units are not taken into stock.</p>
    </Modal>
  );
}

function BillModal({ po, onClose, onDone }: { po: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const received = po.items.reduce((s: number, i: any) => s + (toNum(i.receivedBaseQty) - toNum(i.damagedBaseQty) - toNum(i.rejectedBaseQty)) * (toNum(i.unitCost) / toNum(i.conversionFactor || 1)), 0);
  const [f, setF] = useState({ supplierInvoiceNo: '', invoiceDate: todayISO(), dueDate: '', subtotal: received.toFixed(2), freightAmount: '', taxAmount: '', notes: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Enter supplier bill" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.supplierInvoiceNo || !f.subtotal} onClick={async () => {
      setBusy(true); setErr(null);
      try { await api.post('/supplier-invoices', { supplierId: po.supplierId, purchaseOrderId: po.id, supplierInvoiceNo: f.supplierInvoiceNo, invoiceDate: f.invoiceDate, dueDate: f.dueDate || undefined, subtotal: f.subtotal, freightAmount: f.freightAmount || undefined, taxAmount: f.taxAmount || undefined, notes: f.notes || undefined }); toast.success('Bill recorded'); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Save bill</Button></>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Supplier invoice #" required><Input value={f.supplierInvoiceNo} onChange={(e) => setF({ ...f, supplierInvoiceNo: e.target.value })} /></Field>
        <Field label="Invoice date"><Input type="date" value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} /></Field>
        <Field label="Due date" hint="Blank uses supplier terms"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Goods subtotal" hint="Received value at PO cost shown; enter the billed amount"><Input inputMode="decimal" value={f.subtotal} onChange={(e) => setF({ ...f, subtotal: e.target.value })} /></Field>
        <Field label="Freight billed"><Input inputMode="decimal" value={f.freightAmount} onChange={(e) => setF({ ...f, freightAmount: e.target.value })} /></Field>
        <Field label="Tax"><Input inputMode="decimal" value={f.taxAmount} onChange={(e) => setF({ ...f, taxAmount: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <p className="mt-3 text-xs text-ink-muted">The bill clears goods-received-not-invoiced. Any difference from the received value posts to purchase price variance.</p>
    </Modal>
  );
}
