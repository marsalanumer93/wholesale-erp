'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { DELIVERY_METHODS } from '@/lib/constants';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, PageHeader, PromptModal, Select, Spinner, Table, Textarea, useAction } from '@/components/ui';

const OPEN = ['CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED'];

export default function OrderDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const { data: o, error, mutate } = useApi<any>(`/orders/${id}`);
  const { busy, run } = useAction();
  const [modal, setModal] = useState<'reject' | 'cancel' | 'ship' | 'return' | 'invoice' | null>(null);

  if (error) return <ErrorBox error={error} />;
  if (!o) return <Spinner />;
  const act = (key: string, path: string, body: any, msg: string) => run(key, async () => { await api.post(path, body); await mutate(); setModal(null); }, msg);
  const shippable = o.items.some((i: any) => toNum(i.reservedBaseQty) > 0);
  const uninvoiced = o.items.some((i: any) => toNum(i.shippedBaseQty) > toNum(i.invoicedBaseQty));
  const returnable = o.items.some((i: any) => toNum(i.shippedBaseQty) > toNum(i.returnedBaseQty));
  const balance = toNum(o.total) - toNum(o.amountPaid);

  return (
    <>
      <PageHeader back="/admin/orders" title={<span className="flex items-center gap-3">Order {o.number} <Badge status={o.status} /></span>}
        subtitle={<><Link className="text-brand-700 hover:underline" href={`/admin/customers/${o.customerId}`}>{o.customer.companyName}</Link> · {fmt.label(o.channel)} order · {fmt.date(o.orderDate)}{o.customerPo && <> · PO {o.customerPo}</>}</>}
        actions={<>
          {o.status === 'DRAFT' && can('order.create') && <>
            <Button loading={busy === 'submit'} onClick={() => act('submit', `/orders/${id}/submit`, {}, 'Order submitted')}>Submit</Button>
          </>}
          {o.status === 'PENDING_APPROVAL' && can('order.approve') && <>
            <Button variant="secondary" onClick={() => setModal('reject')}>Reject</Button>
            <Button loading={busy === 'approve'} onClick={() => act('approve', `/orders/${id}/approve`, {}, 'Order approved')}>Approve</Button>
          </>}
          {OPEN.includes(o.status) && shippable && can('order.fulfil') && <Button onClick={() => setModal('ship')}>Create shipment</Button>}
          {uninvoiced && can('invoice.manage') && <Button variant="secondary" onClick={() => setModal('invoice')}>Invoice shipped items</Button>}
          {returnable && can('return.manage') && <Button variant="secondary" onClick={() => setModal('return')}>Create return</Button>}
          {can('order.create') && <Button variant="secondary" loading={busy === 'reorder'} onClick={() => run('reorder', async () => { const n = await api.post(`/orders/${id}/reorder`, {}); router.push(`/admin/orders/${n.id}`); }, 'Draft created from this order')}>Reorder</Button>}
          {['DRAFT', 'PENDING_APPROVAL', ...OPEN].includes(o.status) && can('order.cancel') && <Button variant="ghost" className="text-red-700" onClick={() => setModal('cancel')}>Cancel order</Button>}
        </>} />

      {o.approvalRequired && o.status === 'PENDING_APPROVAL' && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><strong>Needs approval:</strong> {o.approvalReason}</div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Items" pad={false}>
            <Table rows={o.items} cols={[
              { key: 'sku', header: 'Product', render: (i: any) => <div><div className="font-medium">{i.description}</div><div className="font-mono text-xs text-ink-muted">{i.sku}</div></div> },
              { key: 'quantity', header: 'Qty', align: 'right', render: (i: any) => <>{fmt.qty(i.quantity)} {i.unit?.code}<div className="text-xs text-ink-muted">{fmt.qty(i.baseQuantity)} base</div></> },
              { key: 'unitPrice', header: 'Unit price', align: 'right', render: (i: any) => <>{fmt.price(i.unitPrice)}<div className="text-xs text-ink-muted">{i.isPriceOverridden ? <span title={i.overrideReason}>Override</span> : fmt.label(i.priceSource)}</div></> },
              { key: 'fulfil', header: 'Reserved / backordered', align: 'right', render: (i: any) => <>{fmt.qty(i.reservedBaseQty)} / <span className={toNum(i.backorderedBaseQty) > 0 ? 'text-amber-700' : ''}>{fmt.qty(i.backorderedBaseQty)}</span></> },
              { key: 'shipped', header: 'Shipped / invoiced', align: 'right', render: (i: any) => `${fmt.qty(i.shippedBaseQty)} / ${fmt.qty(i.invoicedBaseQty)}` },
              { key: 'returned', header: 'Returned', align: 'right', render: (i: any) => fmt.qty(i.returnedBaseQty) },
              { key: 'lineTotal', header: 'Total', align: 'right', render: (i: any) => fmt.money(i.lineTotal) },
            ]} />
            <div className="ml-auto max-w-xs space-y-1 border-t border-gray-100 p-4 text-sm">
              {[['Subtotal', o.subtotal], ['Discount', o.discountAmount], ['Shipping', o.shippingAmount], ['Tax', o.taxAmount]].map(([k, v]) => toNum(v) !== 0 || k === 'Subtotal' || k === 'Tax' ? <div key={k} className="flex justify-between"><span className="text-ink-muted">{k}</span><span className="tabular-nums">{fmt.money(k === 'Discount' ? -toNum(v) : v)}</span></div> : null)}
              <div className="flex justify-between border-t border-gray-100 pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{fmt.money(o.total)}</span></div>
              <div className="flex justify-between text-ink-muted"><span>Paid / deposits</span><span className="tabular-nums">{fmt.money(o.amountPaid)}</span></div>
            </div>
          </Card>

          <Card title="Shipments" pad={false}>
            <Table rows={o.shipments} empty="No shipments yet." rowHref={(s: any) => `/admin/shipments/${s.id}`} cols={[
              { key: 'number', header: 'Shipment' }, { key: 'status', header: 'Status', render: (s: any) => <Badge status={s.status} /> },
              { key: 'deliveryMethod', header: 'Method', render: (s: any) => fmt.label(s.deliveryMethod) },
              { key: 'carrier', header: 'Carrier / tracking', render: (s: any) => [s.carrier, s.trackingNumber].filter(Boolean).join(' · ') || '—' },
              { key: 'dispatchedAt', header: 'Dispatched', render: (s: any) => fmt.dateTime(s.dispatchedAt) },
            ]} />
          </Card>
          <Card title="Invoices" pad={false}>
            <Table rows={o.invoices} empty="Invoices are created automatically when goods are dispatched." rowHref={(i: any) => `/admin/invoices/${i.id}`} cols={[
              { key: 'number', header: 'Invoice' }, { key: 'status', header: 'Status', render: (i: any) => <Badge status={i.status} /> },
              { key: 'invoiceDate', header: 'Date', render: (i: any) => fmt.date(i.invoiceDate) }, { key: 'dueDate', header: 'Due', render: (i: any) => fmt.date(i.dueDate) },
              { key: 'total', header: 'Total', align: 'right', render: (i: any) => fmt.money(i.total) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (i: any) => fmt.money(i.balanceDue) },
            ]} />
          </Card>
          {o.returns?.length > 0 && (
            <Card title="Returns" pad={false}>
              <Table rows={o.returns} rowHref={(r: any) => `/admin/returns/${r.id}`} cols={[
                { key: 'number', header: 'RMA' }, { key: 'status', header: 'Status', render: (r: any) => <Badge status={r.status} /> }, { key: 'reason', header: 'Reason' },
                { key: 'createdAt', header: 'Requested', render: (r: any) => fmt.date(r.createdAt) },
              ]} />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Details">
            <KV cols={1} items={[
              ['Payment terms', fmt.label(o.paymentTerms)], ['Delivery', fmt.label(o.deliveryMethod)], ['Ship to', fmt.address(o.shippingAddress)], ['Bill to', fmt.address(o.billingAddress)],
              ['Requested date', fmt.date(o.requestedDate)], ['Backorders', o.allowBackorder ? 'Allowed' : 'Not allowed'],
              ['Balance on order', <span key="b" className="tabular-nums">{fmt.money(balance)}</span>],
              ...(o.notes ? [['Customer notes', o.notes] as [string, string]] : []), ...(o.internalNotes ? [['Internal notes', o.internalNotes] as [string, string]] : []),
              ...(o.cancelReason ? [['Cancel reason', o.cancelReason] as [string, string]] : []),
            ]} />
          </Card>
          {o.payments?.length > 0 && (
            <Card title="Payments & deposits" pad={false}>
              <Table dense rows={o.payments} cols={[{ key: 'number', header: 'Payment' }, { key: 'method', header: 'Method', render: (p: any) => fmt.label(p.method) }, { key: 'amount', header: 'Amount', align: 'right', render: (p: any) => fmt.money(p.amount) }]} />
            </Card>
          )}
          <Card title="History">
            <ol className="space-y-3 text-sm">
              {[...o.statusHistory].reverse().map((h: any) => (
                <li key={h.id} className="flex gap-3">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-gray-300" />
                  <div><div className="text-ink">{h.fromStatus ? `${fmt.label(h.fromStatus)} → ` : ''}{fmt.label(h.toStatus)}</div>{h.note && <div className="text-xs text-ink-muted">{h.note}</div>}<div className="text-xs text-ink-faint">{fmt.dateTime(h.createdAt)}</div></div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      <PromptModal open={modal === 'reject'} title="Reject order" label="Reason" danger confirmLabel="Reject" onClose={() => setModal(null)} onSubmit={(reason) => act('reject', `/orders/${id}/reject`, { reason }, 'Order rejected')} />
      <PromptModal open={modal === 'cancel'} title="Cancel order" label="Reason for cancelling" danger confirmLabel="Cancel order" onClose={() => setModal(null)} onSubmit={(reason) => act('cancel', `/orders/${id}/cancel`, { reason }, 'Order cancelled; reservations released')} />
      {modal === 'ship' && <ShipModal order={o} onClose={() => setModal(null)} onDone={async (sid) => { await mutate(); router.push(`/admin/shipments/${sid}`); }} />}
      {modal === 'invoice' && <QtyModal title="Invoice shipped items" order={o} max={(i) => toNum(i.shippedBaseQty) - toNum(i.invoicedBaseQty)} confirm="Create invoice"
        onClose={() => setModal(null)} onSubmit={async (items) => { const inv = await api.post(`/orders/${id}/invoices`, { items }); router.push(`/admin/invoices/${inv.id}`); }} />}
      {modal === 'return' && <ReturnModal order={o} onClose={() => setModal(null)} onDone={(rid) => router.push(`/admin/returns/${rid}`)} />}
    </>
  );
}

function QtyModal({ title, order, max, confirm, onClose, onSubmit, children }: { title: string; order: any; max: (i: any) => number; confirm: string; onClose: () => void; onSubmit: (items: { salesOrderItemId: string; baseQuantity: string }[]) => Promise<void>; children?: React.ReactNode }) {
  const lines = order.items.filter((i: any) => max(i) > 0);
  const [q, setQ] = useState<Record<string, string>>(Object.fromEntries(lines.map((i: any) => [i.id, String(max(i))])));
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open wide title={title} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} onClick={async () => {
      setBusy(true); setErr(null);
      try { await onSubmit(Object.entries(q).filter(([, v]) => toNum(v) > 0).map(([k, v]) => ({ salesOrderItemId: k, baseQuantity: v }))); } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>{confirm}</Button></>}>
      <ErrorBox error={err} />
      {children}
      <Table dense rows={lines} cols={[
        { key: 'sku', header: 'SKU' }, { key: 'description', header: 'Product' },
        { key: 'max', header: 'Available', align: 'right', render: (i: any) => fmt.qty(max(i)) },
        { key: 'q', header: 'Quantity (base units)', render: (i: any) => <Input aria-label={`Quantity for ${i.sku}`} className="w-28" inputMode="decimal" value={q[i.id]} onChange={(e) => setQ({ ...q, [i.id]: e.target.value })} /> },
      ]} />
    </Modal>
  );
}

function ShipModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: (id: string) => void }) {
  const { data: drivers } = useApi<any[]>('/admin/drivers');
  const [f, setF] = useState({ deliveryMethod: order.deliveryMethod, carrier: '', driverId: '', scheduledDate: '', shippingCharge: '', notes: '' });
  return (
    <QtyModal title="Create shipment" order={order} max={(i) => toNum(i.reservedBaseQty)} confirm="Create shipment" onClose={onClose}
      onSubmit={async (items) => {
        const s = await api.post(`/orders/${order.id}/shipments`, { items, deliveryMethod: f.deliveryMethod, carrier: f.carrier || undefined, driverId: f.driverId || undefined, scheduledDate: f.scheduledDate || undefined, shippingCharge: f.shippingCharge || undefined, notes: f.notes || undefined });
        onDone(s.id);
      }}>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Field label="Delivery method"><Select value={f.deliveryMethod} onChange={(e) => setF({ ...f, deliveryMethod: e.target.value })} options={DELIVERY_METHODS} /></Field>
        {f.deliveryMethod === 'LOCAL_DELIVERY'
          ? <Field label="Driver"><Select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} placeholder="Assign later" options={(drivers ?? []).map((d) => ({ value: d.id, label: `${fmt.name(d.user)}${d.vehiclePlate ? ` (${d.vehiclePlate})` : ''}` }))} /></Field>
          : <Field label="Carrier"><Input value={f.carrier} placeholder="UPS, FedEx, freight…" onChange={(e) => setF({ ...f, carrier: e.target.value })} /></Field>}
        <Field label="Scheduled date"><Input type="date" value={f.scheduledDate} onChange={(e) => setF({ ...f, scheduledDate: e.target.value })} /></Field>
        <Field label="Shipping charge to customer"><Input inputMode="decimal" value={f.shippingCharge} onChange={(e) => setF({ ...f, shippingCharge: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <p className="mb-2 text-xs text-ink-muted">Only reserved stock can be shipped. Backordered quantities are allocated automatically when stock is received.</p>
    </QtyModal>
  );
}

function ReturnModal({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: (id: string) => void }) {
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState('CREDIT_NOTE');
  return (
    <QtyModal title="Create return authorization (RMA)" order={order} max={(i) => toNum(i.shippedBaseQty) - toNum(i.returnedBaseQty)} confirm="Create RMA" onClose={onClose}
      onSubmit={async (items) => {
        if (!reason.trim()) throw new Error('Enter a reason for the return');
        const r = await api.post('/returns', { salesOrderId: order.id, reason, resolution, items });
        onDone(r.id);
      }}>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Field label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label="Resolution"><Select value={resolution} onChange={(e) => setResolution(e.target.value)} options={['CREDIT_NOTE', 'REFUND', 'EXCHANGE']} /></Field>
      </div>
    </QtyModal>
  );
}
