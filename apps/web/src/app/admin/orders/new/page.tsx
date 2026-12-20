'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { DELIVERY_METHODS, PAYMENT_TERMS } from '@/lib/constants';
import { CustomerSelect, factorOf, PickedVariant, UnitSelect, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, KV, PageHeader, Select, Table, Textarea, useAction } from '@/components/ui';

interface Line { key: string; v: PickedVariant; unitId: string; quantity: string; quote?: any; quoteError?: string; override: string; reason: string }

export default function NewOrderPage() {
  const router = useRouter();
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [customerId, setCustomerId] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [h, setH] = useState({ deliveryMethod: 'LOCAL_DELIVERY', paymentTerms: '', billingAddressId: '', shippingAddressId: '', customerPo: '', requestedDate: '', shippingAmount: '', discountCode: '', notes: '', internalNotes: '', allowBackorder: true });
  const [error, setError] = useState<any>(null);
  const { data: customer } = useApi<any>(customerId ? `/customers/${customerId}` : null);
  const { data: credit } = useApi<any>(customerId ? `/customers/${customerId}/credit` : null);

  useEffect(() => {
    if (!customer) return;
    const def = (t: string) => customer.addresses.find((a: any) => a.type === t && a.isDefault)?.id ?? customer.addresses.find((a: any) => a.type === t)?.id ?? '';
    setH((s) => ({ ...s, billingAddressId: def('BILLING'), shippingAddressId: def('SHIPPING'), paymentTerms: customer.paymentTerms }));
  }, [customer]);

  // live quotes for each line (customer-specific price resolution)
  const quoteKey = lines.map((l) => `${l.v.id}:${l.unitId}:${l.quantity}`).join('|') + customerId;
  useEffect(() => {
    if (!customerId) return;
    let stop = false;
    const t = setTimeout(async () => {
      const next = await Promise.all(lines.map(async (l) => {
        if (!(toNum(l.quantity) > 0)) return { ...l, quote: undefined };
        try { return { ...l, quote: await api.post('/pricing/quote', { customerId, variantId: l.v.id, unitId: l.unitId, quantity: l.quantity }), quoteError: undefined }; }
        catch (e: any) { return { ...l, quote: undefined, quoteError: e.message }; }
      }));
      if (!stop) setLines((cur) => cur.map((c) => next.find((n) => n.key === c.key) ? { ...c, quote: next.find((n) => n.key === c.key)!.quote, quoteError: next.find((n) => n.key === c.key)!.quoteError } : c));
    }, 250);
    return () => { stop = true; clearTimeout(t); };
  }, [quoteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (v: PickedVariant) => {
    const caseUnit = v.units.find((u) => u.unitId !== v.baseUnit.id);
    setLines((ls) => [...ls, { key: crypto.randomUUID(), v, unitId: caseUnit?.unitId ?? v.baseUnit.id, quantity: '1', override: '', reason: '' }]);
  };
  const lineTotal = (l: Line) => toNum(l.quantity) * toNum(l.override || l.quote?.unitPrice);
  const subtotal = useMemo(() => lines.reduce((s, l) => s + lineTotal(l), 0), [lines]);

  const save = (submit: boolean) => run('save', async () => {
    setError(null);
    try {
      const o = await api.post('/orders', {
        customerId, submit, deliveryMethod: h.deliveryMethod, paymentTerms: h.paymentTerms || undefined,
        billingAddressId: h.billingAddressId || undefined, shippingAddressId: h.shippingAddressId || undefined,
        customerPo: h.customerPo || undefined, requestedDate: h.requestedDate || undefined, shippingAmount: h.shippingAmount || undefined,
        discountCode: h.discountCode || undefined, notes: h.notes || undefined, internalNotes: h.internalNotes || undefined, allowBackorder: h.allowBackorder,
        items: lines.map((l) => ({ variantId: l.v.id, unitId: l.unitId, quantity: l.quantity, ...(l.override ? { unitPrice: l.override, overrideReason: l.reason } : {}) })),
      });
      router.push(`/admin/orders/${o.id}`);
    } catch (e) { setError(e); throw e; }
  }, submit ? 'Order submitted' : 'Draft saved');

  const addresses = (t: string) => (customer?.addresses ?? []).filter((a: any) => a.type === t).map((a: any) => ({ value: a.id, label: fmt.address(a) }));
  const blocked = !customerId || !lines.length || lines.some((l) => !(toNum(l.quantity) > 0) || (l.override && !l.reason.trim()));

  return (
    <>
      <PageHeader title="New sales order" back="/admin/orders" actions={<>
        <Button variant="secondary" disabled={blocked} loading={busy === 'save'} onClick={() => save(false)}>Save draft</Button>
        <Button disabled={blocked} loading={busy === 'save'} onClick={() => save(true)}>Submit order</Button>
      </>} />
      <ErrorBox error={error} />
      <div className="mt-2 grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Customer">
            <CustomerSelect value={customerId} onChange={(id) => { setCustomerId(id); }} />
            {customer && credit && (
              <div className="mt-4">
                <KV cols={4} items={[
                  ['Terms', fmt.label(customer.paymentTerms)], ['Credit limit', fmt.money(credit.creditLimit)], ['Available credit', fmt.money(credit.available)],
                  ['Status', credit.onHold ? <Badge tone="red">Credit hold</Badge> : toNum(credit.overdue) > 0 ? <Badge tone="red">{fmt.money(credit.overdue)} overdue</Badge> : <Badge tone="green">In good standing</Badge>],
                ]} />
              </div>
            )}
          </Card>
          <Card title="Items" pad={false}>
            <div className="p-3"><VariantPicker onPick={add} /></div>
            <Table rows={lines} empty="Search above to add products." cols={[
              { key: 'sku', header: 'Product', render: (l) => <div><div className="font-medium">{l.v.name}</div><div className="font-mono text-xs text-ink-muted">{l.v.sku}</div></div> },
              { key: 'unit', header: 'Unit', render: (l) => <UnitSelect v={l.v} value={l.unitId} onChange={(id) => upd(l.key, { unitId: id })} /> },
              { key: 'qty', header: 'Qty', render: (l) => <Input aria-label="Quantity" className="w-20" inputMode="decimal" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} /> },
              { key: 'price', header: 'Price', render: (l) => l.quoteError ? <span className="text-xs text-red-700">{l.quoteError}</span> : l.quote ? (
                <div>
                  <div className="tabular-nums">{fmt.price(l.quote.unitPrice)} <span className="text-xs text-ink-muted">/ {l.v.units.find((u) => u.unitId === l.unitId)?.code ?? l.v.baseUnit.code}</span></div>
                  <div className="text-xs text-ink-muted">{fmt.label(l.quote.source)}{l.quote.listUnitPrice !== l.quote.unitPrice && <> · list {fmt.price(l.quote.listUnitPrice)}</>}</div>
                  {toNum(l.quote.minOrderBaseQty) > toNum(l.quantity) * factorOf(l.v, l.unitId) && <div className="text-xs text-amber-700">Minimum {fmt.qty(l.quote.minOrderBaseQty)} {l.v.baseUnit.code}</div>}
                </div>) : <span className="text-ink-faint">{customerId ? '…' : 'Pick a customer'}</span> },
              ...(can('pricing.override') ? [{ key: 'override', header: 'Override', render: (l: Line) => (
                <div className="space-y-1">
                  <Input aria-label="Override price" className="w-24" placeholder="Price" inputMode="decimal" value={l.override} onChange={(e) => upd(l.key, { override: e.target.value })} />
                  {l.override && <Input aria-label="Override reason" className="w-40" placeholder="Reason (required)" value={l.reason} onChange={(e) => upd(l.key, { reason: e.target.value })} />}
                </div>) }] : []),
              { key: 'total', header: 'Line total', align: 'right', render: (l) => fmt.money(lineTotal(l)) },
              { key: 'x', header: '', render: (l) => <button aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4 text-ink-faint hover:text-red-600" /></button> },
            ]} />
            <div className="flex justify-end border-t border-gray-100 px-4 py-3 text-sm">Subtotal (before tax &amp; shipping): <span className="ml-2 font-semibold tabular-nums">{fmt.money(subtotal)}</span></div>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Delivery & billing">
            <div className="space-y-3">
              <Field label="Delivery method"><Select value={h.deliveryMethod} onChange={(e) => setH({ ...h, deliveryMethod: e.target.value })} options={DELIVERY_METHODS} /></Field>
              <Field label="Ship to"><Select value={h.shippingAddressId} onChange={(e) => setH({ ...h, shippingAddressId: e.target.value })} options={addresses('SHIPPING')} placeholder="—" /></Field>
              <Field label="Bill to"><Select value={h.billingAddressId} onChange={(e) => setH({ ...h, billingAddressId: e.target.value })} options={addresses('BILLING')} placeholder="—" /></Field>
              <Field label="Payment terms"><Select value={h.paymentTerms} onChange={(e) => setH({ ...h, paymentTerms: e.target.value })} options={PAYMENT_TERMS} placeholder="Customer default" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Customer PO #"><Input value={h.customerPo} onChange={(e) => setH({ ...h, customerPo: e.target.value })} /></Field>
                <Field label="Requested date"><Input type="date" value={h.requestedDate} onChange={(e) => setH({ ...h, requestedDate: e.target.value })} /></Field>
                <Field label="Shipping charge"><Input inputMode="decimal" value={h.shippingAmount} onChange={(e) => setH({ ...h, shippingAmount: e.target.value })} /></Field>
                <Field label="Discount code"><Input value={h.discountCode} onChange={(e) => setH({ ...h, discountCode: e.target.value })} /></Field>
              </div>
              <Checkbox label="Allow backorders for unavailable items" checked={h.allowBackorder} onChange={(v) => setH({ ...h, allowBackorder: v })} />
              <Field label="Notes for customer"><Textarea value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Field>
              <Field label="Internal notes"><Textarea value={h.internalNotes} onChange={(e) => setH({ ...h, internalNotes: e.target.value })} /></Field>
            </div>
          </Card>
          <p className="text-xs text-ink-muted">Tax is calculated from the customer&apos;s tax status when the order is saved. Orders that exceed the customer&apos;s credit, include price overrides beyond your limit, or exceed the approval threshold go to Pending approval.</p>
        </div>
      </div>
    </>
  );
}
