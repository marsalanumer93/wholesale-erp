'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { daysAgoISO, fmt, todayISO, toNum } from '@/lib/format';
import { PAYMENT_TERMS } from '@/lib/constants';
import { PickedVariant, UnitSelect, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, KV, Modal, PageHeader, PromptModal, Select, Spinner, Table, Tabs, Textarea, useAction } from '@/components/ui';
import { CustomerFields, CustomerForm, customerPayload } from '../customer-form';
import { RecordPaymentModal } from '../../payments/record-payment';
import { Statement } from '@/components/statement';

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: c, error, mutate } = useApi<any>(`/customers/${id}`);
  const { data: credit, mutate: mutateCredit } = useApi<any>(`/customers/${id}/credit`);
  const [tab, setTab] = useState('overview');
  const [modal, setModal] = useState<'edit' | 'credit' | 'approve' | 'reject' | 'address' | 'contact' | 'pay' | null>(null);
  const { busy, run } = useAction();
  if (error) return <ErrorBox error={error} />;
  if (!c) return <Spinner />;
  const refresh = async () => { await Promise.all([mutate(), mutateCredit()]); setModal(null); };

  return (
    <>
      <PageHeader back="/admin/customers" title={<span className="flex items-center gap-3">{c.companyName} <Badge status={c.status} />{credit?.onHold && <Badge tone="red">Credit hold</Badge>}</span>}
        subtitle={`${c.code} · ${c.email}${c.group ? ` · ${c.group.name}` : ''}`}
        actions={<>
          {c.status === 'PENDING_APPROVAL' && can('customer.approve') && <>
            <Button variant="secondary" onClick={() => setModal('reject')}>Reject</Button>
            <Button onClick={() => setModal('approve')}>Approve account</Button>
          </>}
          {can('payment.record') && <Button variant="secondary" onClick={() => setModal('pay')}>Record payment</Button>}
          {can('customer.credit') && <Button variant="secondary" onClick={() => setModal('credit')}>Credit &amp; terms</Button>}
          {can('customer.manage') && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
        </>} />

      {credit && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[['Credit limit', credit.creditLimit], ['Open invoices', credit.openInvoices], ['Open orders (not invoiced)', credit.openOrders], ['Unapplied credits', credit.unappliedCredits], ['Available credit', credit.available]].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-gray-200 bg-white p-3 shadow-card"><div className="text-xs text-ink-muted">{k}</div><div className="mt-0.5 text-lg font-semibold">{fmt.money(v)}</div></div>
          ))}
        </div>
      )}

      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'pricing', label: 'Contract pricing' }, { key: 'orders', label: 'Orders' }, { key: 'invoices', label: 'Invoices' }, { key: 'statement', label: 'Statement' }]} />
      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Account">
            <KV items={[
              ['Legal name', c.legalName], ['Phone', c.phone], ['Website', c.website], ['Tax ID', c.taxId], ['Resale certificate', c.resaleCertificate],
              ['Tax', c.taxExempt ? 'Exempt' : c.taxRate?.name ?? 'Default rate'], ['Payment terms', fmt.label(c.paymentTerms)], ['Account discount', fmt.pct(toNum(c.discountPercent))],
              ['Sales rep', c.salesRep ? fmt.name(c.salesRep.user) : '—'], ['Approved', fmt.date(c.approvedAt)], ['Overdue', fmt.money(credit?.overdue)], ['Hold reason', c.creditAccount?.holdReason ?? '—'],
            ]} />
            {c.notes && <p className="mt-3 rounded bg-gray-50 p-2 text-sm text-ink-muted">{c.notes}</p>}
          </Card>
          <div className="space-y-4">
            <Card title="Addresses" actions={can('customer.manage') && <Button size="sm" variant="secondary" icon={<Plus className="h-3 w-3" />} onClick={() => setModal('address')}>Add</Button>}>
              <ul className="space-y-2 text-sm">
                {c.addresses.map((a: any) => <li key={a.id} className="flex items-start justify-between gap-2"><span>{fmt.address(a)}{a.deliveryNotes && <span className="block text-xs text-ink-muted">{a.deliveryNotes}</span>}</span><span className="flex gap-1"><Badge tone="gray">{fmt.label(a.type)}</Badge>{a.isDefault && <Badge tone="blue">Default</Badge>}</span></li>)}
                {!c.addresses.length && <li className="text-ink-muted">No addresses.</li>}
              </ul>
            </Card>
            <Card title="Contacts & users" actions={can('customer.manage') && <Button size="sm" variant="secondary" icon={<Plus className="h-3 w-3" />} onClick={() => setModal('contact')}>Add contact</Button>}>
              <ul className="space-y-2 text-sm">
                {c.contacts.map((p: any) => <li key={p.id}>{p.name}{p.title && `, ${p.title}`} <span className="text-ink-muted">{[p.email, p.phone].filter(Boolean).join(' · ')}</span>{p.isPrimary && <span className="ml-1"><Badge tone="blue">Primary</Badge></span>}</li>)}
                {(c.users ?? []).map((u: any) => <li key={u.id} className="text-ink-muted">Store login: {u.email} <Badge status={u.status} /></li>)}
              </ul>
            </Card>
            {c.documents?.length > 0 && (
              <Card title="Documents"><ul className="text-sm">{c.documents.map((d: any) => <li key={d.id}>{fmt.label(d.docType)} {d.expiresAt && <span className="text-ink-muted">· expires {fmt.date(d.expiresAt)}</span>}</li>)}</ul></Card>
            )}
          </div>
        </div>
      )}
      {tab === 'pricing' && <PricingTab customerId={id} />}
      {tab === 'orders' && <SimpleList path={`/customers/${id}/orders`} href={(r) => `/admin/orders/${r.id}`} cols={[['number', 'Order'], ['orderDate', 'Date', 'date'], ['status', 'Status', 'badge'], ['total', 'Total', 'money']]} />}
      {tab === 'invoices' && <SimpleList path={`/customers/${id}/invoices`} href={(r) => `/admin/invoices/${r.id}`} cols={[['number', 'Invoice'], ['invoiceDate', 'Date', 'date'], ['dueDate', 'Due', 'date'], ['status', 'Status', 'badge'], ['total', 'Total', 'money'], ['balanceDue', 'Balance', 'money']]} />}
      {tab === 'statement' && <Statement path={`/customers/${id}/statement`} />}

      {modal === 'edit' && <EditModal c={c} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'credit' && <CreditModal c={c} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'approve' && <ApproveModal c={c} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'address' && <AddressModal customerId={id} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'contact' && <ContactModal customerId={id} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'pay' && <RecordPaymentModal customerId={id} onClose={() => setModal(null)} onDone={refresh} />}
      <PromptModal open={modal === 'reject'} title="Reject application" label="Reason (sent to the applicant)" danger confirmLabel="Reject" onClose={() => setModal(null)}
        onSubmit={(reason) => run('reject', async () => { await api.post(`/customers/${id}/approve`, { approve: false, reason }); await refresh(); }, 'Application rejected')} />
      {busy && null}
    </>
  );
}

