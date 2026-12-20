'use client';
import clsx from 'clsx';
import Link from 'next/link';
import { ButtonHTMLAttributes, forwardRef, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Search, X } from 'lucide-react';
import { fmt } from '@/lib/format';
import { useToast } from '@/lib/toast';

export const cx = clsx;

// ------------------------------------------------------------------ buttons
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} disabled={disabled || loading} className={cx(
      'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
      size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
      variant === 'primary' && 'bg-brand-600 text-white hover:bg-brand-700',
      variant === 'secondary' && 'border border-gray-300 bg-white text-ink hover:bg-gray-50',
      variant === 'danger' && 'bg-red-600 text-white hover:bg-red-700',
      variant === 'ghost' && 'text-ink-muted hover:bg-gray-100 hover:text-ink',
      className)} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function LinkButton({ href, children, variant = 'secondary', icon, className }: { href: string; children: ReactNode; variant?: 'primary' | 'secondary'; icon?: ReactNode; className?: string }) {
  return (
    <Link href={href} className={cx('inline-flex h-9 items-center gap-1.5 rounded-md px-3.5 text-sm font-medium',
      variant === 'primary' ? 'bg-brand-600 text-white hover:bg-brand-700' : 'border border-gray-300 bg-white text-ink hover:bg-gray-50', className)}>
      {icon}{children}
    </Link>
  );
}

/** Runs an async action with loading state, success toast and error toast. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T,>(key: string, fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(key);
    try { const r = await fn(); if (success) toast.success(success); return r; }
    catch (e) { toast.error(e); return undefined; }
    finally { setBusy(null); }
  };
  return { busy, run };
}

// ------------------------------------------------------------------ form controls
const control = 'block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-ink shadow-sm placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-gray-50 disabled:text-ink-muted';
/** Drop the default full width when the caller sets its own width class. */
const ctl = (extra?: string) => (/(^|\s)(w-|min-w-|max-w-|flex-1)/.test(extra ?? '') ? control.replace(/(^|\s)w-full(?=\s|$)/, ' ') : control);
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cx(ctl(className), 'h-9 py-0', className)} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} rows={3} className={cx(ctl(className), className)} {...p} />;
});
export function Select({ className, options, placeholder, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] | string[]; placeholder?: string }) {
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: fmt.label(o) } : o));
  return (
    <select className={cx(ctl(className), 'h-9 py-0 pr-8', className)} {...p}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
      <input type="checkbox" className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
export function Field({ label, children, hint, className, required }: { label: string; children: ReactNode; hint?: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-medium text-ink-muted">{label}{required && <span className="text-red-600"> *</span>}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
    </label>
  );
}
export function SearchInput({ value, onChange, placeholder = 'Search…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => { const t = setTimeout(() => v !== value && onChange(v), 300); return () => clearTimeout(t); }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-faint" />
      <input aria-label={placeholder} className={cx(control, 'h-9 py-0 pl-8')} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} />
    </div>
  );
}

// ------------------------------------------------------------------ layout bits
export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-lg border border-gray-200 bg-white shadow-card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}
export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: string }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        {back && <Link href={back} className="mb-1 inline-flex items-center text-xs text-ink-muted hover:text-ink"><ChevronLeft className="h-3 w-3" />Back</Link>}
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export function Spinner({ className }: { className?: string }) {
  return <div className={cx('flex items-center justify-center py-10 text-ink-faint', className)}><Loader2 className="h-5 w-5 animate-spin" /></div>;
}
export function Empty({ children = 'Nothing here yet.' }: { children?: ReactNode }) {
  return <div className="py-10 text-center text-sm text-ink-muted">{children}</div>;
}
export function ErrorBox({ error }: { error: any }) {
  if (!error) return null;
  return <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error.message ?? String(error)}</div>;
}
export function KV({ items, cols = 2 }: { items: [string, ReactNode][]; cols?: 1 | 2 | 3 | 4 }) {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3 text-sm', cols === 1 && 'grid-cols-1', cols === 2 && 'grid-cols-1 sm:grid-cols-2', cols === 3 && 'grid-cols-1 sm:grid-cols-3', cols === 4 && 'grid-cols-2 lg:grid-cols-4')}>
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-xs text-ink-muted">{k}</dt><dd className="mt-0.5 text-ink">{v ?? '—'}</dd></div>
      ))}
    </dl>
  );
}
export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-gray-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', value === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-muted hover:text-ink')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ status badge
const TONE: Record<string, string> = {
  gray: 'bg-gray-100 text-gray-700 ring-gray-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200', blue: 'bg-blue-50 text-blue-800 ring-blue-200',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200', red: 'bg-red-50 text-red-800 ring-red-200', violet: 'bg-violet-50 text-violet-800 ring-violet-200',
};
const STATUS_TONE: Record<string, keyof typeof TONE> = {
  DRAFT: 'gray', PENDING_APPROVAL: 'amber', PENDING: 'amber', REQUESTED: 'amber', SUBMITTED: 'amber', OPEN: 'blue', APPROVED: 'blue', CONFIRMED: 'blue', AUTHORIZED: 'blue',
  SENT: 'blue', PICKING: 'violet', PACKED: 'violet', IN_PROGRESS: 'violet', PARTIALLY_RECEIVED: 'violet', PARTIALLY_SHIPPED: 'violet', PARTIALLY_PAID: 'violet', RECEIVED: 'green', INSPECTED: 'violet',
  SHIPPED: 'green', DISPATCHED: 'green', DELIVERED: 'green', PAID: 'green', POSTED: 'green', COMPLETED: 'green', RECONCILED: 'green', ACTIVE: 'green', SUCCEEDED: 'green', APPLIED: 'green', CLOSED: 'gray',
  CANCELED: 'red', CANCELLED: 'red', REJECTED: 'red', VOID: 'red', FAILED: 'red', OVERDUE: 'red', SUSPENDED: 'red', INACTIVE: 'gray', ARCHIVED: 'gray', RETURNED: 'amber', REFUNDED: 'amber',
  ON_HOLD: 'red', LOCKED: 'red', PENDING_VERIFICATION: 'amber', REVERSED: 'gray', PARTIALLY_REFUNDED: 'amber',
};
export function Badge({ status, children, tone }: { status?: string | null; children?: ReactNode; tone?: keyof typeof TONE }) {
  const t = tone ?? STATUS_TONE[status ?? ''] ?? 'gray';
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONE[t])}>{children ?? fmt.label(status)}</span>;
}

