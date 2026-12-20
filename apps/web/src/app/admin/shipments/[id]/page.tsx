'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, PageHeader, PromptModal, Select, Spinner, Table, Textarea, useAction } from '@/components/ui';

export default function ShipmentDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: s, error, mutate } = useApi<any>(`/shipments/${id}`);
  const { data: pick } = useApi<any>(can('order.fulfil') ? `/shipments/${id}/picking-list` : null);
  const { data: drivers } = useApi<any[]>('/admin/drivers');
  const { busy, run } = useAction();
  const [modal, setModal] = useState<'pack' | 'dispatch' | 'deliver' | 'cancel' | null>(null);
  const [f, setF] = useState<any>({});

  if (error) return <ErrorBox error={error} />;
  if (!s) return <Spinner />;
  const post = (key: string, path: string, body: any, msg: string) => run(key, async () => { await api.post(`/shipments/${id}/${path}`, body); await mutate(); setModal(null); }, msg);
  const open = (m: typeof modal, init: any = {}) => { setF(init); setModal(m); };
  const local = s.deliveryMethod === 'LOCAL_DELIVERY';

  return (
    <>
      <PageHeader back="/admin/shipments" title={<span className="flex items-center gap-3">Shipment {s.number} <Badge status={s.status} /></span>}
        subtitle={<>For <Link className="text-brand-700 hover:underline" href={`/admin/orders/${s.salesOrderId}`}>{s.salesOrder.number}</Link> · {s.salesOrder.customer.companyName} · {fmt.label(s.deliveryMethod)}</>}
        actions={<>
          {can('order.fulfil') && <Button variant="secondary" icon={<FileDown className="h-4 w-4" />} onClick={() => api.openPdf(`/shipments/${id}/picking-list.pdf`)}>Picking list</Button>}
          <Button variant="secondary" icon={<FileDown className="h-4 w-4" />} onClick={() => api.openPdf(`/shipments/${id}/packing-slip.pdf`)}>Packing slip</Button>
          {s.status === 'PENDING' && can('order.fulfil') && <Button loading={busy === 'pick'} onClick={() => post('pick', 'pick', {}, 'Picking started')}>Start picking</Button>}
          {['PENDING', 'PICKING'].includes(s.status) && can('order.fulfil') && <Button onClick={() => open('pack', { packageCount: '', totalWeightKg: '' })}>Mark packed</Button>}
          {['PACKED', 'PICKING', 'PENDING'].includes(s.status) && can('shipment.manage') && <Button onClick={() => open('dispatch', { carrier: s.carrier ?? '', trackingNumber: s.trackingNumber ?? '', trackingUrl: '', driverId: s.driverId ?? '', vehicle: s.vehicle ?? '', shippingCost: '', invoice: true })}>Dispatch</Button>}
          {['DISPATCHED', 'IN_TRANSIT'].includes(s.status) && can('shipment.deliver') && <Button onClick={() => open('deliver', { receivedByName: '', notes: '', deliveredAt: '' })}>Confirm delivery</Button>}
          {['PENDING', 'PICKING', 'PACKED'].includes(s.status) && can('shipment.manage') && <Button variant="ghost" className="text-red-700" onClick={() => setModal('cancel')}>Cancel</Button>}
        </>} />

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Items" pad={false}>
            <Table rows={s.items} cols={[
              { key: 'sku', header: 'SKU', render: (i: any) => <span className="font-mono">{i.salesOrderItem.sku}</span> },
              { key: 'desc', header: 'Product', render: (i: any) => i.salesOrderItem.description },
              { key: 'baseQuantity', header: 'Quantity (base)', align: 'right', render: (i: any) => fmt.qty(i.baseQuantity) },
              ...(can('product.view_cost') ? [{ key: 'unitCost', header: 'Unit cost (WAC)', align: 'right' as const, render: (i: any) => i.unitCost ? fmt.price(i.unitCost) : '—' }] : []),
            ]} />
          </Card>
          {pick && ['PENDING', 'PICKING'].includes(s.status) && (
            <Card title="Pick from (FEFO — earliest expiry first)" pad={false}>
              <Table dense rows={pick.rows ?? pick} cols={[
                { key: 'sku', header: 'SKU' }, { key: 'name', header: 'Product', render: (r: any) => <>{r.name}{r.bundleOf && <span className="text-xs text-ink-muted"> (part of {r.bundleOf})</span>}</> },
                { key: 'quantity', header: 'Pick', align: 'right', render: (r: any) => fmt.qty(r.quantity) },
                { key: 'bins', header: 'Bins', render: (r: any) => r.bins.length ? r.bins.map((b: any) => `${b.location}${b.batch ? ` [${b.batch}${b.expiry ? ' exp ' + fmt.date(b.expiry) : ''}]` : ''}: ${fmt.qty(b.qty)}`).join(' · ') : <span className="text-amber-700">No bin stock</span> },
              ]} />
            </Card>
          )}
        </div>
        <Card title="Details">
          <KV cols={1} items={[
            ['Ship to', fmt.address(s.shippingAddress)], ['Scheduled', fmt.date(s.scheduledDate)],
            ...(local ? [['Driver', s.driver ? `${fmt.name(s.driver.user)}${s.vehicle ? ` · ${s.vehicle}` : ''}` : 'Unassigned'] as [string, string]] : [['Carrier', s.carrier ?? '—'] as [string, string], ['Tracking', s.trackingUrl ? <a key="t" className="text-brand-700 hover:underline" href={s.trackingUrl} target="_blank" rel="noreferrer">{s.trackingNumber}</a> : s.trackingNumber ?? '—'] as [string, React.ReactNode]]),
            ['Packages', s.packageCount ?? '—'], ['Weight (kg)', s.totalWeightKg ?? '—'],
            ['Charge to customer', fmt.money(s.shippingCharge)], ['Our shipping cost', fmt.money(s.shippingCost)],
            ['Picked', fmt.dateTime(s.pickedAt)], ['Packed', fmt.dateTime(s.packedAt)], ['Dispatched', fmt.dateTime(s.dispatchedAt)], ['Delivered', fmt.dateTime(s.deliveredAt)],
            ...(s.receivedByName ? [['Received by', s.receivedByName] as [string, string]] : []), ...(s.deliveryNotes ? [['Delivery notes', s.deliveryNotes] as [string, string]] : []),
          ]} />
        </Card>
      </div>

      <Modal open={modal === 'pack'} title="Mark packed" onClose={() => setModal(null)} footer={<Button loading={busy === 'pack'} onClick={() => post('pack', 'pack', { packageCount: f.packageCount ? Number(f.packageCount) : undefined, totalWeightKg: f.totalWeightKg || undefined }, 'Shipment packed')}>Save</Button>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Packages"><Input type="number" min={1} value={f.packageCount ?? ''} onChange={(e) => setF({ ...f, packageCount: e.target.value })} /></Field>
          <Field label="Total weight (kg)"><Input inputMode="decimal" value={f.totalWeightKg ?? ''} onChange={(e) => setF({ ...f, totalWeightKg: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal open={modal === 'dispatch'} title="Dispatch shipment" onClose={() => setModal(null)} footer={<Button loading={busy === 'dispatch'} onClick={() => post('dispatch', 'dispatch', {
        carrier: f.carrier || undefined, trackingNumber: f.trackingNumber || undefined, trackingUrl: f.trackingUrl || undefined, driverId: f.driverId || undefined, vehicle: f.vehicle || undefined, shippingCost: f.shippingCost || undefined, invoice: f.invoice,
      }, 'Dispatched — stock issued and invoice created')}>Dispatch</Button>}>
        <div className="grid grid-cols-2 gap-3">
          {local ? <>
            <Field label="Driver" required><Select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} placeholder="Select driver" options={(drivers ?? []).map((d) => ({ value: d.id, label: fmt.name(d.user) }))} /></Field>
            <Field label="Vehicle"><Input value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} /></Field>
          </> : <>
            <Field label="Carrier" required><Input value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></Field>
            <Field label="Tracking number"><Input value={f.trackingNumber} onChange={(e) => setF({ ...f, trackingNumber: e.target.value })} /></Field>
            <Field label="Tracking URL" className="col-span-2"><Input value={f.trackingUrl} onChange={(e) => setF({ ...f, trackingUrl: e.target.value })} /></Field>
          </>}
          <Field label="Our shipping cost" hint="Recorded for freight-out reporting"><Input inputMode="decimal" value={f.shippingCost} onChange={(e) => setF({ ...f, shippingCost: e.target.value })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.invoice} onChange={(e) => setF({ ...f, invoice: e.target.checked })} />Create the invoice for this shipment now</label>
        </div>
        <p className="mt-3 text-xs text-ink-muted">Dispatch issues stock from inventory at the current weighted-average cost and posts cost of goods sold.</p>
      </Modal>
      <Modal open={modal === 'deliver'} title="Confirm delivery" onClose={() => setModal(null)} footer={<Button loading={busy === 'deliver'} onClick={() => post('deliver', 'deliver', { receivedByName: f.receivedByName || undefined, notes: f.notes || undefined, deliveredAt: f.deliveredAt ? new Date(f.deliveredAt).toISOString() : undefined }, 'Delivery confirmed')}>Confirm</Button>}>
        <div className="space-y-3">
          <Field label="Received by (name)" required={local} hint={local ? 'Required as proof of delivery for local deliveries.' : undefined}><Input value={f.receivedByName} onChange={(e) => setF({ ...f, receivedByName: e.target.value })} /></Field>
          <Field label="Delivered at"><Input type="datetime-local" value={f.deliveredAt} onChange={(e) => setF({ ...f, deliveredAt: e.target.value })} /></Field>
          <Field label="Notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Modal>
      <PromptModal open={modal === 'cancel'} title="Cancel shipment" label="Reason" danger confirmLabel="Cancel shipment" onClose={() => setModal(null)} onSubmit={(reason) => post('cancel', 'cancel', { reason }, 'Shipment cancelled')} />
    </>
  );
}
