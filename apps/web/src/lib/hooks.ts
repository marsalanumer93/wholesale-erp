'use client';
import useSWR, { SWRConfiguration } from 'swr';
import { fetcher } from './api';

/** SWR wrapper: pass null to skip. */
export function useApi<T = any>(path: string | null, opts?: SWRConfiguration) {
  return useSWR<T>(path, fetcher, { revalidateOnFocus: false, ...opts });
}

/** Normalises paged ({data,total}) and plain array responses. */
export const rowsOf = <T = any>(r: any): T[] => (Array.isArray(r) ? r : r?.data ?? []);
