'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import {
  BarChart3, Bell, Boxes, ClipboardList, FileText, LayoutDashboard, LogOut, Menu, Package, Receipt, RotateCcw, Settings, ShieldCheck,
  ShoppingCart, Tags, Truck, Users, Wallet, Warehouse, X, BookOpen, Store,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { cx, Spinner } from '@/components/ui';
import { fmt } from '@/lib/format';

type Item = { href: string; label: string; icon: any; perm?: string };
const NAV: { section: string; items: Item[] }[] = [
  { section: '', items: [{ href: '/admin', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' }] },
  { section: 'Sales', items: [
    { href: '/admin/orders', label: 'Sales orders', icon: ShoppingCart, perm: 'order.view' },
    { href: '/admin/shipments', label: 'Shipments', icon: Truck, perm: 'shipment.view' },
    { href: '/admin/invoices', label: 'Invoices', icon: FileText, perm: 'invoice.view' },
    { href: '/admin/payments', label: 'Payments', icon: Wallet, perm: 'payment.view' },
    { href: '/admin/returns', label: 'Returns', icon: RotateCcw, perm: 'return.view' },
    { href: '/admin/customers', label: 'Customers', icon: Users, perm: 'customer.view' },
    { href: '/admin/pricing', label: 'Pricing & discounts', icon: Tags, perm: 'pricing.view' },
  ] },
  { section: 'Catalog & stock', items: [
    { href: '/admin/products', label: 'Products', icon: Package, perm: 'product.view' },
    { href: '/admin/inventory', label: 'Inventory', icon: Boxes, perm: 'inventory.view' },
    { href: '/admin/inventory/adjustments', label: 'Adjustments', icon: ClipboardList, perm: 'inventory.view' },
    { href: '/admin/inventory/counts', label: 'Stock counts', icon: ClipboardList, perm: 'inventory.view' },
    { href: '/admin/warehouses', label: 'Warehouses', icon: Warehouse, perm: 'inventory.view' },
  ] },
  { section: 'Purchasing', items: [
    { href: '/admin/purchase-orders', label: 'Purchase orders', icon: Receipt, perm: 'po.view' },
    { href: '/admin/suppliers', label: 'Suppliers', icon: Truck, perm: 'supplier.view' },
    { href: '/admin/bills', label: 'Bills & payments', icon: Wallet, perm: 'supplier_invoice.manage' },
  ] },
  { section: 'Finance', items: [
    { href: '/admin/accounting', label: 'Accounting', icon: BookOpen, perm: 'accounting.view' },
    { href: '/admin/reports', label: 'Reports', icon: BarChart3, perm: 'dashboard.view' },
  ] },
  { section: 'Administration', items: [
    { href: '/admin/users', label: 'Users & roles', icon: ShieldCheck, perm: 'user.manage' },
    { href: '/admin/audit', label: 'Audit log', icon: ClipboardList, perm: 'audit.view' },
    { href: '/admin/settings', label: 'Settings', icon: Settings, perm: 'settings.manage' },
  ] },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { user, loading, logout, can } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace(`/login?next=${encodeURIComponent(path)}`);
    else if (user.type !== 'EMPLOYEE') router.replace('/account');
  }, [loading, user, router, path]);
  useEffect(() => setOpen(false), [path]);

  if (loading || !user || user.type !== 'EMPLOYEE') return <Spinner className="min-h-screen" />;

  const isActive = (href: string) => (href === '/admin' ? path === '/admin' : path === href || (path.startsWith(href + '/') && !NAV.some((s) => s.items.some((i) => i.href !== href && i.href.startsWith(href + '/') && path.startsWith(i.href)))));
  const nav = (
    <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
      {NAV.map((s) => {
        const items = s.items.filter((i) => !i.perm || can(i.perm));
        if (!items.length) return null;
        return (
          <div key={s.section}>
            {s.section && <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">{s.section}</div>}
            {items.map((i) => (
              <Link key={i.href} href={i.href} className={cx('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm', isActive(i.href) ? 'bg-white/10 font-medium text-white' : 'text-gray-300 hover:bg-white/5 hover:text-white')}>
                <i.icon className="h-4 w-4 shrink-0" />{i.label}
              </Link>
            ))}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen lg:pl-60">
      <aside className={cx('fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-[#141a24] transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-14 items-center justify-between px-5">
          <Link href="/admin" className="text-sm font-semibold text-white">Wholesale<span className="text-brand-200"> ERP</span></Link>
          <button className="text-gray-400 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>
        {nav}
        <div className="border-t border-white/10 p-3">
          <Link href="/" className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-gray-300 hover:bg-white/5 hover:text-white"><Store className="h-4 w-4" />View storefront</Link>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} />}
      <header className="no-print sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur">
        <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
        <div className="flex-1" />
        <Notifications />
        <div className="flex items-center gap-3 border-l border-gray-200 pl-3">
          <div className="text-right leading-tight">
            <div className="text-sm font-medium text-ink">{user.email}</div>
            <div className="text-xs text-ink-muted">{user.roles.map(fmt.label).join(', ')}</div>
          </div>
          <button onClick={async () => { await logout(); router.replace('/login'); }} className="rounded-md p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink" aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4" /></button>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] p-4 sm:p-6">{children}</main>
    </div>
  );
}

function Notifications() {
  const { data, mutate } = useApi<any[]>('/admin/notifications', { refreshInterval: 60_000 });
  const [open, setOpen] = useState(false);
  const unread = (data ?? []).filter((n) => !n.readAt).length;
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-md p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink" aria-label={`Notifications (${unread} unread)`}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-lg border border-gray-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2 text-sm font-semibold">
            Notifications
            {unread > 0 && <button className="text-xs font-normal text-brand-700" onClick={async () => { await api.post('/admin/notifications/read', {}); mutate(); }}>Mark all read</button>}
          </div>
          <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto">
            {(data ?? []).length === 0 && <li className="p-4 text-center text-sm text-ink-muted">You&apos;re all caught up.</li>}
            {(data ?? []).map((n) => (
              <li key={n.id} className={cx('px-3 py-2 text-sm', !n.readAt && 'bg-brand-50/50')}>
                <div className="font-medium text-ink">{n.title}</div>
                {n.body && <div className="text-xs text-ink-muted">{n.body}</div>}
                <div className="mt-0.5 text-[11px] text-ink-faint">{fmt.dateTime(n.createdAt)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
