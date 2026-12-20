'use client';
import { useState } from 'react';
import { useApi, rowsOf } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { PAYMENT_TERMS } from '@/lib/constants';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui';

export type CustomerForm = {
  companyName: string; legalName: string; email: string; phone: string; website: string; taxId: string; resaleCertificate: string; taxExempt: boolean;
  groupId: string; salesRepId: string; paymentTerms: string; discountPercent: string; creditLimit: string; notes: string;
};
export const emptyCustomer = (): CustomerForm => ({ companyName: '', legalName: '', email: '', phone: '', website: '', taxId: '', resaleCertificate: '', taxExempt: false, groupId: '', salesRepId: '', paymentTerms: 'NET_30', discountPercent: '0', creditLimit: '', notes: '' });
export const customerPayload = (f: CustomerForm) => ({
  companyName: f.companyName, legalName: f.legalName || undefined, email: f.email, phone: f.phone || undefined, website: f.website || undefined, taxId: f.taxId || undefined,
  resaleCertificate: f.resaleCertificate || undefined, taxExempt: f.taxExempt, groupId: f.groupId || undefined, salesRepId: f.salesRepId || undefined,
  paymentTerms: f.paymentTerms, discountPercent: f.discountPercent || '0', creditLimit: f.creditLimit || undefined, notes: f.notes || undefined,
});

export function CustomerFields({ f, setF }: { f: CustomerForm; setF: (f: CustomerForm) => void }) {
  const { can } = useAuth();
  const { data: groups } = useApi<any[]>(can('pricing.view') ? '/pricing/groups' : null);
  const { data: users } = useApi(can('user.manage') ? '/admin/users?pageSize=200' : null);
  const reps = rowsOf(users).filter((u: any) => u.employee && u.roles.some((r: any) => ['SALES_REP', 'SALES_MANAGER'].includes(r.role.key)));
  const s = (k: keyof CustomerForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Company name" required><Input required value={f.companyName} onChange={s('companyName')} /></Field>
      <Field label="Legal name"><Input value={f.legalName} onChange={s('legalName')} /></Field>
      <Field label="Accounts email" required><Input type="email" required value={f.email} onChange={s('email')} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={s('phone')} /></Field>
      <Field label="Website"><Input value={f.website} onChange={s('website')} /></Field>
      <Field label="Tax ID"><Input value={f.taxId} onChange={s('taxId')} /></Field>
      <Field label="Resale certificate #"><Input value={f.resaleCertificate} onChange={s('resaleCertificate')} /></Field>
      <div className="flex items-end pb-2"><Checkbox label="Tax exempt" checked={f.taxExempt} onChange={(v) => setF({ ...f, taxExempt: v })} /></div>
      <Field label="Customer group"><Select value={f.groupId} onChange={s('groupId')} placeholder="None" options={(groups ?? []).map((g) => ({ value: g.id, label: g.name }))} /></Field>
      <Field label="Sales rep"><Select value={f.salesRepId} onChange={s('salesRepId')} placeholder="Unassigned" options={reps.map((u: any) => ({ value: u.employee.id, label: fmt.name(u) }))} /></Field>
      {can('customer.credit') && <>
        <Field label="Payment terms"><Select value={f.paymentTerms} onChange={s('paymentTerms')} options={PAYMENT_TERMS} /></Field>
        <Field label="Credit limit" hint="Blank uses the company default"><Input inputMode="decimal" value={f.creditLimit} onChange={s('creditLimit')} /></Field>
      </>}
      <Field label="Account discount (%)" hint="Applies to standard and tier prices, not contract prices"><Input inputMode="decimal" value={f.discountPercent} onChange={s('discountPercent')} /></Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={s('notes')} /></Field>
    </div>
  );
}
