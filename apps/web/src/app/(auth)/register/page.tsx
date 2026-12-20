'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input } from '@/components/ui';

export default function RegisterPage() {
  const [f, setF] = useState({ companyName: '', firstName: '', lastName: '', email: '', phone: '', taxId: '', password: '', line1: '', line2: '', city: '', state: '', postalCode: '' });
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const r = await api.post('/auth/register', {
        companyName: f.companyName, firstName: f.firstName, lastName: f.lastName, email: f.email, password: f.password,
        phone: f.phone || undefined, taxId: f.taxId || undefined,
        address: { line1: f.line1, line2: f.line2 || undefined, city: f.city, state: f.state, postalCode: f.postalCode, country: 'US' },
      });
      setDone(r.status);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  if (done) return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Application received</h1>
      <p className="text-sm text-ink-muted">
        {done === 'ACTIVE' ? 'Your account is active. You can sign in now.' : 'Thanks! Our team reviews every business account. We will email you when your account is approved; until then you can sign in and browse the catalog.'}
      </p>
      <Link href="/login" className="text-sm text-brand-700 hover:underline">Go to sign in</Link>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Open a business account</h1>
        <p className="text-sm text-ink-muted">Wholesale pricing and credit terms are available to approved businesses.</p>
      </div>
      <ErrorBox error={error} />
      <Field label="Company name" required><Input required value={f.companyName} onChange={set('companyName')} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name" required><Input required value={f.firstName} onChange={set('firstName')} /></Field>
        <Field label="Last name" required><Input required value={f.lastName} onChange={set('lastName')} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Work email" required><Input type="email" required value={f.email} onChange={set('email')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
      </div>
      <Field label="Tax ID / resale certificate #"><Input value={f.taxId} onChange={set('taxId')} /></Field>
      <Field label="Business address" required><Input required placeholder="Street address" value={f.line1} onChange={set('line1')} /></Field>
      <Input placeholder="Suite, unit (optional)" value={f.line2} onChange={set('line2')} aria-label="Address line 2" />
      <div className="grid grid-cols-3 gap-3">
        <Field label="City" required><Input required value={f.city} onChange={set('city')} /></Field>
        <Field label="State" required><Input required maxLength={2} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })} /></Field>
        <Field label="ZIP" required><Input required value={f.postalCode} onChange={set('postalCode')} /></Field>
      </div>
      <Field label="Password" hint="At least 10 characters." required><Input type="password" minLength={10} required value={f.password} onChange={set('password')} /></Field>
      <Button type="submit" className="w-full" loading={busy}>Submit application</Button>
      <p className="text-center text-sm">Already have an account? <Link href="/login" className="text-brand-700 hover:underline">Sign in</Link></p>
    </form>
  );
}
