'use client';
import { PAYMENT_TERMS } from '@/lib/constants';
import { Field, Input, Select, Textarea } from '@/components/ui';

export const SUPPLIER_FIELDS = ['name', 'contactName', 'email', 'phone', 'website', 'taxId', 'addressLine1', 'addressLine2', 'city', 'state', 'postalCode', 'paymentTerms', 'leadTimeDays', 'notes'] as const;
export const supplierFrom = (s?: any) => Object.fromEntries(SUPPLIER_FIELDS.map((k) => [k, s?.[k] === null || s?.[k] === undefined ? (k === 'paymentTerms' ? 'NET_30' : '') : String(s[k])])) as Record<string, string>;
export const supplierPayload = (f: Record<string, string>) => {
  const o: any = {};
  for (const k of SUPPLIER_FIELDS) if (f[k] !== '') o[k] = k === 'leadTimeDays' ? Number(f[k]) : f[k];
  return o;
};
const LABELS: Record<string, string> = { name: 'Name', contactName: 'Contact', email: 'Email', phone: 'Phone', website: 'Website', taxId: 'Tax ID', addressLine1: 'Address', addressLine2: 'Address line 2', city: 'City', state: 'State', postalCode: 'ZIP', leadTimeDays: 'Lead time (days)' };

export function SupplierFields({ f, setF }: { f: Record<string, string>; setF: (f: Record<string, string>) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {SUPPLIER_FIELDS.filter((k) => !['paymentTerms', 'notes'].includes(k)).map((k) => (
        <Field key={k} label={LABELS[k]} required={k === 'name'}><Input type={k === 'email' ? 'email' : k === 'leadTimeDays' ? 'number' : 'text'} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
      ))}
      <Field label="Payment terms"><Select value={f.paymentTerms} onChange={(e) => setF({ ...f, paymentTerms: e.target.value })} options={PAYMENT_TERMS} /></Field>
      <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    </div>
  );
}
