'use client';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Button, ErrorBox, PageHeader } from '@/components/ui';
import { emptyProduct, ProductFields, toApi } from '../product-form';

export default function NewProduct() {
  const router = useRouter();
  const { can } = useAuth();
  const [f, setF] = useState(emptyProduct());
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const { data: units } = useApi<any[]>('/units');
  useEffect(() => { if (units && !f.baseUnitId) setF((s) => ({ ...s, baseUnitId: units.find((u) => u.code === 'EA')?.id ?? units[0]?.id ?? '' })); }, [units]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const p = await api.post('/products', toApi(f, can('product.view_cost'))); router.push(`/admin/products/${p.id}`); } catch (e) { setErr(e); window.scrollTo(0, 0); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      <PageHeader title="New product" back="/admin/products" actions={<Button type="submit" loading={busy}>Create product</Button>} />
      <ErrorBox error={err} />
      <div className="mt-2"><ProductFields f={f} setF={setF} /></div>
    </form>
  );
}
