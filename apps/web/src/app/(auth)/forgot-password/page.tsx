'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input } from '@/components/ui';

export default function ForgotPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api.post('/auth/forgot-password', { email }); setDone(true); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  if (done) return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Check your email</h1>
      <p className="text-sm text-ink-muted">If an account exists for {email}, we sent a link to reset the password. The link expires in one hour.</p>
      <Link href="/login" className="text-sm text-brand-700 hover:underline">Back to sign in</Link>
    </div>
  );
  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="text-xl font-semibold">Reset your password</h1>
      <ErrorBox error={error} />
      <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Button type="submit" className="w-full" loading={busy}>Send reset link</Button>
      <Link href="/login" className="block text-center text-sm text-brand-700 hover:underline">Back to sign in</Link>
    </form>
  );
}
