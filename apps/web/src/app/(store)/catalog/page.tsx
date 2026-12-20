'use client';
import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { qs } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { ProductCard } from '@/components/product-card';
import { Checkbox, ErrorBox, Pagination, Select, Spinner, cx } from '@/components/ui';

const PAGE = 24;

export default function CatalogPage() {
  return <Suspense fallback={<Spinner />}><Catalog /></Suspense>;
}

function Catalog() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const f = { search: sp.get('search') ?? '', category: sp.get('category') ?? '', brand: sp.get('brand') ?? '', inStock: sp.get('inStock') ?? '', order: sp.get('order') ?? '', page: Number(sp.get('page') ?? 1) };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp.toString());
    if (v) n.set(k, v); else n.delete(k);
    if (k !== 'page') n.delete('page');
    router.push(`${path}?${n.toString()}`);
  };
  const { data: cats } = useApi<any[]>('/store/categories');
  const { data: brands } = useApi<any[]>('/store/brands');
  const { data, error, isLoading } = useApi<any>(`/store/products${qs({ ...f, page: f.page, pageSize: PAGE })}`);
  const rows = rowsOf(data);
  const top = (cats ?? []).filter((c) => !c.parentId);
  const current = (cats ?? []).find((c) => c.slug === f.category);
  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <aside className="space-y-6">
        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Category</h2>
          <ul className="space-y-0.5 text-sm">
            <li><button onClick={() => set('category', '')} className={cx('w-full rounded px-2 py-1 text-left', !f.category ? 'bg-brand-50 font-medium text-brand-800' : 'hover:bg-gray-100')}>All products</button></li>
            {top.map((c) => (
              <li key={c.id}>
                <button onClick={() => set('category', c.slug)} className={cx('w-full rounded px-2 py-1 text-left', f.category === c.slug ? 'bg-brand-50 font-medium text-brand-800' : 'hover:bg-gray-100')}>{c.name}</button>
                {(f.category === c.slug || current?.parentId === c.id) && (cats ?? []).filter((s) => s.parentId === c.id).map((s) => (
                  <button key={s.id} onClick={() => set('category', s.slug)} className={cx('block w-full rounded py-1 pl-5 pr-2 text-left', f.category === s.slug ? 'font-medium text-brand-800' : 'text-ink-muted hover:text-ink')}>{s.name}</button>
                ))}
              </li>
            ))}
          </ul>
        </div>
        {(brands ?? []).length > 0 && (
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Brand</h2>
            <Select value={f.brand} onChange={(e) => set('brand', e.target.value)} placeholder="All brands" options={(brands ?? []).map((b) => ({ value: b.slug, label: b.name }))} />
          </div>
        )}
        <Checkbox checked={f.inStock === 'true'} onChange={(v) => set('inStock', v ? 'true' : '')} label="In stock only" />
      </aside>
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{f.search ? `Results for “${f.search}”` : current?.name ?? 'All products'}</h1>
            {data && <p className="text-sm text-ink-muted">{data.total ?? rows.length} products</p>}
          </div>
          <Select className="w-48" value={f.order} onChange={(e) => set('order', e.target.value)} aria-label="Sort" options={[{ value: '', label: 'Name A–Z' }, { value: 'newest', label: 'Newest' }, { value: 'price_asc', label: 'Price: low to high' }, { value: 'price_desc', label: 'Price: high to low' }]} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Spinner /> : rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-white p-10 text-center text-sm text-ink-muted">No products match. Try a different search or clear the filters.</div>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">{rows.map((p: any) => <ProductCard key={p.id} p={p} />)}</div>
        )}
        {(data?.total ?? 0) > PAGE && <div className="mt-4 rounded-lg border border-gray-200 bg-white"><Pagination page={f.page} pageSize={PAGE} total={data.total} onPage={(p) => set('page', String(p))} /></div>}
        {(f.order === 'price_asc' || f.order === 'price_desc') && (data?.total ?? 0) > PAGE && <p className="mt-2 text-xs text-ink-muted">Price sorting applies within each page.</p>}
      </section>
    </div>
  );
}
