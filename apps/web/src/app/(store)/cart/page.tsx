'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/lib/toast';
import { fmt, toNum } from '@/lib/format';
import { CART_KEY, ProductImage, QtyStepper, setCart, useCart } from '@/components/store';
import { ErrorBox, LinkButton, Spinner } from '@/components/ui';

export default function CartPage() {
  const { user, loading } = useAuth();
  const { data: cart, error, isLoading, enabled } = useCart();
  if (loading || (enabled && isLoading)) return <Spinner />;
  if (!user) return <Gate>Sign in to see your cart. <Link href="/login?next=/cart" className="text-brand-700 underline">Sign in</Link></Gate>;
  if (!enabled) return <Gate>{user.type === 'EMPLOYEE' ? 'Staff accounts place orders from the back office.' : 'Your account is awaiting approval. Ordering opens once it is approved.'}</Gate>;
  if (error) return <ErrorBox error={error} />;
  if (!cart?.lines.length) return <Gate>Your cart is empty. <Link href="/catalog" className="text-brand-700 underline">Browse the catalog</Link></Gate>;
  const overCredit = cart.availableCredit != null && toNum(cart.subtotal) > toNum(cart.availableCredit);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section>
        <h1 className="mb-4 text-xl font-semibold">Cart <span className="text-base font-normal text-ink-muted">({cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'})</span></h1>
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
          {cart.lines.map((l: any) => <Line key={l.id} l={l} />)}
        </ul>
      </section>
      <aside className="h-fit space-y-4 rounded-lg border border-gray-200 bg-white p-4 lg:sticky lg:top-20">
        <h2 className="font-semibold">Summary</h2>
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="font-medium">{fmt.money(cart.subtotal)}</dd></div>
          <div className="flex justify-between text-ink-muted"><dt>Tax & delivery</dt><dd>Calculated at checkout</dd></div>
          <div className="flex justify-between border-t border-gray-100 pt-1.5 text-ink-muted"><dt>Payment terms</dt><dd>{fmt.label(cart.paymentTerms)}</dd></div>
          {cart.availableCredit != null && <div className="flex justify-between text-ink-muted"><dt>Available credit</dt><dd>{fmt.money(cart.availableCredit)}</dd></div>}
        </dl>
        {overCredit && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">This order is above your available credit. You can still place it; it will be held for review, or you can pay by card at checkout.</p>}
        {!cart.canCheckout && <p className="rounded-md bg-red-50 p-2 text-xs text-red-800">Fix the highlighted lines before checking out.</p>}
        {cart.canCheckout ? <LinkButton href="/checkout" variant="primary" className="w-full justify-center">Checkout</LinkButton> : <button disabled className="h-10 w-full rounded-md bg-gray-200 text-sm text-gray-500">Checkout</button>}
        <Link href="/catalog" className="block text-center text-sm text-brand-700 hover:underline">Continue shopping</Link>
      </aside>
    </div>
  );
}

function Gate({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-10 text-center text-sm text-ink-muted">{children}</div>;
}

function Line({ l }: { l: any }) {
  const [qty, setQty] = useState(String(toNum(l.quantity)));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => setQty(String(toNum(l.quantity))), [l.quantity]);
  const commit = async (v: string) => {
    if (toNum(v) === toNum(l.quantity) || !(toNum(v) >= 0)) return;
    setBusy(true);
    try { await setCart(await api.patch(`${CART_KEY}/items/${l.id}`, { quantity: v })); } catch (e: any) { toast.error(e.message); setQty(String(toNum(l.quantity))); } finally { setBusy(false); }
  };
  useEffect(() => { const t = setTimeout(() => commit(qty), 600); return () => clearTimeout(t); }, [qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const remove = async () => { setBusy(true); try { await setCart(await api.del(`${CART_KEY}/items/${l.id}`)); } catch (e: any) { toast.error(e.message); setBusy(false); } };
  const blocking = l.warnings.some((w: string) => /^(Minimum|Order in|No longer)/.test(w));
  return (
    <li className={`flex gap-4 p-4 ${busy ? 'opacity-60' : ''}`}>
      <Link href={`/products/${l.slug}`} className="shrink-0"><ProductImage fileId={l.image} alt={l.name} className="h-20 w-20 rounded border border-gray-100" /></Link>
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-3">
          <div className="min-w-0">
            <Link href={`/products/${l.slug}`} className="font-medium hover:text-brand-700">{l.name}</Link>
            <div className="text-xs text-ink-muted"><span className="font-mono">{l.sku}</span>{l.variantName && l.variantName !== 'Default' && ` · ${l.variantName}`}</div>
          </div>
          <div className="text-right"><div className="font-medium">{fmt.money(l.lineTotal)}</div><div className="text-xs text-ink-muted">{fmt.price(l.unitPrice)} / {l.unit.code}</div>
            {toNum(l.listUnitPrice) > toNum(l.unitPrice) && <div className="text-xs text-emerald-700">You save {fmt.money((toNum(l.listUnitPrice) - toNum(l.unitPrice)) * toNum(l.quantity))}</div>}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <QtyStepper value={qty} onChange={setQty} min={0} />
          <span className="text-sm text-ink-muted">{l.unit.code}</span>
          <button onClick={remove} className="ml-auto inline-flex items-center gap-1 text-sm text-ink-muted hover:text-red-600"><Trash2 className="h-4 w-4" /> Remove</button>
        </div>
        {l.warnings.map((w: string) => <div key={w} className={`mt-2 flex items-center gap-1.5 text-xs ${blocking && /^(Minimum|Order in|No longer)/.test(w) ? 'text-red-700' : 'text-amber-700'}`}><AlertTriangle className="h-3.5 w-3.5" />{w}</div>)}
        {l.nextBreak && <div className="mt-1 text-xs text-emerald-700">Buy {fmt.qty(l.nextBreak.baseQuantity)}+ base units to pay {fmt.price(l.nextBreak.unitPrice)} per {l.unit.code}.</div>}
      </div>
    </li>
  );
}
