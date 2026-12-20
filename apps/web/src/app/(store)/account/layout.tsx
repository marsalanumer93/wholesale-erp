'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { Spinner, cx } from '@/components/ui';

const NAV = [
  { href: '/account', label: 'Overview' }, { href: '/account/orders', label: 'Orders' }, { href: '/account/invoices', label: 'Invoices' },
  { href: '/account/statement', label: 'Statement' }, { href: '/account/lists', label: 'Order lists' }, { href: '/account/returns', label: 'Returns' },
];

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace(`/login?next=${encodeURIComponent(path)}`);
    else if (user.type === 'EMPLOYEE') router.replace('/admin');
  }, [user, loading, path, router]);
  if (loading || !user || user.type !== 'CUSTOMER') return <Spinner />;
  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <nav className="flex gap-1 overflow-x-auto md:flex-col">
        {NAV.map((n) => {
          const active = n.href === '/account' ? path === '/account' : path.startsWith(n.href);
          return <Link key={n.href} href={n.href} className={cx('whitespace-nowrap rounded-md px-3 py-2 text-sm', active ? 'bg-white font-medium text-ink shadow-card' : 'text-ink-muted hover:text-ink')}>{n.label}</Link>;
        })}
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
