'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Check, ExternalLink, RotateCcw, ShoppingCart } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/lib/toast';
import { fmt, toNum } from '@/lib/format';
import { setCart, useStoreSettings } from '@/components/store';
import { StripePay, stripeConfigured } from '@/components/stripe-pay';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Spinner, Textarea, cx, useAction } from '@/components/ui';

const STEPS = ['PENDING_APPROVAL', 'CONFIRMED', 'PICKING', 'PACKED', 'SHIPPED', 'DELIVERED'];
const STEP_LABEL: Record<string, string> = { PENDING_APPROVAL: 'Received', CONFIRMED: 'Confirmed', PICKING: 'Being picked', PACKED: 'Packed', SHIPPED: 'On its way', DELIVERED: 'Delivered' };

export default function MyOrderPage() {
  return <Suspense fallback={<Spinner />}><MyOrder /></Suspense>;
}

function MyOrder() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { can } = useAuth();
  const { data: settings } = useStoreSettings();
  const { data: o, error, mutate } = useApi<any>(`/store/orders/${id}`);
  const { busy, run } = useAction();
  const [pay, setPay] = useState<any>(null);
  const [ret, setRet] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!o) return <Spinner />;
  const balance = toNum(o.total) - toNum(o.amountPaid);
  const prepaidUnpaid = o.paymentTerms === 'PREPAID' && balance > 0.004 && !['CANCELED', 'DRAFT'].includes(o.status);
  const processing = o.payments?.some((p: any) => p.status === 'PROCESSING');
  const reached = (s: string) => {
    const order = ['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED'];
    const cur = order.indexOf(o.status === 'PARTIALLY_SHIPPED' ? 'PACKED' : o.status);
    return cur >= order.indexOf(s) || (s === 'PENDING_APPROVAL' && cur > 0);
  };
  const cancelled = o.status === 'CANCELED';
  const returnable = o.items.some((i: any) => toNum(i.shippedBaseQty) - toNum(i.returnedBaseQty) > 0);
  return (
    <div className="space-y-5">
      {sp.get('placed') && <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><Check className="h-4 w-4" /> Thank you — order {o.number} has been placed. A confirmation email is on its way.</div>}
      {sp.get('paid') && <div className="rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm text-brand-900">Payment submitted. It will show here as soon as our payment provider confirms it.</div>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Order {o.number}</h1>
          <p className="text-sm text-ink-muted">Placed {fmt.dateTime(o.orderDate)}{o.customerPo && ` · PO ${o.customerPo}`} · <Badge status={o.status} /></p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('store.shop') && <Button variant="secondary" icon={<ShoppingCart className="h-4 w-4" />} loading={busy === 'r'} onClick={() => run('r', async () => { await setCart(await api.post(`/store/orders/${o.id}/reorder`, {})); router.push('/cart'); }, 'Items added to your cart at today’s prices')}>Buy again</Button>}
          {returnable && <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setRet(true)}>Request return</Button>}
          {['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'].includes(o.status) && <Button variant="danger" loading={busy === 'c'} onClick={() => confirm('Cancel this order?') && run('c', async () => { await api.post(`/store/orders/${o.id}/cancel`, {}); await mutate(); }, 'Order cancelled')}>Cancel order</Button>}
        </div>
      </div>

      {prepaidUnpaid && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-amber-900">{processing ? 'A payment is being processed for this order.' : `Payment of ${fmt.money(balance)} is due before this order ships.`}</p>
            {settings?.onlinePayments && stripeConfigured && !pay && (
              <div className="flex gap-2">{['CARD', 'ACH'].map((m) => <Button key={m} size="sm" variant={m === 'CARD' ? 'primary' : 'secondary'} loading={busy === m} onClick={() => run(m, async () => setPay(await api.post('/payments/intents', { salesOrderId: o.id, method: m })))}>{m === 'CARD' ? 'Pay by card' : 'Pay by ACH'}</Button>)}</div>
            )}
          </div>
          {pay && <div className="mt-4 max-w-md rounded-md bg-white p-4"><StripePay clientSecret={pay.clientSecret} returnPath={`/account/orders/${o.id}?paid=1`} /></div>}
        </div>
      )}

      {!cancelled ? (
        <ol className="grid grid-cols-3 gap-2 rounded-lg border border-gray-200 bg-white p-4 sm:grid-cols-6" aria-label="Order progress">
          {STEPS.map((s) => (
            <li key={s} className="flex flex-col items-center gap-1 text-center">
              <span className={cx('flex h-7 w-7 items-center justify-center rounded-full text-xs', reached(s) ? 'bg-brand-600 text-white' : 'bg-gray-100 text-gray-400')}>{reached(s) ? <Check className="h-4 w-4" /> : ''}</span>
              <span className={cx('text-xs', reached(s) ? 'font-medium text-ink' : 'text-ink-muted')}>{STEP_LABEL[s]}</span>
            </li>
          ))}
        </ol>
      ) : <p className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-ink-muted">This order was cancelled{o.cancelReason ? `: ${o.cancelReason}` : ''}.</p>}

      {o.shipments?.length > 0 && (
        <Card title="Deliveries">
          <ul className="divide-y divide-gray-100 text-sm">{o.shipments.map((s: any) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-mono">{s.number}</span> · <Badge status={s.status} /></span>
              <span className="text-ink-muted">
                {s.deliveredAt ? `Delivered ${fmt.dateTime(s.deliveredAt)}${s.receivedByName ? `, signed by ${s.receivedByName}` : ''}` : s.dispatchedAt ? `Dispatched ${fmt.dateTime(s.dispatchedAt)}` : 'Preparing'}
                {s.carrier && ` · ${s.carrier}`}
                {s.trackingNumber && (s.trackingUrl ? <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex items-center gap-0.5 text-brand-700 hover:underline">{s.trackingNumber}<ExternalLink className="h-3 w-3" /></a> : ` · ${s.trackingNumber}`)}
              </span>
            </li>
          ))}</ul>
        </Card>
      )}

      <Card pad={false} title="Items">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-4 py-2">Item</th><th className="px-4 py-2 text-right">Qty</th><th className="px-4 py-2 text-right">Price</th><th className="px-4 py-2 text-right">Total</th><th className="px-4 py-2 text-right">Shipped</th></tr></thead>
          <tbody>{o.items.map((i: any) => (
            <tr key={i.id} className="border-t border-gray-100">
              <td className="px-4 py-2"><div>{i.description}</div><div className="font-mono text-xs text-ink-muted">{i.sku}</div></td>
              <td className="px-4 py-2 text-right">{fmt.qty(i.quantity)} {i.unit?.code}</td><td className="px-4 py-2 text-right">{fmt.price(i.unitPrice)}</td>
              <td className="px-4 py-2 text-right">{fmt.money(i.lineTotal)}</td>
              <td className="px-4 py-2 text-right text-ink-muted">{fmt.qty(toNum(i.shippedBaseQty) / toNum(i.conversionFactor || 1))}{toNum(i.backorderedBaseQty) > 0 && <div className="text-xs text-amber-700">{fmt.qty(i.backorderedBaseQty)} backordered</div>}</td>
            </tr>
          ))}</tbody>
        </table>
        <dl className="ml-auto w-72 space-y-1 p-4 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{fmt.money(o.subtotal)}</dd></div>
          {toNum(o.discountAmount) > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount</dt><dd>−{fmt.money(o.discountAmount)}</dd></div>}
          {toNum(o.shippingAmount) > 0 && <div className="flex justify-between"><dt>Delivery</dt><dd>{fmt.money(o.shippingAmount)}</dd></div>}
          <div className="flex justify-between"><dt>Tax</dt><dd>{fmt.money(o.taxAmount)}</dd></div>
          <div className="flex justify-between border-t border-gray-200 pt-1 font-semibold"><dt>Total</dt><dd>{fmt.money(o.total)}</dd></div>
          {toNum(o.amountPaid) > 0 && <div className="flex justify-between text-ink-muted"><dt>Paid</dt><dd>{fmt.money(o.amountPaid)}</dd></div>}
        </dl>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Delivery"><p className="text-sm">{fmt.label(o.deliveryMethod)}</p>{o.deliveryMethod !== 'CUSTOMER_PICKUP' && <p className="mt-1 text-sm text-ink-muted">{fmt.address(o.shippingAddress)}</p>}</Card>
        <Card title="Invoices">
          {o.invoices?.length ? <ul className="space-y-1 text-sm">{o.invoices.map((i: any) => <li key={i.id} className="flex justify-between"><span className="font-mono">{i.number}</span><span>{fmt.money(i.total)} · <Badge status={i.status} /></span></li>)}</ul> : <p className="text-sm text-ink-muted">Invoiced when your order ships.</p>}
          {o.invoices?.length > 0 && <Link href="/account/invoices" className="mt-2 inline-block text-sm text-brand-700 hover:underline">View & download invoices</Link>}
        </Card>
      </div>
      {ret && <ReturnModal o={o} onClose={() => setRet(false)} onDone={() => { setRet(false); toast.success('Return requested. We’ll be in touch with a return authorization.'); router.push('/account/returns'); }} />}
    </div>
  );
}

