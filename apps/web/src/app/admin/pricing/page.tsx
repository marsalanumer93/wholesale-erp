'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { CustomerSelect, PickedVariant, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Table, Tabs, useAction } from '@/components/ui';

export default function PricingPage() {
  const [tab, setTab] = useState('quote');
  return (
    <>
      <PageHeader title="Pricing & discounts" subtitle="Price resolution order: customer contract → customer group → quantity break → standard wholesale price." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'quote', label: 'Price checker' }, { key: 'groups', label: 'Customer groups' }, { key: 'discounts', label: 'Discount codes' }]} />
      {tab === 'quote' && <QuoteTab />}
      {tab === 'groups' && <GroupsTab />}
      {tab === 'discounts' && <DiscountsTab />}
    </>
  );
}

function QuoteTab() {
  const [customerId, setCustomerId] = useState('');
  const [v, setV] = useState<PickedVariant | null>(null);
  const [qty, setQty] = useState('1');
  const [unitId, setUnitId] = useState('');
  const [q, setQ] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const check = async () => {
    setErr(null);
    try { setQ(await api.post('/pricing/quote', { customerId: customerId || undefined, variantId: v!.id, unitId: unitId || v!.baseUnit.id, quantity: qty })); } catch (e) { setErr(e); setQ(null); }
  };
  return (
    <Card title="What will this customer pay?">
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Customer"><CustomerSelect value={customerId} onChange={setCustomerId} allowEmpty="Guest / no customer" /></Field>
        <Field label="Product" className="md:col-span-2">{v ? <div className="flex h-9 items-center justify-between rounded-md border border-gray-300 px-3 text-sm"><span><span className="font-mono">{v.sku}</span> {v.name}</span><button className="text-xs text-brand-700" onClick={() => { setV(null); setQ(null); }}>Change</button></div> : <VariantPicker onPick={(x) => { setV(x); setUnitId(x.baseUnit.id); }} />}</Field>
        <div className="flex items-end gap-2">
          <Field label="Qty"><Input className="w-20" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          {v && <Field label="Unit"><Select className="w-28" value={unitId} onChange={(e) => setUnitId(e.target.value)} options={[{ value: v.baseUnit.id, label: v.baseUnit.code }, ...v.units.map((u) => ({ value: u.unitId, label: u.code }))]} /></Field>}
          <Button disabled={!v} onClick={check}>Check</Button>
        </div>
      </div>
      <div className="mt-4"><ErrorBox error={err} /></div>
      {q && (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[['Unit price', fmt.price(q.unitPrice)], ['List price', fmt.price(q.listUnitPrice)], ['Price source', fmt.label(q.source)], ['Line total', fmt.money(toNum(q.unitPrice) * toNum(q.quantity))], ['Next break', q.nextBreak ? `${fmt.price(q.nextBreak.unitPrice)} at ${fmt.qty(q.nextBreak.baseQuantity)} base` : 'None']].map(([k, val]) => (
            <div key={k} className="rounded-lg border border-gray-200 p-3"><div className="text-xs text-ink-muted">{k}</div><div className="mt-0.5 font-semibold">{val}</div></div>
          ))}
          {toNum(q.discountPercent) > 0 && <p className="col-span-full text-sm text-ink-muted">Includes a {fmt.pct(q.discountPercent)} account/group discount.</p>}
          {toNum(q.minOrderBaseQty) > toNum(q.baseQuantity) && <p className="col-span-full text-sm text-amber-700">Below the minimum order of {fmt.qty(q.minOrderBaseQty)} base units.</p>}
        </div>
      )}
    </Card>
  );
}

function GroupsTab() {
  const { can } = useAuth();
  const { data, mutate, isLoading } = useApi<any[]>('/pricing/groups');
  const [g, setG] = useState({ name: '', description: '', discountPercent: '' });
  const [gp, setGp] = useState<{ groupId: string; v: PickedVariant | null; minQuantity: string; unitPrice: string } | null>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Groups" pad={false}>
        <Table loading={isLoading} rows={data} empty="No customer groups." cols={[
          { key: 'name', header: 'Group', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'description', header: 'Description', render: (r) => r.description ?? '' },
          { key: 'discountPercent', header: 'Discount', align: 'right', render: (r) => fmt.pct(toNum(r.discountPercent)) },
          { key: 'n', header: 'Customers', align: 'right', render: (r) => r._count?.customers ?? 0 }, { key: 'p', header: 'Group prices', align: 'right', render: (r) => r._count?.prices ?? 0 },
          ...(can('pricing.manage') ? [{ key: 'x', header: '', render: (r: any) => <Button size="sm" variant="secondary" onClick={() => setGp({ groupId: r.id, v: null, minQuantity: '1', unitPrice: '' })}>Add group price</Button> }] : []),
        ]} />
      </Card>
      {can('pricing.manage') && (
        <Card title="New group">
          <div className="space-y-3">
            <Field label="Name"><Input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></Field>
            <Field label="Description"><Input value={g.description} onChange={(e) => setG({ ...g, description: e.target.value })} /></Field>
            <Field label="Discount on standard & tier prices (%)"><Input inputMode="decimal" value={g.discountPercent} onChange={(e) => setG({ ...g, discountPercent: e.target.value })} /></Field>
            <Button disabled={!g.name} loading={busy === 'g'} onClick={() => run('g', async () => { await api.post('/pricing/groups', { name: g.name, description: g.description || undefined, discountPercent: g.discountPercent || '0' }); setG({ name: '', description: '', discountPercent: '' }); await mutate(); }, 'Group created')}>Create group</Button>
          </div>
        </Card>
      )}
      <Modal open={!!gp} title="Group price" onClose={() => setGp(null)} footer={<Button disabled={!gp?.v || !gp?.unitPrice} loading={busy === 'gp'} onClick={() => run('gp', async () => { await api.post('/pricing/group-prices', { groupId: gp!.groupId, variantId: gp!.v!.id, minQuantity: gp!.minQuantity || '1', unitPrice: gp!.unitPrice }); setGp(null); await mutate(); }, 'Group price saved')}>Save</Button>}>
        {gp && <div className="space-y-3">
          {gp.v ? <p className="rounded bg-gray-50 p-2 text-sm"><span className="font-mono">{gp.v.sku}</span> {gp.v.name} · standard {fmt.price(gp.v.wholesalePrice)}</p> : <VariantPicker autoFocus onPick={(v) => setGp({ ...gp, v })} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label="From qty (base units)"><Input inputMode="decimal" value={gp.minQuantity} onChange={(e) => setGp({ ...gp, minQuantity: e.target.value })} /></Field>
            <Field label="Price per base unit"><Input inputMode="decimal" value={gp.unitPrice} onChange={(e) => setGp({ ...gp, unitPrice: e.target.value })} /></Field>
          </div>
        </div>}
      </Modal>
    </div>
  );
}

