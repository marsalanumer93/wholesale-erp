'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { LayoutDashboard, LogOut, Search, ShoppingCart, User } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useCart, useStoreSettings } from '@/components/store';
import { cx } from '@/components/ui';

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      <Suspense fallback={<div className="h-16 border-b border-gray-200 bg-white" />}><Header /></Suspense>
      <Banner />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
      <Footer />
    </div>
  );
}

function Header() {
  const { user, logout } = useAuth();
  const { data: settings } = useStoreSettings();
  const { data: cart, enabled } = useCart();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get('search') ?? '');
  useEffect(() => { setQ(sp.get('search') ?? ''); }, [sp]);
  const submit = (e: React.FormEvent) => { e.preventDefault(); router.push(`/catalog${q.trim() ? `?search=${encodeURIComponent(q.trim())}` : ''}`); };
  const nav = [{ href: '/catalog', label: 'Catalog' }, ...(user?.type === 'CUSTOMER' ? [{ href: '/account/orders', label: 'Orders' }, { href: '/account/lists', label: 'Order lists' }] : [])];
  return (
    <header className="sticky top-0 z-30 border-b border-gray-200 bg-white">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="shrink-0 text-lg font-semibold text-ink">{settings?.companyName ?? 'Wholesale'}<span className="ml-1 text-xs font-normal text-ink-muted">B2B</span></Link>
        <nav className="hidden gap-1 md:flex">{nav.map((n) => <Link key={n.href} href={n.href} className={cx('rounded-md px-3 py-1.5 text-sm', path.startsWith(n.href) ? 'bg-gray-100 font-medium text-ink' : 'text-ink-muted hover:text-ink')}>{n.label}</Link>)}</nav>
        <form onSubmit={submit} className="relative mx-auto w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products, SKU or barcode" aria-label="Search products" className="h-10 w-full rounded-md border border-gray-300 pl-9 pr-3 text-sm focus:border-brand-500 focus:ring-brand-500" />
        </form>
        <div className="flex shrink-0 items-center gap-1">
          {user?.type === 'EMPLOYEE' && <Link href="/admin" className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-ink-muted hover:text-ink"><LayoutDashboard className="h-4 w-4" /> Back office</Link>}
          {user?.type === 'CUSTOMER' && <Link href="/account" aria-label="My account" className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-ink-muted hover:text-ink"><User className="h-4 w-4" /><span className="hidden lg:inline">Account</span></Link>}
          {enabled && (
            <Link href="/cart" aria-label={`Cart, ${cart?.itemCount ?? 0} items`} className="relative flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-ink-muted hover:text-ink">
              <ShoppingCart className="h-5 w-5" />
              {cart?.itemCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1 text-[11px] font-semibold text-white">{cart.itemCount}</span>}
            </Link>
          )}
          {user ? (
            <button onClick={() => logout().then(() => router.push('/'))} aria-label="Sign out" className="rounded-md p-2 text-ink-muted hover:text-ink"><LogOut className="h-4 w-4" /></button>
          ) : (
            <>
              <Link href={`/login?next=${encodeURIComponent(path)}`} className="rounded-md px-3 py-1.5 text-sm font-medium text-ink hover:bg-gray-100">Sign in</Link>
              <Link href="/register" className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">Open an account</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function Banner() {
  const { user, can, loading } = useAuth();
  const { data: s } = useStoreSettings();
  if (loading) return null;
  if (user?.type === 'CUSTOMER' && !can('store.shop'))
    return <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">Your account is awaiting approval. You can browse the catalog; prices and ordering unlock once we approve your account.</div>;
  if (user?.type === 'EMPLOYEE')
    return <div className="border-b border-gray-200 bg-gray-100 px-4 py-1.5 text-center text-xs text-ink-muted">Staff preview — standard prices shown. Customers see their own contract pricing.</div>;
  if (!user && s?.hidePricesFromGuests)
    return <div className="border-b border-brand-100 bg-brand-50 px-4 py-2 text-center text-sm text-brand-900">Wholesale prices are shown to approved trade customers. <Link href="/login" className="font-medium underline">Sign in</Link> or <Link href="/register" className="font-medium underline">apply for an account</Link>.</div>;
  return null;
}

function Footer() {
  const { data: s } = useStoreSettings();
  return (
    <footer className="border-t border-gray-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-2 px-4 py-6 text-sm text-ink-muted sm:px-6">
        <span>© {new Date().getFullYear()} {s?.companyName ?? 'Wholesale'} · Trade customers only</span>
        <span>{[s?.phone, s?.email].filter(Boolean).join(' · ')}</span>
      </div>
    </footer>
  );
}
