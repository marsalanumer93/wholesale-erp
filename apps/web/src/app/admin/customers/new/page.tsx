'use client';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '@/components/ui';
import { CustomerFields, customerPayload, emptyCustomer } from '../customer-form';

export default function NewCustomer() {
  const router = useRouter();
  const [f, setF] = useState(emptyCustomer());
  const [addr, setAddr] = useState({ line1: '', line2: '', city: '', state: '', postalCode: '' });
  const [contact, setContact] = useState({ name: '', email: '', phone: '' });
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const address = addr.line1 ? { ...addr, line2: addr.line2 || undefined, country: 'US', isDefault: true } : null;
      const c = await api.post('/customers', {
        ...customerPayload(f),
        addresses: address ? [{ ...address, type: 'BILLING' }, { ...address, type: 'SHIPPING' }] : [],
        contacts: contact.name ? [{ name: contact.name, email: contact.email || undefined, phone: contact.phone || undefined, isPrimary: true, receivesInvoices: true }] : [],
      });
      router.push(`/admin/customers/${c.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const a = (k: keyof typeof addr) => (e: React.ChangeEvent<HTMLInputElement>) => setAddr({ ...addr, [k]: e.target.value });
  return (
    <form onSubmit={submit}>
      <PageHeader title="New customer" back="/admin/customers" actions={<Button type="submit" loading={busy}>Create customer</Button>} />
      <ErrorBox error={err} />
      <div className="mt-2 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Account"><CustomerFields f={f} setF={setF} /></Card>
        <div className="space-y-4">
          <Card title="Address (billing & shipping)">
            <div className="space-y-3">
              <Field label="Street"><Input value={addr.line1} onChange={a('line1')} /></Field>
              <Input aria-label="Address line 2" placeholder="Suite / unit" value={addr.line2} onChange={a('line2')} />
              <div className="grid grid-cols-3 gap-2">
                <Field label="City"><Input value={addr.city} onChange={a('city')} /></Field>
                <Field label="State"><Input maxLength={2} value={addr.state} onChange={(e) => setAddr({ ...addr, state: e.target.value.toUpperCase() })} /></Field>
                <Field label="ZIP"><Input value={addr.postalCode} onChange={a('postalCode')} /></Field>
              </div>
            </div>
          </Card>
          <Card title="Primary contact">
            <div className="space-y-3">
              <Field label="Name"><Input value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} /></Field>
              <Field label="Email"><Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></Field>
              <Field label="Phone"><Input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></Field>
            </div>
          </Card>
        </div>
      </div>
    </form>
  );
}
