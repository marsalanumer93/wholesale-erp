'use client';
import Link from 'next/link';
import { ArrowRight, BadgeDollarSign, FileText, Truck } from 'lucide-react';
import { useApi, rowsOf } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { useStoreSettings } from '@/components/store';
import { ProductCard } from '@/components/product-card';
import { Spinner } from '@/components/ui';

export default function StoreHome() {
  const { user } = useAuth();
  const { data: s } = useStoreSettings();
  const { data: cats } = useApi<any[]>('/store/categories');
  const { data: newest, isLoading } = useApi<any>('/store/products?order=newest&pageSize=8');
  const top = (cats ?? []).filter((c) => !c.parentId);
  return (
    <div className="space-y-10">
      <section className="rounded-xl bg-gray-900 px-6 py-10 text-white sm:px-10">
        <h1 className="max-w-2xl text-2xl font-semibold sm:text-3xl">{user?.type === 'CUSTOMER' ? `Welcome back${user.firstName ? `, ${user.firstName}` : ''}` : `Wholesale supply for your business`}</h1>
        <p className="mt-2 max-w-xl text-gray-300">Your contract prices, case and pallet quantities, and invoice terms — all in one place. Order online and track every delivery.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/catalog" className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-2 text-sm font-medium text-gray-900 hover:bg-gray-100">Browse catalog <ArrowRight className="h-4 w-4" /></Link>
          {!user && <Link href="/register" className="rounded-md border border-gray-600 px-4 py-2 text-sm font-medium hover:bg-gray-800">Apply for a trade account</Link>}
          {user?.type === 'CUSTOMER' && <Link href="/account/orders" className="rounded-md border border-gray-600 px-4 py-2 text-sm font-medium hover:bg-gray-800">Reorder from history</Link>}
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-3">
        {[[BadgeDollarSign, 'Your own pricing', 'Contract and volume prices applied automatically at checkout.'], [FileText, 'Invoice terms', 'Approved accounts order on credit and pay by invoice.'], [Truck, 'Local delivery & shipping', 'Our own trucks locally, carriers everywhere else, with tracking.']].map(([Icon, t, d]: any) => (
          <div key={t} className="flex gap-3 rounded-lg border border-gray-200 bg-white p-4"><Icon className="h-5 w-5 shrink-0 text-brand-600" /><div><div className="text-sm font-medium">{t}</div><div className="text-sm text-ink-muted">{d}</div></div></div>
        ))}
      </section>
      {top.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Shop by category</h2>
          <div className="flex flex-wrap gap-2">{top.map((c) => <Link key={c.id} href={`/catalog?category=${c.slug}`} className="rounded-full border border-gray-300 bg-white px-4 py-1.5 text-sm hover:border-brand-500 hover:text-brand-700">{c.name}</Link>)}</div>
        </section>
      )}
      <section>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">New in the catalog</h2><Link href="/catalog?order=newest" className="text-sm text-brand-700 hover:underline">View all</Link></div>
        {isLoading ? <Spinner /> : <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">{rowsOf(newest).map((p: any) => <ProductCard key={p.id} p={p} />)}</div>}
      </section>
      {s?.phone && <p className="text-center text-sm text-ink-muted">Questions about an order? Call us at {s.phone}.</p>}
    </div>
  );
}
