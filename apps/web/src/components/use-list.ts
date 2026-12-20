'use client';
import { useState } from 'react';
import { qs } from '@/lib/api';
import { useApi } from '@/lib/hooks';

/** Paged list state: page, search and arbitrary filters → API path → SWR. */
export function useList<T = any>(base: string, initial: Record<string, string> = {}, pageSize = 25) {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({ search: '', ...initial });
  const path = `${base}${qs({ ...filters, page, pageSize })}`;
  const swr = useApi<any>(path);
  const data = swr.data;
  const rows: T[] = Array.isArray(data) ? data : data?.data;
  const total: number = Array.isArray(data) ? data.length : data?.total ?? 0;
  return {
    ...swr, rows, total, page, pageSize, filters,
    setPage,
    set: (k: string, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); },
  };
}
