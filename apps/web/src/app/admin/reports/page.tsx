'use client';
import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, daysAgoISO, todayISO } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, PageHeader, Table, cx, useAction } from '@/components/ui';

const META: Record<string, { title: string; group: string; ranged: boolean; desc: string }> = {
  'sales-by-day': { title: 'Sales by day', group: 'Sales', ranged: true, desc: 'Orders, revenue and units per day' },
  'sales-by-product': { title: 'Sales by product', group: 'Sales', ranged: true, desc: 'Units and revenue per SKU' },
  'sales-by-customer': { title: 'Sales by customer', group: 'Sales', ranged: true, desc: 'Revenue and order count per customer' },
  returns: { title: 'Returns', group: 'Sales', ranged: true, desc: 'Returned quantities and reasons' },
  'gross-profit': { title: 'Gross profit', group: 'Finance', ranged: true, desc: 'Revenue, COGS and margin per product' },
  'ar-aging': { title: 'Receivables aging', group: 'Finance', ranged: false, desc: 'Open customer balances by age' },
  'ap-aging': { title: 'Payables aging', group: 'Finance', ranged: false, desc: 'Open supplier balances by age' },
  expenses: { title: 'Expenses', group: 'Finance', ranged: true, desc: 'Expenses by account and category' },
  'tax-summary': { title: 'Sales tax', group: 'Finance', ranged: true, desc: 'Tax collected by rate' },
  inventory: { title: 'Inventory valuation', group: 'Inventory', ranged: false, desc: 'On hand, reserved and value per SKU' },
  'stock-movements': { title: 'Stock movements', group: 'Inventory', ranged: true, desc: 'Ledger movements in the period' },
  'low-stock': { title: 'Low stock', group: 'Inventory', ranged: false, desc: 'SKUs at or below reorder point' },
  purchases: { title: 'Purchases', group: 'Purchasing', ranged: true, desc: 'Purchase orders in the period' },
  'purchases-by-supplier': { title: 'Purchases by supplier', group: 'Purchasing', ranged: true, desc: 'Spend and receipts per supplier' },
};
const PERM: Record<string, string> = { Sales: 'reports.sales', Finance: 'reports.financial', Inventory: 'reports.inventory', Purchasing: 'reports.purchasing' };

export default function ReportsPage() {
  const { can } = useAuth();
  const { data: keys } = useApi<string[]>('/reports');
  const available = (keys ?? []).filter((k) => META[k] && can(PERM[META[k].group]));
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { const r = new URLSearchParams(window.location.search).get('report'); if (r && META[r]) setKey(r); }, []);
  const active = key ?? available[0] ?? null;
  const [from, setFrom] = useState(daysAgoISO(30));
  const [to, setTo] = useState(todayISO());
  const meta = active ? META[active] : null;
  const query = meta?.ranged ? qs({ from, to }) : '';
  const { data, error, isLoading } = useApi<any>(active ? `/reports/${active}${query}` : null);
  const { busy, run } = useAction();
  const groups = ['Sales', 'Finance', 'Inventory', 'Purchasing'].map((g) => ({ g, items: available.filter((k) => META[k].group === g) })).filter((x) => x.items.length);
  return (
    <>
      <PageHeader title="Reports" subtitle="Run a report, then export it to Excel or PDF." />
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <Card pad={false}>
          <nav className="p-2">
            {groups.map(({ g, items }) => (
              <div key={g} className="mb-2">
                <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">{g}</div>
                {items.map((k) => (
                  <button key={k} onClick={() => setKey(k)} className={cx('block w-full rounded-md px-2 py-1.5 text-left text-sm', k === active ? 'bg-brand-50 font-medium text-brand-800' : 'hover:bg-gray-50')}>{META[k].title}</button>
                ))}
              </div>
            ))}
            {groups.length === 0 && <p className="p-2 text-sm text-ink-muted">You do not have access to any reports.</p>}
          </nav>
        </Card>
        {meta && active && (
          <Card title={data?.title ?? meta.title} actions={can('reports.export') && (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={busy === 'x'} onClick={() => run('x', () => api.download(`/reports/${active}/export.xlsx${query}`, `${active}.xlsx`))}>Excel</Button>
              <Button size="sm" variant="secondary" icon={<FileText className="h-4 w-4" />} loading={busy === 'p'} onClick={() => run('p', () => api.download(`/reports/${active}/export.pdf${query}`, `${active}.pdf`))}>PDF</Button>
            </div>
          )}>
            <p className="-mt-2 mb-3 text-sm text-ink-muted">{meta.desc}</p>
            {meta.ranged && (
              <div className="mb-4 flex flex-wrap items-end gap-3">
                <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
                <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
                <div className="flex gap-1 pb-0.5">{[[7, '7d'], [30, '30d'], [90, '90d'], [365, '12m']].map(([n, l]) => <Button key={l} size="sm" variant="ghost" onClick={() => { setFrom(daysAgoISO(n as number)); setTo(todayISO()); }}>{l}</Button>)}</div>
              </div>
            )}
            <ErrorBox error={error} />
            <Table dense loading={isLoading} rows={data?.rows} empty="No rows for this period."
              cols={(data?.columns ?? []).map((c: any) => ({ key: c.key, header: c.label, align: isNumCol(c, data?.rows) ? 'right' as const : undefined, render: (r: any) => cell(c, r[c.key]) }))} />
            {data?.rows?.length > 0 && <p className="mt-2 text-xs text-ink-muted">{data.rows.length} {data.rows.length === 1 ? "row" : "rows"}</p>}
          </Card>
        )}
      </div>
    </>
  );
}

function isNumCol(c: any, rows?: any[]) { if (c.money) return true; const v = rows?.find((r) => r[c.key] != null)?.[c.key]; return typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)); }
function cell(c: any, v: any) {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) return /T/.test(v) ? fmt.dateTime(v) : fmt.date(v);
  if (c.money) return fmt.money(v);
  const numeric = typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v));
  if (!numeric) return /^[A-Z_]+$/.test(String(v)) ? fmt.label(String(v)) : String(v);
  if (/%/.test(c.label)) return fmt.pct(v);
  return fmt.qty(v);
}