function DiscountsTab() {
  const { can } = useAuth();
  const { data, mutate, isLoading } = useApi<any[]>('/pricing/discounts');
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const { run } = useAction();
  const active = (d: any) => d.isActive && (!d.endsAt || new Date(d.endsAt) > new Date());
  return (
    <>
      <Card pad={false} title="Discount codes & promotions" actions={can('discount.manage') && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setF({ code: '', name: '', type: 'PERCENTAGE', scope: 'ORDER', value: '', minOrderAmount: '', startsAt: '', endsAt: '', usageLimit: '' })}>New discount</Button>}>
        <Table loading={isLoading} rows={data} empty="No discounts." cols={[
          { key: 'code', header: 'Code', render: (d) => <span className="font-mono">{d.code ?? '(automatic)'}</span> }, { key: 'name', header: 'Name' },
          { key: 'value', header: 'Value', render: (d) => d.type === 'PERCENTAGE' ? fmt.pct(toNum(d.value)) : fmt.money(d.value) }, { key: 'scope', header: 'Applies to', render: (d) => fmt.label(d.scope) },
          { key: 'minOrderAmount', header: 'Min order', align: 'right', render: (d) => d.minOrderAmount ? fmt.money(d.minOrderAmount) : '—' },
          { key: 'window', header: 'Valid', render: (d) => `${d.startsAt ? fmt.date(d.startsAt) : 'now'} – ${d.endsAt ? fmt.date(d.endsAt) : 'open'}` },
          { key: 'used', header: 'Used', align: 'right', render: (d) => `${d.usageCount ?? 0}${d.usageLimit ? ` / ${d.usageLimit}` : ''}` },
          { key: 'state', header: 'Status', render: (d) => <Badge status={active(d) ? 'ACTIVE' : 'INACTIVE'} /> },
          ...(can('discount.manage') ? [{ key: 'x', header: '', render: (d: any) => <Button size="sm" variant="ghost" onClick={() => run('t', async () => { await api.patch(`/pricing/discounts/${d.id}`, { isActive: !d.isActive }); await mutate(); })}>{d.isActive ? 'Disable' : 'Enable'}</Button> }] : []),
        ]} />
      </Card>
      <Modal open={!!f} title="New discount" onClose={() => setF(null)} footer={<Button disabled={!f?.name || !f?.value} onClick={async () => {
        setErr(null);
        try {
          await api.post('/pricing/discounts', { code: f.code ? f.code.toUpperCase() : undefined, name: f.name, type: f.type, scope: 'ORDER', value: f.value, minOrderAmount: f.minOrderAmount || undefined, startsAt: f.startsAt || undefined, endsAt: f.endsAt || undefined, usageLimit: f.usageLimit ? Number(f.usageLimit) : undefined, customerId: f.customerId || undefined, isActive: true });
          setF(null); mutate();
        } catch (e) { setErr(e); }
      }}>Create</Button>}>
        <ErrorBox error={err} />
        {f && <div className="grid grid-cols-2 gap-3">
          <Field label="Code" hint="Customers enter this at checkout"><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} options={['PERCENTAGE', 'FIXED_AMOUNT']} /></Field>
          <Field label={f.type === 'PERCENTAGE' ? 'Percent off order' : 'Amount off order'} required><Input inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
          <Field label="Minimum order amount"><Input inputMode="decimal" value={f.minOrderAmount} onChange={(e) => setF({ ...f, minOrderAmount: e.target.value })} /></Field>
          <Field label="Usage limit"><Input type="number" value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value })} /></Field>
          <Field label="Starts"><Input type="date" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
          <Field label="Ends"><Input type="date" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field>
          <Field label="Only for customer" className="col-span-2"><CustomerSelect value={f.customerId ?? ''} onChange={(v) => setF({ ...f, customerId: v })} allowEmpty="Any customer" /></Field>
        </div>}
      </Modal>
    </>
  );
}
