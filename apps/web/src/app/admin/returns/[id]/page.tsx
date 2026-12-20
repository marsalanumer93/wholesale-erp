'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, PageHeader, Spinner, Table, Textarea, useAction } from '@/components/ui';

export default function ReturnDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: r, error, mutate } = useApi<any>(`/returns/${id}`);
  const { busy, run } = useAction();
  const [modal, setModal] = useState<'authorize' | 'inspect' | null>(null);
  const [auth, setAuth] = useState({ restockingFeePct: '0', internalNotes: '' });
  const [insp, setInsp] = useState<Record<string, { restockQty: string; damagedQty: string; scrapQty: string; conditionNotes: string }>>({});
  if (error) return <ErrorBox error={error} />;
  if (!r) return <Spinner />;

  const openInspect = () => {
    setInsp(Object.fromEntries(r.items.map((i: any) => [i.id, { restockQty: String(toNum(i.requestedBaseQty)), damagedQty: '0', scrapQty: '0', conditionNotes: '' }])));
    setModal('inspect');
  };
  const done = async () => { await mutate(); setModal(null); };

  return (
    <>
      <PageHeader back="/admin/returns" title={<span className="flex items-center gap-3">Return {r.number} <Badge status={r.status} /></span>}
        subtitle={<>{r.customer.companyName} · Order <Link className="text-brand-700 hover:underline" href={`/admin/orders/${r.salesOrderId}`}>{r.salesOrder.number}</Link> · Resolution: {fmt.label(r.resolution)}</>}
        actions={<>
          {r.status === 'REQUESTED' && can('return.approve') && <>
            <Button variant="secondary" loading={busy === 'reject'} onClick={() => run('reject', async () => { await api.post(`/returns/${id}/authorize`, { approve: false }); await done(); }, 'Return rejected')}>Reject</Button>
            <Button onClick={() => setModal('authorize')}>Authorize</Button>
          </>}
          {r.status === 'AUTHORIZED' && can('return.manage') && <Button onClick={openInspect}>Receive &amp; inspect</Button>}
          {r.status === 'INSPECTED' && can('return.approve') && <Button loading={busy === 'complete'} onClick={() => run('complete', async () => { await api.post(`/returns/${id}/complete`, {}); await done(); }, 'Return completed — credit note issued')}>Complete &amp; issue credit</Button>}
        </>} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Items" pad={false}>
          <Table rows={r.items} cols={[
            { key: 'sku', header: 'SKU', render: (i: any) => <span className="font-mono">{i.salesOrderItem.sku}</span> }, { key: 'd', header: 'Product', render: (i: any) => i.salesOrderItem.description },
            { key: 'requestedBaseQty', header: 'Requested', align: 'right', render: (i: any) => fmt.qty(i.requestedBaseQty) },
            { key: 'receivedBaseQty', header: 'Received', align: 'right', render: (i: any) => fmt.qty(i.receivedBaseQty) },
            { key: 'restock', header: 'Restock / damaged / scrap', align: 'right', render: (i: any) => `${fmt.qty(i.restockBaseQty)} / ${fmt.qty(i.damagedBaseQty)} / ${fmt.qty(i.scrapBaseQty)}` },
            { key: 'unitPrice', header: 'Credit / unit', align: 'right', render: (i: any) => fmt.price(i.unitPrice) },
            { key: 'conditionNotes', header: 'Condition' },
          ]} />
        </Card>
        <Card title="Details">
          <KV cols={1} items={[
            ['Reason', r.reason], ['Customer notes', r.customerNotes ?? '—'], ['Internal notes', r.internalNotes ?? '—'], ['Restocking fee', fmt.pct(toNum(r.restockingFeePct))],
            ['Requested', fmt.dateTime(r.createdAt)], ['Authorized', fmt.dateTime(r.authorizedAt)], ['Inspected', fmt.dateTime(r.inspectedAt)], ['Completed', fmt.dateTime(r.completedAt)],
            ['Credit note', r.creditNote ? `${r.creditNote.number} · ${fmt.money(r.creditNote.total)} (${fmt.label(r.creditNote.status)})` : '—'],
            ...(r.exchangeOrderId ? [['Exchange order', <Link key="x" className="text-brand-700 hover:underline" href={`/admin/orders/${r.exchangeOrderId}`}>View order</Link>] as [string, React.ReactNode]] : []),
          ]} />
        </Card>
      </div>
      <Modal open={modal === 'authorize'} title="Authorize return" onClose={() => setModal(null)} footer={<Button loading={busy === 'auth'} onClick={() => run('auth', async () => { await api.post(`/returns/${id}/authorize`, { approve: true, restockingFeePct: auth.restockingFeePct || '0', internalNotes: auth.internalNotes || undefined }); await done(); }, 'Return authorized')}>Authorize</Button>}>
        <div className="space-y-3">
          <Field label="Restocking fee (%)"><Input inputMode="decimal" value={auth.restockingFeePct} onChange={(e) => setAuth({ ...auth, restockingFeePct: e.target.value })} /></Field>
          <Field label="Internal notes"><Textarea value={auth.internalNotes} onChange={(e) => setAuth({ ...auth, internalNotes: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal wide open={modal === 'inspect'} title="Receive & inspect returned goods" onClose={() => setModal(null)} footer={<Button loading={busy === 'inspect'} onClick={() => run('inspect', async () => {
        await api.post(`/returns/${id}/inspect`, { items: Object.entries(insp).map(([itemId, v]) => ({ itemId, restockQty: v.restockQty || '0', damagedQty: v.damagedQty || '0', scrapQty: v.scrapQty || '0', conditionNotes: v.conditionNotes || undefined })) });
        await done();
      }, 'Inspection recorded — stock updated')}>Save inspection</Button>}>
        <p className="mb-3 text-sm text-ink-muted">Restocked units go back to sellable stock at their original cost; damaged units go to the damaged bucket; scrapped units are written off.</p>
        <Table dense rows={r.items} cols={[
          { key: 'sku', header: 'SKU', render: (i: any) => i.salesOrderItem.sku }, { key: 'req', header: 'Requested', align: 'right', render: (i: any) => fmt.qty(i.requestedBaseQty) },
          ...(['restockQty', 'damagedQty', 'scrapQty'] as const).map((k) => ({ key: k, header: fmt.label(k.replace('Qty', '')), render: (i: any) => <Input aria-label={`${k} ${i.salesOrderItem.sku}`} className="w-20" inputMode="decimal" value={insp[i.id]?.[k] ?? ''} onChange={(e) => setInsp({ ...insp, [i.id]: { ...insp[i.id], [k]: e.target.value } })} /> })),
          { key: 'n', header: 'Condition notes', render: (i: any) => <Input aria-label="Condition notes" className="w-48" value={insp[i.id]?.conditionNotes ?? ''} onChange={(e) => setInsp({ ...insp, [i.id]: { ...insp[i.id], conditionNotes: e.target.value } })} /> },
        ]} />
      </Modal>
    </>
  );
}
