'use client';
import { Fragment, useState } from 'react';
import { fmt } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Card, Input, PageHeader, Pagination, Select, Spinner, Tabs, cx } from '@/components/ui';

export default function AuditPage() {
  const [tab, setTab] = useState('audit');
  return (
    <>
      <PageHeader title="Audit log" subtitle="Who changed what, and when. Entries cannot be edited or deleted." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'audit', label: 'Changes' }, { key: 'logins', label: 'Sign-ins' }]} />
      {tab === 'audit' ? <Changes /> : <Logins />}
    </>
  );
}

const ENTITIES = ['SalesOrder', 'SalesInvoice', 'Payment', 'Customer', 'CustomerPrice', 'Product', 'StockAdjustment', 'PurchaseOrder', 'GoodsReceipt', 'SupplierInvoice', 'JournalEntry', 'Expense', 'User', 'Role', 'CompanySettings'];

function Changes() {
  const list = useList('/admin/audit-logs', { entityType: '', action: '' }, 50);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card pad={false}>
      <div className="flex flex-wrap gap-3 border-b border-gray-100 px-4 py-3">
        <Select value={list.filters.entityType} onChange={(e) => list.set('entityType', e.target.value)} placeholder="All record types" options={ENTITIES.map((e) => ({ value: e, label: fmt.label(e.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()) }))} />
        <Input value={list.filters.action} onChange={(e) => list.set('action', e.target.value)} placeholder="Action starts with… e.g. price" />
      </div>
      {list.isLoading ? <Spinner /> : (
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">User</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Record</th><th className="px-4 py-2">IP</th></tr></thead>
          <tbody>
            {list.rows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-muted">No entries.</td></tr>}
            {list.rows.map((a: any) => (
              <Fragment key={a.id}>
                <tr className={cx('border-t border-gray-100', (a.before || a.after) && 'cursor-pointer hover:bg-gray-50')} onClick={() => (a.before || a.after) && setOpen(open === a.id ? null : a.id)}>
                  <td className="whitespace-nowrap px-4 py-2">{fmt.dateTime(a.createdAt)}</td>
                  <td className="px-4 py-2">{a.user ? `${a.user.firstName} ${a.user.lastName}` : <span className="text-ink-muted">System</span>}</td>
                  <td className="px-4 py-2 font-mono text-xs">{a.action}</td>
                  <td className="px-4 py-2">{a.entityType}{a.entityId && <span className="ml-1 font-mono text-xs text-ink-muted">{String(a.entityId).slice(0, 8)}</span>}</td>
                  <td className="px-4 py-2 text-xs text-ink-muted">{a.ipAddress ?? ''}</td>
                </tr>
                {open === a.id && (
                  <tr><td colSpan={5} className="bg-gray-50 px-4 py-3"><Diff before={a.before} after={a.after} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      <Pagination page={list.page} pageSize={50} total={list.total} onPage={list.setPage} />
    </Card>
  );
}

function Diff({ before, after }: { before: any; after: any }) {
  const isObj = (v: any) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(before) || !isObj(after)) return <div className="grid gap-3 md:grid-cols-2"><Json label="Before" v={before} /><Json label="After" v={after} /></div>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]) && !['updatedAt', 'passwordHash'].includes(k));
  if (!keys.length) return <p className="text-xs text-ink-muted">No field changes recorded.</p>;
  return (
    <table className="text-xs"><thead className="text-left text-ink-muted"><tr><th className="pr-6">Field</th><th className="pr-6">Before</th><th>After</th></tr></thead>
      <tbody>{keys.map((k) => <tr key={k}><td className="pr-6 font-mono">{k}</td><td className="pr-6 text-red-700">{show(before[k])}</td><td className="text-emerald-700">{show(after[k])}</td></tr>)}</tbody></table>
  );
}
const show = (v: any) => (v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function Json({ label, v }: { label: string; v: any }) {
  return <div><div className="mb-1 text-xs font-semibold text-ink-muted">{label}</div><pre className="max-h-64 overflow-auto rounded bg-white p-2 text-xs">{v == null ? '—' : JSON.stringify(v, null, 2)}</pre></div>;
}

function Logins() {
  const list = useList('/admin/login-history', {}, 50);
  return (
    <Card pad={false}>
      {list.isLoading ? <Spinner /> : (
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Email</th><th className="px-4 py-2">Result</th><th className="px-4 py-2">IP</th><th className="px-4 py-2">Browser</th></tr></thead>
          <tbody>{list.rows.map((l: any) => (
            <tr key={l.id} className="border-t border-gray-100">
              <td className="whitespace-nowrap px-4 py-2">{fmt.dateTime(l.createdAt)}</td><td className="px-4 py-2">{l.email}</td>
              <td className="px-4 py-2"><Badge status={l.success ? 'SUCCESS' : 'FAILED'} />{l.reason && <span className="ml-2 text-xs text-ink-muted">{fmt.label(l.reason)}</span>}</td>
              <td className="px-4 py-2 text-xs">{l.ipAddress ?? ''}</td><td className="max-w-xs truncate px-4 py-2 text-xs text-ink-muted" title={l.userAgent}>{l.userAgent ?? ''}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <Pagination page={list.page} pageSize={50} total={list.total || (list.rows.length === 50 ? (list.page + 1) * 50 : list.page * 50)} onPage={list.setPage} />
    </Card>
  );
}
