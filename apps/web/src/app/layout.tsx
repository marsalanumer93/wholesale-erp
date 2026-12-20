import type { Metadata } from 'next';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Wholesale Supply', template: '%s · Wholesale Supply' },
  description: 'B2B wholesale ordering, inventory and operations',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans"><Providers>{children}</Providers></body>
    </html>
  );
}