function SimpleList({ path, cols, href }: { path: string; cols: [string, string, ('date' | 'money' | 'badge')?][]; href: (r: any) => string }) {
  const { data, isLoading } = useApi(path);
  return (
    <Card pad={false}>
      <Table loading={isLoading} rows={rowsOf(data)} rowHref={href} cols={cols.map(([key, header, kind]) => ({
        key, header, align: kind === 'money' ? 'right' as const : undefined,
        render: (r: any) => kind === 'date' ? fmt.date(r[key]) : kind === 'money' ? fmt.money(r[key]) : kind === 'badge' ? <Badge status={r[key]} /> : r[key],
      }))} />
    </Card>
  );
}

function PricingTab({ customerId }: { customerId: string }) {
  const { can } = useAuth();
  const [showExpired, setShowExpired] = useState(false);
  const { data, mutate, isLoading } = useApi<any[]>(`/pricing/customers/${customerId}${showExpired ? '?includeExpired=true' : ''}`);
  const { data: history } = useApi<any[]>(`/pricing/history?customerId=${customerId}`);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  const active = (p: any) => p.isActive && (!p.effectiveTo || new Date(p.effectiveTo) > new Date());
  return (
    <div className="space-y-4">
      <Card pad={false} title="Contract prices" actions={<>
        <Checkbox label="Show expired" checked={showExpired} onChange={setShowExpired} />
        {can('pricing.customer_manage') && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setAdd(true)}>Add / change price</Button>}
      </>}>
        <Table loading={isLoading} rows={data} empty="No contract prices — this customer pays group, tier or standard prices." cols={[
          { key: 'sku', header: 'SKU', render: (p) => <span className="font-mono">{p.variant.sku}</span> }, { key: 'name', header: 'Product', render: (p) => p.variant.product.name },
          { key: 'unit', header: 'Unit', render: (p) => p.unit?.code ?? 'Base' }, { key: 'minQuantity', header: 'From qty', align: 'right', render: (p) => fmt.qty(p.minQuantity) },
          { key: 'unitPrice', header: 'Contract price', align: 'right', render: (p) => <span className="font-medium">{fmt.price(p.unitPrice)}</span> },
          { key: 'list', header: 'Standard', align: 'right', render: (p) => fmt.price(p.variant.wholesalePrice) },
          { key: 'minOrderQty', header: 'MOQ', align: 'right', render: (p) => p.minOrderQty ? fmt.qty(p.minOrderQty) : '—' },
          { key: 'effective', header: 'Effective', render: (p) => `${fmt.date(p.effectiveFrom)} – ${p.effectiveTo ? fmt.date(p.effectiveTo) : 'open'}` },
          { key: 'state', header: '', render: (p) => active(p) ? (can('pricing.customer_manage') && <Button size="sm" variant="ghost" onClick={() => run('exp', async () => { await api.del(`/pricing/customer-prices/${p.id}`); await mutate(); }, 'Price expired')}>Expire</Button>) : <Badge tone="gray">Expired</Badge> },
        ]} />
      </Card>
      <Card pad={false} title="Price change history">
        <Table dense rows={history} empty="No changes recorded." cols={[
          { key: 'createdAt', header: 'When', render: (h) => fmt.dateTime(h.createdAt) }, { key: 'sku', header: 'SKU', render: (h) => h.variant?.sku },
          { key: 'priceType', header: 'Type', render: (h) => fmt.label(h.priceType) }, { key: 'oldPrice', header: 'Old', align: 'right', render: (h) => fmt.price(h.oldPrice) },
          { key: 'newPrice', header: 'New', align: 'right', render: (h) => h.newPrice === null ? 'Expired' : fmt.price(h.newPrice) }, { key: 'reason', header: 'Reason' },
        ]} />
      </Card>
      {add && <PriceModal customerId={customerId} onClose={() => setAdd(false)} onDone={() => { setAdd(false); mutate(); }} />}
    </div>
  );
}