// ------------------------------------------------------------------ table
export interface Col<T> { key: string; header: ReactNode; render?: (r: T) => ReactNode; align?: 'right' | 'center'; className?: string }
export function Table<T extends Record<string, any>>({ cols, rows, onRow, rowHref, empty, loading, footer, dense }: {
  cols: Col<T>[]; rows: T[] | undefined; onRow?: (r: T) => void; rowHref?: (r: T) => string; empty?: ReactNode; loading?: boolean; footer?: ReactNode; dense?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-gray-200 text-sm">
        <thead className="bg-gray-50">
          <tr>{cols.map((c) => (
            <th key={c.key} scope="col" className={cx('whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}>{c.header}</th>
          ))}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100 bg-white">
          {loading && !rows ? (
            <tr><td colSpan={cols.length}><Spinner /></td></tr>
          ) : !rows?.length ? (
            <tr><td colSpan={cols.length}><Empty>{empty}</Empty></td></tr>
          ) : rows.map((r, i) => (
            <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={cx((onRow || rowHref) && 'cursor-pointer hover:bg-brand-50/40')}>
              {cols.map((c, ci) => {
                const content = c.render ? c.render(r) : (r[c.key] ?? '—');
                return (
                  <td key={c.key} className={cx('whitespace-nowrap px-3 text-ink', dense ? 'py-1.5' : 'py-2.5', c.align === 'right' && 'text-right tabular-nums', c.align === 'center' && 'text-center', c.className)}>
                    {rowHref && ci === 0 ? <Link href={rowHref(r)} className="font-medium text-brand-700 hover:underline">{content}</Link> : content}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {footer}
      </table>
    </div>
  );
}
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between border-t border-gray-100 px-3 py-2 text-xs text-ink-muted">
      <span>{total === 0 ? 'No results' : `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total}`}</span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
        <span>Page {page} / {pages}</span>
        <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ modal
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('w-full rounded-lg bg-white shadow-xl', wide ? 'max-w-4xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5 text-ink-faint hover:text-ink" /></button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Small prompt modal for actions that need a reason / free text. */
export function PromptModal({ open, title, label, onClose, onSubmit, confirmLabel = 'Confirm', danger, required = true }: {
  open: boolean; title: string; label: string; onClose: () => void; onSubmit: (v: string) => Promise<unknown> | void; confirmLabel?: string; danger?: boolean; required?: boolean;
}) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setV(''); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={required && !v.trim()} onClick={async () => { setBusy(true); try { await onSubmit(v.trim()); } finally { setBusy(false); } }}>{confirmLabel}</Button>
    </>}>
      <Field label={label}><Textarea autoFocus value={v} onChange={(e) => setV(e.target.value)} /></Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ stat tile
export function Stat({ label, value, sub, href, tone }: { label: string; value: ReactNode; sub?: ReactNode; href?: string; tone?: 'warn' | 'bad' }) {
  const body = (
    <div className={cx('rounded-lg border bg-white p-4 shadow-card', tone === 'bad' ? 'border-red-200' : tone === 'warn' ? 'border-amber-200' : 'border-gray-200', href && 'transition hover:border-brand-200')}>
      <div className="text-xs font-medium text-ink-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight text-ink">{value}</div>
      {sub && <div className="mt-1 text-xs text-ink-muted">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
