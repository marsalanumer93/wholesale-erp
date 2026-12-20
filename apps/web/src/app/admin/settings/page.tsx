'use client';
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmt, toNum } from '@/lib/format';
import { PAYMENT_TERMS } from '@/lib/constants';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Table, Textarea, useAction } from '@/components/ui';

const TEXT = ['companyName', 'legalName', 'taxId', 'email', 'phone', 'addressLine1', 'addressLine2', 'city', 'state', 'postalCode', 'timezone', 'invoiceFooter'] as const;

export default function SettingsPage() {
  const { data, mutate, error } = useApi<any>('/admin/settings');
  const { data: whs } = useApi<any[]>('/inventory/warehouses');
  const [f, setF] = useState<any>(null);
  const { busy, run } = useAction();
  useEffect(() => {
    if (!data) return;
    const v: any = {};
    for (const k of TEXT) v[k] = data[k] ?? '';
    Object.assign(v, {
      defaultWarehouseId: data.defaultWarehouseId ?? '', defaultPaymentTerms: data.defaultPaymentTerms, defaultCreditLimit: data.defaultCreditLimit ?? '0',
      hidePricesFromGuests: data.hidePricesFromGuests, requireCustomerApproval: data.requireCustomerApproval, allowBackorders: data.allowBackorders,
      requireOrderApprovalAbove: data.requireOrderApprovalAbove ?? '', requirePoApprovalAbove: data.requirePoApprovalAbove ?? '',
      capitalizeInboundFreight: data.capitalizeInboundFreight, freightAllocationMethod: data.freightAllocationMethod, lowStockEmailRecipients: (data.lowStockEmailRecipients ?? []).join(', '),
    });
    setF(v);
  }, [data]);
  if (error) return <ErrorBox error={error} />;
  if (!f) return <Spinner />;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = () => run('s', async () => {
    const body: any = { ...f };
    for (const k of TEXT) if (body[k] === '') body[k] = undefined;
    if (!body.defaultWarehouseId) delete body.defaultWarehouseId;
    body.requireOrderApprovalAbove = f.requireOrderApprovalAbove === '' ? null : String(f.requireOrderApprovalAbove);
    body.requirePoApprovalAbove = f.requirePoApprovalAbove === '' ? null : String(f.requirePoApprovalAbove);
    body.defaultCreditLimit = String(f.defaultCreditLimit || 0);
    body.lowStockEmailRecipients = f.lowStockEmailRecipients.split(',').map((s: string) => s.trim()).filter(Boolean);
    await api.patch('/admin/settings', body); await mutate();
  }, 'Settings saved');
  return (
    <>
      <PageHeader title="Settings" actions={<Button loading={busy === 's'} onClick={save}>Save settings</Button>} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Company">
          <p className="-mt-2 mb-3 text-sm text-ink-muted">Printed on invoices, packing slips and purchase orders.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Trading name"><Input value={f.companyName} onChange={set('companyName')} /></Field>
            <Field label="Legal name"><Input value={f.legalName} onChange={set('legalName')} /></Field>
            <Field label="Tax ID / EIN"><Input value={f.taxId} onChange={set('taxId')} /></Field>
            <Field label="Email"><Input type="email" value={f.email} onChange={set('email')} /></Field>
            <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
            <Field label="Time zone"><Input value={f.timezone} onChange={set('timezone')} placeholder="America/New_York" /></Field>
            <Field label="Address" className="col-span-2"><Input value={f.addressLine1} onChange={set('addressLine1')} /></Field>
            <Field label="Address line 2" className="col-span-2"><Input value={f.addressLine2} onChange={set('addressLine2')} /></Field>
            <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="State"><Input value={f.state} onChange={set('state')} /></Field><Field label="ZIP"><Input value={f.postalCode} onChange={set('postalCode')} /></Field></div>
            <Field label="Invoice footer" className="col-span-2"><Textarea rows={2} value={f.invoiceFooter} onChange={set('invoiceFooter')} placeholder="e.g. Thank you for your business. Remit to…" /></Field>
          </div>
        </Card>
        <div className="space-y-4">
          <Card title="Sales & customers">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Default payment terms"><Select value={f.defaultPaymentTerms} onChange={set('defaultPaymentTerms')} options={PAYMENT_TERMS.map((t) => ({ value: t, label: fmt.label(t) }))} /></Field>
              <Field label="Default credit limit ($)"><Input inputMode="decimal" value={f.defaultCreditLimit} onChange={set('defaultCreditLimit')} /></Field>
              <Field label="Orders above this need manager approval ($)" hint="Blank = no amount threshold" className="col-span-2"><Input inputMode="decimal" value={f.requireOrderApprovalAbove} onChange={set('requireOrderApprovalAbove')} /></Field>
              <div className="col-span-2 space-y-2">
                <Checkbox checked={f.requireCustomerApproval} onChange={(v) => setF({ ...f, requireCustomerApproval: v })} label="New storefront registrations must be approved before ordering" />
                <Checkbox checked={f.hidePricesFromGuests} onChange={(v) => setF({ ...f, hidePricesFromGuests: v })} label="Hide prices from visitors who are not approved customers" />
                <Checkbox checked={f.allowBackorders} onChange={(v) => setF({ ...f, allowBackorders: v })} label="Allow orders for more than the available stock (backorders)" />
              </div>
            </div>
          </Card>
          <Card title="Purchasing & inventory">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Default warehouse"><Select value={f.defaultWarehouseId} onChange={set('defaultWarehouseId')} placeholder="—" options={(whs ?? []).map((w) => ({ value: w.id, label: w.name }))} /></Field>
              <Field label="POs above this need approval ($)" hint="Blank = every PO needs approval"><Input inputMode="decimal" value={f.requirePoApprovalAbove} onChange={set('requirePoApprovalAbove')} /></Field>
              <div className="col-span-2"><Checkbox checked={f.capitalizeInboundFreight} onChange={(v) => setF({ ...f, capitalizeInboundFreight: v })} label="Add inbound freight to inventory cost (landed cost); otherwise expense it" /></div>
              {f.capitalizeInboundFreight && <Field label="Allocate freight across receipt lines by"><Select value={f.freightAllocationMethod} onChange={set('freightAllocationMethod')} options={['BY_VALUE', 'BY_QUANTITY', 'BY_WEIGHT'].map((m) => ({ value: m, label: fmt.label(m) }))} /></Field>}
              <Field label="Low-stock alert emails" hint="Comma-separated" className="col-span-2"><Input value={f.lowStockEmailRecipients} onChange={set('lowStockEmailRecipients')} /></Field>
            </div>
          </Card>
          <TaxRates />
        </div>
      </div>
    </>
  );
}