function PriceModal({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<PickedVariant | null>(null);
  const [f, setF] = useState({ unitId: '', unitPrice: '', minQuantity: '1', minOrderQty: '', effectiveFrom: todayISO(), effectiveTo: '', reason: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (v) setF((s) => ({ ...s, unitId: v.baseUnit.id })); }, [v]);
  return (
    <Modal open title="Set contract price" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!v || !f.unitPrice} onClick={async () => {
      setBusy(true); setErr(null);
      try {
        await api.post(`/pricing/customers/${customerId}`, { prices: [{ variantId: v!.id, unitId: f.unitId && f.unitId !== v!.baseUnit.id ? f.unitId : undefined, unitPrice: f.unitPrice, minQuantity: f.minQuantity || '1', minOrderQty: f.minOrderQty || undefined, effectiveFrom: f.effectiveFrom ? new Date(f.effectiveFrom).toISOString() : undefined, effectiveTo: f.effectiveTo ? new Date(f.effectiveTo).toISOString() : undefined, reason: f.reason || undefined }] });
        onDone();
      } catch (e) { setErr(e); } finally { setBusy(false); }
    }}>Save price</Button></>}>
      <ErrorBox error={err} />
      <div className="space-y-3">
        {v ? <div className="flex items-center justify-between rounded bg-gray-50 p-2 text-sm"><span><span className="font-mono">{v.sku}</span> {v.name} <span className="text-ink-muted">· standard {fmt.price(v.wholesalePrice)}/{v.baseUnit.code}</span></span><button className="text-xs text-brand-700" onClick={() => setV(null)}>Change</button></div> : <VariantPicker autoFocus onPick={setV} />}
        {v && <>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Unit"><UnitSelect v={v} value={f.unitId} onChange={(id) => setF({ ...f, unitId: id })} /></Field>
            <Field label="Price per unit" required><Input inputMode="decimal" value={f.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} /></Field>
            <Field label="Applies from qty" hint="Quantity break, base units"><Input inputMode="decimal" value={f.minQuantity} onChange={(e) => setF({ ...f, minQuantity: e.target.value })} /></Field>
            <Field label="Customer MOQ" hint="Base units"><Input inputMode="decimal" value={f.minOrderQty} onChange={(e) => setF({ ...f, minOrderQty: e.target.value })} /></Field>
            <Field label="Effective"><Input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
            <Field label="Expires"><Input type="date" value={f.effectiveTo} onChange={(e) => setF({ ...f, effectiveTo: e.target.value })} /></Field>
          </div>
          <Field label="Reason / reference"><Input value={f.reason} placeholder="e.g. 2027 supply agreement" onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <p className="text-xs text-ink-muted">A new price for the same product, unit and quantity break closes the current one; history is kept. Orders already placed keep their original prices.</p>
        </>}
      </div>
    </Modal>
  );
}

function EditModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<CustomerForm>({
    companyName: c.companyName, legalName: c.legalName ?? '', email: c.email, phone: c.phone ?? '', website: c.website ?? '', taxId: c.taxId ?? '', resaleCertificate: c.resaleCertificate ?? '',
    taxExempt: c.taxExempt, groupId: c.groupId ?? '', salesRepId: c.salesRepId ?? '', paymentTerms: c.paymentTerms, discountPercent: String(toNum(c.discountPercent)), creditLimit: c.creditAccount?.creditLimit ?? '', notes: c.notes ?? '',
  });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open wide title="Edit customer" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={async () => { setBusy(true); setErr(null); try { await api.patch(`/customers/${c.id}`, customerPayload(f)); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save</Button></>}>
      <ErrorBox error={err} /><CustomerFields f={f} setF={setF} />
    </Modal>
  );
}
function CreditModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ creditLimit: c.creditAccount?.creditLimit ?? '0', paymentTerms: c.paymentTerms, creditHold: !!c.creditAccount?.creditHold, holdReason: c.creditAccount?.holdReason ?? '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Credit & terms" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={async () => { setBusy(true); setErr(null); try { await api.patch(`/customers/${c.id}/credit`, { ...f, holdReason: f.holdReason || undefined }); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save</Button></>}>
      <ErrorBox error={err} />
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Credit limit"><Input inputMode="decimal" value={f.creditLimit} onChange={(e) => setF({ ...f, creditLimit: e.target.value })} /></Field>
          <Field label="Payment terms"><Select value={f.paymentTerms} onChange={(e) => setF({ ...f, paymentTerms: e.target.value })} options={PAYMENT_TERMS} /></Field>
        </div>
        <Checkbox label="Place account on credit hold (new credit orders need approval)" checked={f.creditHold} onChange={(v) => setF({ ...f, creditHold: v })} />
        {f.creditHold && <Field label="Hold reason"><Textarea rows={2} value={f.holdReason} onChange={(e) => setF({ ...f, holdReason: e.target.value })} /></Field>}
      </div>
    </Modal>
  );
}
function ApproveModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ creditLimit: '', paymentTerms: 'NET_30' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title={`Approve ${c.companyName}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={async () => { setBusy(true); setErr(null); try { await api.post(`/customers/${c.id}/approve`, { approve: true, paymentTerms: f.paymentTerms, creditLimit: f.creditLimit || undefined }); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Approve</Button></>}>
      <ErrorBox error={err} />
      <p className="mb-3 text-sm text-ink-muted">Approving activates the store login and shows wholesale prices. The applicant is notified by email.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Payment terms"><Select value={f.paymentTerms} onChange={(e) => setF({ ...f, paymentTerms: e.target.value })} options={PAYMENT_TERMS} /></Field>
        <Field label="Credit limit" hint="Blank uses the default"><Input inputMode="decimal" value={f.creditLimit} onChange={(e) => setF({ ...f, creditLimit: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
function AddressModal({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ type: 'SHIPPING', label: '', attention: '', line1: '', line2: '', city: '', state: '', postalCode: '', phone: '', deliveryNotes: '', isDefault: false });
  const [err, setErr] = useState<any>(null);
  const s = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open title="Add address" onClose={onClose} footer={<Button onClick={async () => { setErr(null); try { const b: any = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')); await api.post(`/customers/${customerId}/addresses`, b); onDone(); } catch (e) { setErr(e); } }}>Save address</Button>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={f.type} onChange={s('type')} options={['SHIPPING', 'BILLING']} /></Field>
        <Field label="Label"><Input value={f.label} placeholder="e.g. Store #2" onChange={s('label')} /></Field>
        <Field label="Attention"><Input value={f.attention} onChange={s('attention')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={s('phone')} /></Field>
        <Field label="Street" className="col-span-2" required><Input value={f.line1} onChange={s('line1')} /></Field>
        <Field label="Suite / unit" className="col-span-2"><Input value={f.line2} onChange={s('line2')} /></Field>
        <Field label="City" required><Input value={f.city} onChange={s('city')} /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="State" required><Input maxLength={2} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })} /></Field><Field label="ZIP" required><Input value={f.postalCode} onChange={s('postalCode')} /></Field></div>
        <Field label="Delivery notes" className="col-span-2"><Input value={f.deliveryNotes} onChange={s('deliveryNotes')} /></Field>
        <Checkbox label="Default for this type" checked={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} />
      </div>
    </Modal>
  );
}
function ContactModal({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', title: '', email: '', phone: '', isPrimary: false, receivesInvoices: false });
  const [err, setErr] = useState<any>(null);
  return (
    <Modal open title="Add contact" onClose={onClose} footer={<Button disabled={!f.name} onClick={async () => { setErr(null); try { await api.post(`/customers/${customerId}/contacts`, { ...f, title: f.title || undefined, email: f.email || undefined, phone: f.phone || undefined }); onDone(); } catch (e) { setErr(e); } }}>Save contact</Button>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Checkbox label="Primary contact" checked={f.isPrimary} onChange={(v) => setF({ ...f, isPrimary: v })} />
        <Checkbox label="Receives invoices" checked={f.receivesInvoices} onChange={(v) => setF({ ...f, receivesInvoices: v })} />
      </div>
    </Modal>
  );
}
