'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, Input, PageHeader, Spinner, Table, useAction } from '@/components/ui';

export default function CountDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: c, error, mutate } = useApi<any>(`/inventory/counts/${id}`);
  const [q, setQ] = useState<Record<string, string>>({});
  const { busy, run } = useAction();
  useEffect(() => { if (c) setQ(Object.fromEntries(c.items.map((i: any) => [i.id, i.countedQty === null ? '' : String(toNum(i.countedQty))]))); }, [c]);
  if (error) return <ErrorBox error={error} />;
  if (!c) return <Spinner />;
  const editable = ['IN_PROGRESS', 'SUBMITTED'].includes(c.status);
  const showExpected = c.items.some((i: any) => i.expectedQty !== undefined);
  const counted = c.items.filter((i: any) => i.countedQty !== null).length;
  return (
    <>
      <PageHeader back="/admin/inventory/counts" title={<span className="flex items-center gap-3">Count {c.number} <Badge status={c.status} /></span>} subtitle={`${fmt.label(c.scope)} count · ${counted} of ${c.items.length} lines counted${c.blindCount ? ' · blind' : ''}`}
        actions={editable && <>
          {can('inventory.count') && <Button variant="secondary" loading={busy === 'save'} onClick={() => run('save', async () => { await api.post(`/inventory/counts/${id}/lines`, { lines: Object.entries(q).filter(([, v]) => v !== '').map(([itemId, countedQty]) => ({ itemId, countedQty })) }); await mutate(); }, 'Counts saved')}>Save counts</Button>}
          {can('inventory.reconcile') && <Button loading={busy === 'rec'} onClick={() => run('rec', async () => { await api.post(`/inventory/counts/${id}/reconcile`); await mutate(); }, 'Count reconciled — variances posted')}>Reconcile &amp; post variances</Button>}
        </>} />
      <Card pad={false}>
        <Table dense rows={c.items} cols={[
          { key: 'sku', header: 'SKU', render: (i: any) => <span className="font-mono">{i.variant.sku}</span> }, { key: 'name', header: 'Product', render: (i: any) => i.variant.product.name },
          { key: 'barcode', header: 'Barcode', render: (i: any) => i.variant.barcode ?? '' },
          ...(showExpected ? [{ key: 'expectedQty', header: 'Expected', align: 'right' as const, render: (i: any) => fmt.qty(i.expectedQty) }] : []),
          { key: 'countedQty', header: 'Counted', render: (i: any) => editable ? <Input aria-label={`Counted ${i.variant.sku}`} className="ml-auto w-24 text-right" inputMode="decimal" value={q[i.id] ?? ''} onChange={(e) => setQ({ ...q, [i.id]: e.target.value })} /> : <div className="text-right">{fmt.qty(i.countedQty)}</div> },
          ...(showExpected ? [{ key: 'variance', header: 'Variance', align: 'right' as const, render: (i: any) => i.variance === null || i.variance === undefined ? '' : <span className={toNum(i.variance) < 0 ? 'text-red-700' : toNum(i.variance) > 0 ? 'text-emerald-700' : ''}>{toNum(i.variance) > 0 ? '+' : ''}{fmt.qty(i.variance)}</span> }] : []),
        ]} />
      </Card>
      {editable && <p className="mt-3 text-xs text-ink-muted">Every line must have a count before you reconcile (enter the expected figure or 0 where appropriate). Reconciling posts one adjustment covering every variance.</p>}
    </>
  );
}
