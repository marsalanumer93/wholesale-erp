'use client';
import { useState } from 'react';
import { useApi } from '@/lib/hooks';
import { daysAgoISO, fmt, todayISO, toNum } from '@/lib/format';
import { Button, Card, Field, Input, Spinner, Table } from './ui';

/** Customer statement with aging buckets; used by staff and the customer portal. */
export function Statement({ path }: { path: string }) {
  const [from, setFrom] = useState(daysAgoISO(90));
  const [to, setTo] = useState(todayISO());
  const { data: s, isLoading } = useApi<any>(`${path}?from=${from}&to=${to}T23:59:59`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button variant="secondary" className="no-print" onClick={() => window.print()}>Print</Button>
      </div>
      {isLoading || !s ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            {[['Current', s.aging.current], ['1–30 days', s.aging.d1_30], ['31–60', s.aging.d31_60], ['61–90', s.aging.d61_90], ['90+', s.aging.d90_plus], ['Closing balance', s.closing]].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-gray-200 bg-white p-3"><div className="text-xs text-ink-muted">{k}</div><div className="font-semibold tabular-nums">{fmt.money(v)}</div></div>
            ))}
          </div>
          <Card pad={false} title={`Activity · opening balance ${fmt.money(s.opening)}`}>
            <Table dense rows={s.lines} empty="No activity in this period." cols={[
              { key: 'date', header: 'Date', render: (l: any) => fmt.date(l.date) }, { key: 'description', header: 'Description' },
              { key: 'debit', header: 'Charges', align: 'right', render: (l: any) => toNum(l.debit) ? fmt.money(l.debit) : '' },
              { key: 'credit', header: 'Payments & credits', align: 'right', render: (l: any) => toNum(l.credit) ? fmt.money(l.credit) : '' },
              { key: 'balance', header: 'Balance', align: 'right', render: (l: any) => fmt.money(l.balance) },
            ]} />
          </Card>
        </>
      )}
    </div>
  );
}

