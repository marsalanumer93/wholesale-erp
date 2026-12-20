'use client';
import Link from 'next/link';
import { useStoreSettings } from '@/components/store';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const { data: settings } = useStoreSettings();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-[#f7f7f8] px-4 py-10">
      <Link href="/" className="mb-6 text-lg font-semibold text-ink">{settings?.companyName ?? 'Wholesale'}</Link>
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-card">{children}</div>
    </div>
  );
}