function TaxRates() {
  const { data, mutate, isLoading } = useApi<any[]>('/admin/tax-rates');
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <Card pad={false} title="Sales tax rates" actions={<Button size="sm" variant="secondary" icon={<Plus className="h-3 w-3" />} onClick={() => { setErr(null); setF({ name: '', code: '', rate: '', jurisdiction: '', isDefault: false }); }}>Add rate</Button>}>
      <Table dense loading={isLoading} rows={data} empty="No tax rates." cols={[
        { key: 'name', header: 'Name' }, { key: 'code', header: 'Code', render: (t) => <span className="font-mono">{t.code}</span> }, { key: 'jurisdiction', header: 'Jurisdiction', render: (t) => t.jurisdiction ?? '' },
        { key: 'rate', header: 'Rate', align: 'right', render: (t) => fmt.pct(toNum(t.rate) * 100) },
        { key: 'd', header: '', render: (t) => <>{t.isDefault && <Badge status="DEFAULT" />}{!t.isActive && <Badge status="INACTIVE" />}</> },
      ]} />
      <Modal open={!!f} title="New tax rate" onClose={() => setF(null)} footer={<Button disabled={!f?.name || !f?.code || f?.rate === ''} loading={busy === 't'} onClick={() => run('t', async () => {
        try { await api.post('/admin/tax-rates', { name: f.name, code: f.code, rate: String(toNum(f.rate) / 100), jurisdiction: f.jurisdiction || undefined, isDefault: f.isDefault }); setF(null); await mutate(); } catch (e) { setErr(e); throw e; }
      }, 'Tax rate added')}>Add</Button>}>
        <ErrorBox error={err} />
        {f && <div className="grid grid-cols-2 gap-3">
          <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Code" required><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Rate (%)" required><Input inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} placeholder="7.25" /></Field>
          <Field label="Jurisdiction"><Input value={f.jurisdiction} onChange={(e) => setF({ ...f, jurisdiction: e.target.value })} /></Field>
          <div className="col-span-2"><Checkbox checked={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} label="Default for customers without a specific rate" /></div>
        </div>}
      </Modal>
    </Card>
  );
}
