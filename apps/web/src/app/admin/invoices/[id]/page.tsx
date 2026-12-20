'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { Badge, Button, Card, ErrorBox, KV, PageHeader, PromptModal, Spinner, Table, useAction } from '@/components/ui';
import { RecordPaymentModal } from '../../payments/record-payment';

export default function InvoiceDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: inv, error, mutate } = useApi<any>(`/invoices/${id}`);
  const { run } = useAction();
  const [modal, setModal] = useState<'void' | 'pay' | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (!inv) return <Spinner />;
  const overdue = toNum(inv.balanceDue) > 0 && new Date(inv.dueDate) < new Date() && inv.status !== 'VOID';

  return (
    <>
      <PageHeader back="/admin/invoices" title={<span className="flex items-center gap-3">Invoice {inv.number} <Badge status={overdue ? 'OVERDUE' : inv.status} /></span>}
        subtitle={<><Link className="text-brand-700 hover:underline" href={`/admin/customers/${inv.customerId}`}>{inv.customer.companyName}</Link> · Order <Link className="text-brand-700 hover:underline" href={`/admin/orders/${inv.salesOrderId}`}>{inv.salesOrder?.number}</Link></>}
        actions={<>
          <Button variant="secondary" icon={<FileDown className="h-4 w-4" />} onClick={() => api.openPdf(`/invoices/${id}/pdf`)}>PDF</Button>
          {toNum(inv.balanceDue) > 0 && inv.status !== 'VOID' && can('payment.record') && <Button onClick={() => setModal('pay')}>Record payment</Button>}
          {inv.status === 'OPEN' && toNum(inv.amountPaid) === 0 && toNum(inv.amountCredited) === 0 && can('invoice.manage') && <Button variant="ghost" className="text-red-700" onClick={() => setModal('void')}>Void</Button>}
        </>} />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Lines" pad={false}>
            <Table rows={inv.items} cols={[
              { key: 'sku', header: 'SKU', render: (i: any) => <span className="font-mono">{i.sku}</span> }, { key: 'description', header: 'Description' },
              { key: 'quantity', header: 'Qty', align: 'right', render: (i: any) => fmt.qty(i.quantity) },
              { key: 'unitPrice', header: 'Unit price', align: 'right', render: (i: any) => fmt.price(i.unitPrice) },
              { key: 'taxAmount', header: 'Tax', align: 'right', render: (i: any) => fmt.money(i.taxAmount) },
              { key: 'lineTotal', header: 'Amount', align: 'right', render: (i: any) => fmt.money(i.lineTotal) },
            ]} />
            <div className="ml-auto max-w-xs space-y-1 border-t border-gray-100 p-4 text-sm">
              {[['Subtotal', inv.subtotal], ['Discount', -toNum(inv.discountAmount)], ['Shipping', inv.shippingAmount], ['Tax', inv.taxAmount]].map(([k, v]) => <div key={k as string} className="flex justify-between"><span className="text-ink-muted">{k}</span><span className="tabular-nums">{fmt.money(v)}</span></div>)}
              <div className="flex justify-between border-t border-gray-100 pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{fmt.money(inv.total)}</span></div>
              <div className="flex justify-between text-ink-muted"><span>Paid</span><span className="tabular-nums">{fmt.money(inv.amountPaid)}</span></div>
              <div className="flex justify-between text-ink-muted"><span>Credits applied</span><span className="tabular-nums">{fmt.money(inv.amountCredited)}</span></div>
              <div className="flex justify-between font-semibold"><span>Balance due</span><span className="tabular-nums">{fmt.money(inv.balanceDue)}</span></div>
            </div>
          </Card>
          <Card title="Payments & credits applied" pad={false}>
            <Table rows={[...inv.allocations.map((a: any) => ({ id: a.id, doc: a.payment.number, kind: fmt.label(a.payment.method), date: a.allocatedAt, amount: a.amount })), ...inv.creditApplications.map((c: any) => ({ id: c.id, doc: c.creditNote.number, kind: 'Credit note', date: c.appliedAt ?? c.createdAt, amount: c.amount }))]}
              empty="No payments applied yet." cols={[{ key: 'doc', header: 'Document' }, { key: 'kind', header: 'Type' }, { key: 'date', header: 'Applied', render: (r: any) => fmt.date(r.date) }, { key: 'amount', header: 'Amount', align: 'right', render: (r: any) => fmt.money(r.amount) }]} />
          </Card>
        </div>
        <Card title="Details">
          <KV cols={1} items={[['Invoice date', fmt.date(inv.invoiceDate)], ['Due date', fmt.date(inv.dueDate)], ['Terms', fmt.label(inv.paymentTerms)], ['Bill to', fmt.address(inv.billingAddress)], ['Customer PO', inv.salesOrder?.customerPo ?? '—'], ...(inv.voidReason ? [['Void reason', inv.voidReason] as [string, string]] : [])]} />
        </Card>
      </div>
      <PromptModal open={modal === 'void'} title="Void invoice" label="Reason" danger confirmLabel="Void invoice" onClose={() => setModal(null)}
        onSubmit={(reason) => run('void', async () => { await api.post(`/invoices/${id}/void`, { reason }); await mutate(); setModal(null); }, 'Invoice voided')} />
      {modal === 'pay' && <RecordPaymentModal customerId={inv.customerId} invoiceId={inv.id} defaultAmount={inv.balanceDue} onClose={() => setModal(null)} onDone={() => { setModal(null); mutate(); }} />}
    </>
  );
}
