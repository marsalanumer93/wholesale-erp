'use client';
import { useState } from 'react';
import { mutate as globalMutate } from 'swr';
import { ImageOff, Minus, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { cx } from '@/components/ui';

export const CART_KEY = '/store/cart';

/** Cart for shoppers who may order; null for guests, staff and unapproved accounts. */
export function useCart() {
  const { can } = useAuth();
  const enabled = can('store.shop');
  const swr = useApi<any>(enabled ? CART_KEY : null);
  return { ...swr, enabled };
}
export const setCart = (cart: any) => globalMutate(CART_KEY, cart, { revalidate: false });

export async function addToCart(variantId: string, unitId: string | undefined, quantity: string | number) {
  const cart = await api.post(`${CART_KEY}/items`, { variantId, unitId, quantity: String(quantity) });
  await setCart(cart);
  return cart;
}

export function useStoreSettings() {
  return useApi<{ companyName?: string; hidePricesFromGuests?: boolean; requireCustomerApproval?: boolean; phone?: string; email?: string; onlinePayments?: boolean }>('/store/settings');
}

export function ProductImage({ fileId, alt, className }: { fileId?: string | null; alt: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!fileId || broken)
    return <div className={cx('flex items-center justify-center bg-gray-100 text-gray-300', className)} aria-label={alt}><ImageOff className="h-8 w-8" /></div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/v1/files/public/${fileId}`} alt={alt} onError={() => setBroken(true)} className={cx('object-contain bg-white', className)} />;
}

export function QtyStepper({ value, onChange, min = 1, step = 1, className }: { value: string; onChange: (v: string) => void; min?: number; step?: number; className?: string }) {
  const n = Number(value) || 0;
  return (
    <div className={cx('inline-flex h-9 items-center rounded-md border border-gray-300 bg-white', className)}>
      <button type="button" aria-label="Decrease" className="px-2 text-ink-muted hover:text-ink disabled:opacity-40" disabled={n - step < min} onClick={() => onChange(String(Math.max(min, n - step)))}><Minus className="h-3.5 w-3.5" /></button>
      <input aria-label="Quantity" inputMode="decimal" className="w-12 border-0 p-0 text-center text-sm focus:ring-0" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} />
      <button type="button" aria-label="Increase" className="px-2 text-ink-muted hover:text-ink" onClick={() => onChange(String(n + step))}><Plus className="h-3.5 w-3.5" /></button>
    </div>
  );
}
