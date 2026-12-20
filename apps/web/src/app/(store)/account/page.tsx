'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { fmt, toNum } from '@/lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, Select, Spinner, Table } from '@/components/ui';

export default function AccountPage() {
  return <Suspense fallback={<Spinner />}><Account /></Suspense>;
}

function Account() {
  const { data: a, mutate, error } = useApi<any>('/store/account');
  const { data: orders } = useApi<any>('/store/orders?pageSize=5');
  const sp = useSearchParams();
  const [addr, setAddr] = useState<string | null>(null);
  useEffect(() => { const t = sp.get('addAddress'); if (t) setAddr(t); }, [sp]);
  if (error) return <ErrorBox error={error} />;
  if (!a) return <Spinner />;
  const c = a.credit;
  const used = c ? Math.min(100, (toNum(c.exposure) / Math.max(1, toNum(c.creditLimit))) * 100) : 0;
  return (
    <div className="space-y-5">
      <div><h1 className="text-xl font-semibold">{a.companyName}</h1><p className="text-sm text-ink-muted">Account {a.code}{a.group && ` · ${a.group.name}`} · <Badge status={a.status} /></p></div>
      <div className="grid gap-4 md:grid-cols-3">
        <Tile label="Payment terms" value={fmt.label(a.paymentTerms)} />
        {c ? <>
          <Tile label="Available credit" value={fmt.money(c.available)} sub={`of ${fmt.money(c.creditLimit)} limit`} />
          <Tile label="Balance owed" value={fmt.money(c.openInvoices)} sub={toNum(c.overdue) > 0 ? <span className="text-red-700">{fmt.money(c.overdue)} overdue</span> : 'Nothing overdue'} />
        </> : <Tile label="Credit" value="Pay at checkout" sub="Ask us about invoice terms" />}
      </div>
      {c?.onHold && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">Your account is on credit hold. New orders on account will be held until your balance is settled — card payment is still available.</p>}
      {c && (
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <div className="mb-1 flex justify-between text-sm"><span>Credit used</span><span className="text-ink-muted">{fmt.money(c.exposure)} of {fmt.money(c.creditLimit)}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-gray-100" role="meter" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100} aria-label="Credit used"><div className={`h-full rounded-full ${used > 90 ? 'bg-red-600' : used > 70 ? 'bg-amber-500' : 'bg-brand-500'}`} style={{ width: `${used}%` }} /></div>
          <p className="mt-1 text-xs text-ink-muted">Open invoices {fmt.money(c.openInvoices)} + orders not yet invoiced {fmt.money(c.openOrders)}{toNum(c.unappliedCredits) > 0 && <> − unapplied credits {fmt.money(c.unappliedCredits)}</>}.</p>
        </div>
      )}
      <Card pad={false} title="Recent orders" actions={<Link href="/account/orders" className="text-sm text-brand-700 hover:underline">All orders</Link>}>
        <Table rows={rowsOf(orders)} rowHref={(o) => `/account/orders/${o.id}`} empty="No orders yet." cols={[
          { key: 'number', header: 'Order', render: (o) => <span className="font-mono">{o.number}</span> }, { key: 'orderDate', header: 'Date', render: (o) => fmt.date(o.orderDate) },
          { key: 'customerPo', header: 'Your PO', render: (o) => o.customerPo ?? '' }, { key: 'total', header: 'Total', align: 'right', render: (o) => fmt.money(o.total) }, { key: 'status', header: 'Status', render: (o) => <Badge status={o.status} /> },
        ]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {(['SHIPPING', 'BILLING'] as const).map((t) => (
          <Card key={t} title={t === 'SHIPPING' ? 'Delivery addresses' : 'Billing addresses'} actions={<Button size="sm" variant="ghost" icon={<Plus className="h-3 w-3" />} onClick={() => setAddr(t)}>Add</Button>}>
            <ul className="space-y-2 text-sm">
              {a.addresses.filter((x: any) => x.type === t).map((x: any) => <li key={x.id} className="flex justify-between gap-2"><span>{fmt.address(x)}</span>{x.isDefault && <Badge status="DEFAULT" />}</li>)}
              {!a.addresses.some((x: any) => x.type === t) && <li className="text-ink-muted">None on file.</li>}
            </ul>
          </Card>
        ))}
      </div>
      {a.contacts?.length > 0 && (
        <Card title="Contacts"><ul className="space-y-1 text-sm">{a.contacts.map((x: any) => <li key={x.id}>{x.name}{x.title && <span className="text-ink-muted"> · {x.title}</span>}{x.email && <span className="text-ink-muted"> · {x.email}</span>}</li>)}</ul><p className="mt-2 text-xs text-ink-muted">To change contacts or terms, contact your account manager.</p></Card>
      )}
      {addr && <AddressModal type={addr} onClose={() => setAddr(null)} onDone={() => { setAddr(null); mutate(); }} />}
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return <div className="rounded-lg border border-gray-200 bg-white p-4"><div className="text-sm text-ink-muted">{label}</div><div className="mt-1 text-xl font-semibold">{value}</div>{sub && <div className="mt-0.5 text-xs text-ink-muted">{sub}</div>}</div>;
}

function AddressModal({ type, onClose, onDone }: { type: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ type, attention: '', line1: '', line2: '', city: '', state: '', postalCode: '', phone: '', isDefault: false });
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null); setSaving(true);
    try {
      const body: any = { ...f };
      for (const k of ['attention', 'line2', 'phone']) if (!body[k]) delete body[k];
      await api.post('/store/account/addresses', body); toast.success('Address added'); onDone();
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open title="Add address" onClose={onClose} footer={<Button disabled={!f.line1 || !f.city || !f.state || !f.postalCode} loading={saving} onClick={save}>Save address</Button>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={f.type} onChange={set('type')} options={[{ value: 'SHIPPING', label: 'Delivery' }, { value: 'BILLING', label: 'Billing' }]} /></Field>
        <Field label="Attention"><Input value={f.attention} onChange={set('attention')} /></Field>
        <Field label="Address" required className="col-span-2"><Input value={f.line1} onChange={set('line1')} autoComplete="address-line1" /></Field>
        <Field label="Address line 2" className="col-span-2"><Input value={f.line2} onChange={set('line2')} autoComplete="address-line2" /></Field>
        <Field label="City" required><Input value={f.city} onChange={set('city')} autoComplete="address-level2" /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="State" required><Input value={f.state} onChange={set('state')} maxLength={2} autoComplete="address-level1" /></Field><Field label="ZIP" required><Input value={f.postalCode} onChange={set('postalCode')} autoComplete="postal-code" /></Field></div>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <div className="flex items-end pb-2"><Checkbox checked={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} label="Make default" /></div>
      </div>
    </Modal>
  );
}
