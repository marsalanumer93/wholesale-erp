'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShoppingCart, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmt } from '@/lib/format';
import { setCart } from '@/components/store';
import { Button, Card, ErrorBox, Spinner, useAction } from '@/components/ui';

export default function ListsPage() {
  const { data, error, isLoading, mutate } = useApi<any[]>('/store/lists');
  const { busy, run } = useAction();
  const router = useRouter();
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <div><h1 className="text-xl font-semibold">Order lists</h1><p className="text-sm text-ink-muted">Save the products you order regularly, then add a whole list to your cart in one click. Add items from any product page.</p></div>
      <ErrorBox error={error} />
      {(data ?? []).length === 0 && <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-ink-muted">No lists yet. Open a product and choose <strong>Save to list</strong>.</div>}
      {(data ?? []).map((l) => (
        <Card key={l.id} pad={false} title={<span>{l.name} <span className="text-sm font-normal text-ink-muted">· {l.items.length} items</span></span>} actions={
          <div className="flex gap-2">
            <Button size="sm" icon={<ShoppingCart className="h-3.5 w-3.5" />} disabled={!l.items.length} loading={busy === l.id} onClick={() => run(l.id, async () => { await setCart(await api.post(`/store/lists/${l.id}/add-to-cart`, {})); router.push('/cart'); }, 'List added to cart')}>Add all to cart</Button>
            <Button size="sm" variant="ghost" aria-label="Delete list" onClick={() => confirm(`Delete “${l.name}”?`) && run(`d${l.id}`, async () => { await api.del(`/store/lists/${l.id}`); await mutate(); })}><Trash2 className="h-4 w-4" /></Button>
          </div>
        }>
          <ul className="divide-y divide-gray-100 text-sm">{l.items.map((i: any) => (
            <li key={i.id} className="flex justify-between px-4 py-2"><Link href={`/products/${i.variant.product.slug}`} className="hover:text-brand-700">{i.variant.product.name} <span className="font-mono text-xs text-ink-muted">{i.variant.sku}</span></Link><span>{fmt.qty(i.quantity)} {i.unit.code}</span></li>
          ))}</ul>
        </Card>
      ))}
    </div>
  );
}
