'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input } from '@/components/ui';

export default function ResetPage() {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    if (pw !== pw2) return setError(new Error('Passwords do not match'));
    const token = new URLSearchParams(window.location.search).get('token') ?? '';
    setBusy(true);
    try { await api.post('/auth/reset-password', { token, password: pw }); setDone(true); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  if (done) return <div className="space-y-3"><h1 className="text-xl font-semibold">Password updated</h1><Link href="/login" className="text-sm text-brand-700 hover:underline">Sign in</Link></div>;
  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="text-xl font-semibold">Choose a new password</h1>
      <ErrorBox error={error} />
      <Field label="New password" hint="At least 10 characters."><Input type="password" minLength={10} required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <Field label="Confirm password"><Input type="password" minLength={10} required value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
      <Button type="submit" className="w-full" loading={busy}>Update password</Button>
    </form>
  );
}
