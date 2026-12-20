'use client';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmt, toNum } from '@/lib/format';
import { useStoreSettings } from '@/components/store';
import { StripePay, stripeConfigured } from '@/components/stripe-pay';
import { Badge, Button, Card, Checkbox, ErrorBox, Modal, Table, useAction } from '@/components/ui';

export default function MyInvoicesPage() {
  const { data, error, isLoading } = useApi<any[]>('/store/invoices');
  const { data: settings } = useStoreSettings();
  const [sel, setSel] = useState<string[]>([]);
  const [pay, setPay] = useState<any>(null);
  const { busy, run } = useAction();
  const online = !!settings?.onlinePayments && stripeConfigured;
  const open = (data ?? []).filter((i) => toNum(i.balanceDue) > 0 && ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'].includes(i.status));
  const selTotal = open.filter((i) => sel.includes(i.id)).reduce((s, i) => s + toNum(i.balanceDue), 0);
  const totalDue = open.reduce((s, i) => s + toNum(i.balanceDue), 0);
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-gray-200 bg-white p-4"><div className="text-sm text-ink-muted">Total due</div><div className="mt-1 text-xl font-semibold">{fmt.money(totalDue)}</div></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><div className="text-sm text-ink-muted">Overdue</div><div className="mt-1 text-xl font-semibold">{fmt.money(open.filter((i) => new Date(i.dueDate) < new Date()).reduce((s, i) => s + toNum(i.balanceDue), 0))}</div></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><div className="text-sm text-ink-muted">Open invoices</div><div className="mt-1 text-xl font-semibold">{open.length}</div></div>
      </div>
      <Card pad={false} title="Invoices" actions={online && <Button size="sm" disabled={!sel.length} loading={busy === 'pay'} onClick={() => run('pay', async () => setPay(await api.post('/payments/intents', { invoiceIds: sel, method: 'CARD' })))}>Pay {sel.length ? fmt.money(selTotal) : 'selected'} by card</Button>}>
        <Table loading={isLoading} rows={data} empty="No invoices yet." cols={[
          ...(online ? [{ key: 'sel', header: '', render: (i: any) => open.includes(i) ? <Checkbox label="" checked={sel.includes(i.id)} onChange={(v) => setSel(v ? [...sel, i.id] : sel.filter((x) => x !== i.id))} /> : null }] : []),
          { key: 'number', header: 'Invoice', render: (i) => <span className="font-mono">{i.number}</span> }, { key: 'order', header: 'Order', render: (i) => i.salesOrder?.number ?? '' },
          { key: 'invoiceDate', header: 'Date', render: (i) => fmt.date(i.invoiceDate) },
          { key: 'dueDate', header: 'Due', render: (i) => <span className={toNum(i.balanceDue) > 0 && new Date(i.dueDate) < new Date() ? 'font-medium text-red-700' : ''}>{fmt.date(i.dueDate)}</span> },
          { key: 'total', header: 'Total', align: 'right', render: (i) => fmt.money(i.total) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (i) => fmt.money(i.balanceDue) },
          { key: 'status', header: 'Status', render: (i) => <Badge status={i.status} /> },
          { key: 'pdf', header: '', render: (i) => <Button size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} loading={busy === i.id} onClick={() => run(i.id, () => api.download(`/store/invoices/${i.id}/pdf`, `${i.number}.pdf`))}>PDF</Button> },
        ]} />
      </Card>
      <Modal open={!!pay} title={`Pay ${fmt.money(pay?.amount)}`} onClose={() => setPay(null)}>
        {pay && <StripePay clientSecret={pay.clientSecret} returnPath="/account/invoices?paid=1" />}
      </Modal>
    </div>
  );
}
