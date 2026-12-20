'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { fmt, toNum } from '@/lib/format';
import { DELIVERY_METHODS } from '@/lib/constants';
import { setCart, useCart, useStoreSettings } from '@/components/store';
import { StripePay, stripeConfigured } from '@/components/stripe-pay';
import { Button, ErrorBox, Field, Input, Select, Spinner, Textarea, cx } from '@/components/ui';

export default function CheckoutPage() {
  const router = useRouter();
  const { data: cart, isLoading, enabled } = useCart();
  const { data: settings } = useStoreSettings();
  const online = !!(settings?.onlinePayments && stripeConfigured);
  const [f, setF] = useState({ shippingAddressId: '', billingAddressId: '', deliveryMethod: 'LOCAL_DELIVERY', customerPo: '', notes: '', discountCode: '', paymentMethod: '' });
  const [err, setErr] = useState<any>(null);
  const [placing, setPlacing] = useState(false);
  const [pay, setPay] = useState<{ order: any; payment: any } | null>(null);
  const ship = useMemo(() => (cart?.addresses ?? []).filter((a: any) => a.type === 'SHIPPING'), [cart]);
  const bill = useMemo(() => (cart?.addresses ?? []).filter((a: any) => a.type === 'BILLING'), [cart]);
  const prepaid = cart?.paymentTerms === 'PREPAID';
  useEffect(() => {
    if (!cart) return;
    setF((x) => ({
      ...x,
      shippingAddressId: x.shippingAddressId || (ship.find((a: any) => a.isDefault) ?? ship[0])?.id || '',
      billingAddressId: x.billingAddressId || (bill.find((a: any) => a.isDefault) ?? bill[0])?.id || '',
      paymentMethod: x.paymentMethod || (prepaid ? (online ? 'CARD' : '') : 'ON_ACCOUNT'),
    }));
  }, [cart, online]); // eslint-disable-line react-hooks/exhaustive-deps

  if (pay) return <PaymentStep order={pay.order} payment={pay.payment} />;
  if (isLoading || !cart) return enabled ? <Spinner /> : <p className="text-sm text-ink-muted">Checkout is available to approved customers. <Link href="/cart" className="text-brand-700 underline">Back to cart</Link></p>;
  if (!cart.lines.length) return <p className="text-sm text-ink-muted">Your cart is empty. <Link href="/catalog" className="text-brand-700 underline">Browse the catalog</Link></p>;

  const methods = [
    !prepaid && { key: 'ON_ACCOUNT', label: 'Pay on account', desc: `Invoice on ${fmt.label(cart.paymentTerms)} terms${cart.availableCredit != null ? ` · ${fmt.money(cart.availableCredit)} credit available` : ''}` },
    online && { key: 'CARD', label: 'Credit or debit card', desc: 'Pay now. Your order is released once payment clears.' },
    online && { key: 'ACH', label: 'Bank transfer (ACH)', desc: 'Pay from a US bank account. Takes 3–5 business days to clear.' },
  ].filter(Boolean) as { key: string; label: string; desc: string }[];

  const place = async () => {
    setErr(null); setPlacing(true);
    try {
      const body: any = { ...f };
      for (const k of Object.keys(body)) if (body[k] === '') delete body[k];
      if (f.deliveryMethod === 'CUSTOMER_PICKUP') delete body.shippingAddressId;
      const r = await api.post<any>('/store/checkout', body);
      await setCart(undefined);
      if (r.payment?.clientSecret) setPay(r);
      else router.replace(`/account/orders/${r.order.id}?placed=1`);
    } catch (e) { setErr(e); } finally { setPlacing(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-5">
        <h1 className="text-xl font-semibold">Checkout</h1>
        <ErrorBox error={err} />
        <Section n={1} title="Delivery">
          <div className="grid gap-2 sm:grid-cols-3">{DELIVERY_METHODS.map((m) => (
            <button key={m} onClick={() => setF({ ...f, deliveryMethod: m })} className={cx('rounded-md border p-3 text-left text-sm', f.deliveryMethod === m ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-gray-300 bg-white')}>
              <div className="font-medium">{({ LOCAL_DELIVERY: 'Our delivery', THIRD_PARTY_SHIPPING: 'Ship by carrier', CUSTOMER_PICKUP: 'Pick up' } as any)[m]}</div>
              <div className="text-xs text-ink-muted">{({ LOCAL_DELIVERY: 'Local route, delivered by our driver', THIRD_PARTY_SHIPPING: 'UPS, FedEx or freight, with tracking', CUSTOMER_PICKUP: 'Collect from our warehouse' } as any)[m]}</div>
            </button>
          ))}</div>
          {f.deliveryMethod !== 'CUSTOMER_PICKUP' && (
            ship.length ? (
              <Field label="Ship to" className="mt-3"><Select value={f.shippingAddressId} onChange={(e) => setF({ ...f, shippingAddressId: e.target.value })} options={ship.map((a: any) => ({ value: a.id, label: fmt.address(a) }))} /></Field>
            ) : <p className="mt-3 text-sm text-amber-700">No shipping address on file. <Link href="/account?addAddress=SHIPPING" className="underline">Add one</Link> before placing the order.</p>
          )}
        </Section>
        <Section n={2} title="Order details">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Your PO number"><Input value={f.customerPo} onChange={(e) => setF({ ...f, customerPo: e.target.value })} /></Field>
            <Field label="Discount code"><Input value={f.discountCode} onChange={(e) => setF({ ...f, discountCode: e.target.value.toUpperCase() })} /></Field>
            {bill.length > 0 && <Field label="Bill to" className="sm:col-span-2"><Select value={f.billingAddressId} onChange={(e) => setF({ ...f, billingAddressId: e.target.value })} options={bill.map((a: any) => ({ value: a.id, label: fmt.address(a) }))} /></Field>}
            <Field label="Delivery notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Dock hours, gate code, contact on site…" /></Field>
          </div>
        </Section>
        <Section n={3} title="Payment">
          {methods.length === 0 ? <p className="text-sm text-amber-700">Your account requires payment at checkout, but online payments are not enabled. Please contact us to place this order.</p> : (
            <div className="space-y-2">{methods.map((m) => (
              <label key={m.key} className={cx('flex cursor-pointer gap-3 rounded-md border p-3', f.paymentMethod === m.key ? 'border-brand-600 bg-brand-50' : 'border-gray-300 bg-white')}>
                <input type="radio" name="pm" className="mt-1" checked={f.paymentMethod === m.key} onChange={() => setF({ ...f, paymentMethod: m.key })} />
                <span><span className="block text-sm font-medium">{m.label}</span><span className="block text-xs text-ink-muted">{m.desc}</span></span>
              </label>
            ))}</div>
          )}
        </Section>
      </div>
      <aside className="h-fit rounded-lg border border-gray-200 bg-white p-4 lg:sticky lg:top-20">
        <h2 className="mb-3 font-semibold">Order summary</h2>
        <ul className="max-h-72 space-y-2 overflow-auto text-sm">{cart.lines.map((l: any) => <li key={l.id} className="flex justify-between gap-2"><span className="min-w-0 truncate">{fmt.qty(l.quantity)} {l.unit.code} × {l.name}</span><span className="shrink-0">{fmt.money(l.lineTotal)}</span></li>)}</ul>
        <dl className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-sm">
          <div className="flex justify-between font-medium"><dt>Subtotal</dt><dd>{fmt.money(cart.subtotal)}</dd></div>
          <div className="flex justify-between text-ink-muted"><dt>Sales tax</dt><dd>Added to your order</dd></div>
        </dl>
        {f.paymentMethod === 'ON_ACCOUNT' && cart.availableCredit != null && toNum(cart.subtotal) > toNum(cart.availableCredit) && <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-900">Above your available credit — the order will be held for our review.</p>}
        <Button className="mt-4 w-full justify-center" loading={placing} disabled={!f.paymentMethod || (f.deliveryMethod !== 'CUSTOMER_PICKUP' && !f.shippingAddressId) || !cart.canCheckout} onClick={place}>{f.paymentMethod === 'ON_ACCOUNT' ? 'Place order' : 'Continue to payment'}</Button>
        <p className="mt-2 text-center text-xs text-ink-muted">Prices are confirmed when the order is placed.</p>
      </aside>
    </div>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return <section className="rounded-lg border border-gray-200 bg-white p-4"><h2 className="mb-3 flex items-center gap-2 font-semibold"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-900 text-xs text-white">{n}</span>{title}</h2>{children}</section>;
}

function PaymentStep({ order, payment }: { order: any; payment: any }) {
  return (
    <div className="mx-auto max-w-lg rounded-lg border border-gray-200 bg-white p-6">
      <h1 className="text-xl font-semibold">Pay for order {order.number}</h1>
      <p className="mt-1 text-sm text-ink-muted">Amount due {fmt.money(payment.amount)}. Your order is saved; it ships once payment is confirmed.</p>
      <div className="mt-5">
        <StripePay clientSecret={payment.clientSecret} returnPath={`/account/orders/${order.id}?paid=1`}>
          <Link href={`/account/orders/${order.id}`} className="mt-3 block text-center text-sm text-ink-muted hover:underline">Pay later</Link>
        </StripePay>
      </div>
    </div>
  );
}