function ReturnModal({ o, onClose, onDone }: { o: any; onClose: () => void; onDone: () => void }) {
  const lines = o.items.map((i: any) => ({ i, max: toNum(i.shippedBaseQty) - toNum(i.returnedBaseQty) })).filter((x: any) => x.max > 0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const items = Object.entries(qty).filter(([, v]) => toNum(v) > 0).map(([salesOrderItemId, baseQuantity]) => ({ salesOrderItemId, baseQuantity }));
  const save = async () => {
    setErr(null); setSaving(true);
    try { await api.post('/store/returns', { salesOrderId: o.id, reason, notes: notes || undefined, items }); onDone(); } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open wide title={`Return items from ${o.number}`} onClose={onClose} footer={<Button disabled={!items.length || !reason.trim()} loading={saving} onClick={save}>Submit request</Button>}>
      <ErrorBox error={err} />
      <table className="w-full text-sm"><thead className="text-left text-xs text-ink-muted"><tr><th className="pb-1">Item</th><th className="pb-1 text-right">Returnable (base units)</th><th className="w-32 pb-1 text-right">Return qty</th></tr></thead>
        <tbody>{lines.map(({ i, max }: any) => (
          <tr key={i.id} className="border-t border-gray-100"><td className="py-2">{i.description} <span className="font-mono text-xs text-ink-muted">{i.sku}</span></td><td className="py-2 text-right">{fmt.qty(max)}</td>
            <td className="py-2 text-right"><Input className="text-right" inputMode="decimal" value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} placeholder="0" aria-label={`Return quantity for ${i.sku}`} />{toNum(qty[i.id]) > max && <div className="text-xs text-red-700">Max {fmt.qty(max)}</div>}</td></tr>
        ))}</tbody></table>
      <div className="mt-4 grid gap-3">
        <Field label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged in transit, wrong item" /></Field>
        <Field label="Details"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
      <p className="mt-2 text-xs text-ink-muted">Returns are reviewed before authorization. A restocking fee may apply to undamaged goods.</p>
    </Modal>
  );
}
