'use client';
import { Fragment, useMemo, useState } from 'react';
import { Plus, Printer, Trash2 } from 'lucide-react';
import { api, qs } from '@/lib/api';
import { useApi, rowsOf } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum, todayISO } from '@/lib/format';
import { ACCOUNT_TYPES, ALL_PAYMENT_METHODS } from '@/lib/constants';
import { useList } from '@/components/use-list';
import { SupplierSelect } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, Table, Tabs, cx, useAction } from '@/components/ui';

const monthStart = () => todayISO().slice(0, 8) + '01';

export default function AccountingPage() {
  const { can } = useAuth();
  const tabs = [
    can('reports.financial') && { key: 'statements', label: 'Financial statements' },
    can('accounting.view') && { key: 'journals', label: 'Journal entries' },
    can('accounting.view') && { key: 'accounts', label: 'Chart of accounts' },
    can('expense.manage') && { key: 'expenses', label: 'Expenses' },
  ].filter(Boolean) as { key: string; label: string }[];
  const [tab, setTab] = useState(tabs[0]?.key ?? 'statements');
  return (
    <>
      <PageHeader title="Accounting" subtitle="Double-entry general ledger. Sales, purchasing and inventory events post automatically." />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'statements' && <Statements />}
      {tab === 'journals' && <Journals />}
      {tab === 'accounts' && <Accounts />}
      {tab === 'expenses' && <Expenses />}
    </>
  );
}

/* ------------------------------ statements ------------------------------ */

function Statements() {
  const [report, setReport] = useState('pnl');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayISO());
  const needsRange = ['pnl', 'tax', 'gl'].includes(report);
  const needsAsOf = ['tb', 'bs'].includes(report);
  const [glCode, setGlCode] = useState('1200');
  const { data: accounts } = useApi<any[]>('/accounting/accounts');
  const path = {
    pnl: `/accounting/reports/profit-and-loss${qs({ from, to })}`,
    bs: `/accounting/reports/balance-sheet${qs({ asOf: to })}`,
    tb: `/accounting/reports/trial-balance${qs({ asOf: to })}`,
    ar: '/accounting/reports/ar-aging',
    ap: '/accounting/reports/ap-aging',
    tax: `/accounting/reports/tax-summary${qs({ from, to })}`,
    gl: `/accounting/reports/general-ledger/${encodeURIComponent(glCode)}${qs({ from, to })}`,
  }[report]!;
  const { data, error, isLoading } = useApi<any>(path);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <Field label="Statement"><Select value={report} onChange={(e) => setReport(e.target.value)} options={[
          { value: 'pnl', label: 'Profit & loss' }, { value: 'bs', label: 'Balance sheet' }, { value: 'tb', label: 'Trial balance' },
          { value: 'ar', label: 'Accounts receivable aging' }, { value: 'ap', label: 'Accounts payable aging' }, { value: 'tax', label: 'Sales tax summary' }, { value: 'gl', label: 'General ledger (account)' },
        ]} /></Field>
        {report === 'gl' && <Field label="Account"><Select value={glCode} onChange={(e) => setGlCode(e.target.value)} options={(accounts ?? []).map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))} /></Field>}
        {needsRange && <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>}
        {(needsRange || needsAsOf) && <Field label={needsAsOf ? 'As of' : 'To'}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>}
        <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Print</Button>
      </div>
      <ErrorBox error={error} />
      {isLoading || !data ? <Spinner /> : (
        <>
          {report === 'pnl' && <PnL d={data} />}
          {report === 'bs' && <BalanceSheet d={data} />}
          {report === 'tb' && <TrialBalance d={data} />}
          {report === 'ar' && <Aging rows={data} name={(r) => `${r.code} · ${r.companyName}`} buckets={[['current', 'Current'], ['d1_30', '1–30'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['d90_plus', '90+']]} href={(r) => `/admin/customers/${r.customerId}`} />}
          {report === 'ap' && <Aging rows={data} name={(r) => `${r.code} · ${r.name}`} buckets={[['current', 'Current'], ['d1_30', '1–30'], ['d31_60', '31–60'], ['d60_plus', '60+']]} href={(r) => `/admin/suppliers/${r.supplierId}`} />}
          {report === 'tax' && <TaxSummary d={data} />}
          {report === 'gl' && <GeneralLedger d={data} />}
        </>
      )}
    </Card>
  );
}

function Section({ title, rows, total, totalLabel }: { title: string; rows: any[]; total: any; totalLabel: string }) {
  return (
    <>
      <tr><td colSpan={2} className="pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</td></tr>
      {rows.length === 0 && <tr><td className="py-1 pl-4 text-ink-muted" colSpan={2}>None</td></tr>}
      {rows.map((r) => <tr key={r.code + r.name}><td className="py-1 pl-4"><span className="mr-2 font-mono text-xs text-ink-muted">{r.code}</span>{r.name}</td><td className="py-1 text-right tabular-nums">{fmt.money(r.amount)}</td></tr>)}
      <tr className="border-t border-gray-200 font-medium"><td className="py-1.5 pl-4">{totalLabel}</td><td className="py-1.5 text-right tabular-nums">{fmt.money(total)}</td></tr>
    </>
  );
}

function StatementTable({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl">
      <h3 className="text-center text-base font-semibold">{heading}</h3>
      <table className="mt-2 w-full text-sm"><tbody>{children}</tbody></table>
    </div>
  );
}

function PnL({ d }: { d: any }) {
  return (
    <StatementTable heading={`Profit & loss · ${fmt.date(d.from)} – ${fmt.date(d.to)}`}>
      <Section title="Revenue" rows={d.revenue} total={d.totalRevenue} totalLabel="Total revenue" />
      <Section title="Cost of goods sold" rows={d.cogs} total={d.totalCogs} totalLabel="Total cost of goods sold" />
      <tr className="border-t-2 border-gray-300 font-semibold"><td className="py-2">Gross profit <span className="ml-1 text-xs font-normal text-ink-muted">({fmt.pct(toNum(d.grossMarginPct))} margin)</span></td><td className="py-2 text-right tabular-nums">{fmt.money(d.grossProfit)}</td></tr>
      <Section title="Operating expenses" rows={d.expenses} total={d.totalExpenses} totalLabel="Total expenses" />
      <tr className="border-t-2 border-gray-400 text-base font-semibold"><td className="py-2">Net income</td><td className={cx('py-2 text-right tabular-nums', toNum(d.netIncome) < 0 && 'text-red-700')}>{fmt.money(d.netIncome)}</td></tr>
    </StatementTable>
  );
}

function BalanceSheet({ d }: { d: any }) {
  return (
    <>
      <StatementTable heading={`Balance sheet · as of ${fmt.date(d.asOf)}`}>
        <Section title="Assets" rows={d.assets} total={d.totalAssets} totalLabel="Total assets" />
        <Section title="Liabilities" rows={d.liabilities} total={d.totalLiabilities} totalLabel="Total liabilities" />
        <Section title="Equity" rows={d.equity} total={d.totalEquity} totalLabel="Total equity" />
        <tr className="border-t-2 border-gray-400 font-semibold"><td className="py-2">Liabilities + equity</td><td className="py-2 text-right tabular-nums">{fmt.money(toNum(d.totalLiabilities) + toNum(d.totalEquity))}</td></tr>
      </StatementTable>
      <p className={cx('mt-3 text-center text-sm', d.balanced ? 'text-emerald-700' : 'text-red-700')}>{d.balanced ? 'Balanced: assets equal liabilities plus equity.' : 'Out of balance — check the ledger integrity report.'}</p>
    </>
  );
}

function TrialBalance({ d }: { d: any }) {
  const ok = toNum(d.totalDebit).toFixed(2) === toNum(d.totalCredit).toFixed(2);
  return (
    <div className="mx-auto max-w-3xl">
      <h3 className="mb-2 text-center text-base font-semibold">Trial balance · as of {fmt.date(d.asOf)}</h3>
      <Table dense rows={d.rows} cols={[
        { key: 'code', header: 'Code', render: (r) => <span className="font-mono">{r.code}</span> }, { key: 'name', header: 'Account' }, { key: 'type', header: 'Type', render: (r) => fmt.label(r.type) },
        { key: 'debit', header: 'Debit', align: 'right', render: (r) => toNum(r.debit) ? fmt.money(r.debit) : '' }, { key: 'credit', header: 'Credit', align: 'right', render: (r) => toNum(r.credit) ? fmt.money(r.credit) : '' },
      ]} />
      <div className="mt-2 flex justify-end gap-8 border-t-2 border-gray-300 pt-2 text-sm font-semibold"><span>Debits {fmt.money(d.totalDebit)}</span><span>Credits {fmt.money(d.totalCredit)}</span><Badge status={ok ? 'BALANCED' : 'OUT_OF_BALANCE'} /></div>
    </div>
  );
}

function Aging({ rows, name, buckets, href }: { rows: any[]; name: (r: any) => string; buckets: [string, string][]; href: (r: any) => string }) {
  const totals = buckets.map(([k]) => rows.reduce((s, r) => s + toNum(r[k]), 0));
  const grand = rows.reduce((s, r) => s + toNum(r.total), 0);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        {buckets.map(([, label], i) => <div key={label} className="rounded-lg border border-gray-200 p-3"><div className="text-xs text-ink-muted">{label}{i > 0 ? ' days' : ''}</div><div className="mt-0.5 font-semibold">{fmt.money(totals[i])}</div></div>)}
        <div className="rounded-lg border border-gray-300 bg-gray-50 p-3"><div className="text-xs text-ink-muted">Total outstanding</div><div className="mt-0.5 font-semibold">{fmt.money(grand)}</div></div>
      </div>
      <Table dense rows={rows} rowHref={href} empty="Nothing outstanding." cols={[
        { key: 'name', header: 'Name', render: (r) => name(r) },
        ...buckets.map(([k, label]) => ({ key: k, header: label, align: 'right' as const, render: (r: any) => toNum(r[k]) ? fmt.money(r[k]) : '' })),
        { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-medium">{fmt.money(r.total)}</span> },
      ]} />
    </>
  );
}

function TaxSummary({ d }: { d: any }) {
  return (
    <div className="mx-auto max-w-3xl">
      <h3 className="mb-2 text-center text-base font-semibold">Sales tax · {fmt.date(d.from)} – {fmt.date(d.to)}</h3>
      <Table dense rows={d.collected} empty="No invoices in this period." cols={[
        { key: 'rate', header: 'Tax rate' }, { key: 'pct', header: 'Rate', align: 'right', render: (r) => fmt.pct(toNum(r.pct) * 100) },
        { key: 'taxableSales', header: 'Sales', align: 'right', render: (r) => fmt.money(r.taxableSales) }, { key: 'tax', header: 'Tax collected', align: 'right', render: (r) => fmt.money(r.tax) },
      ]} />
      <dl className="ml-auto mt-3 w-72 space-y-1 text-sm">
        <div className="flex justify-between"><dt>Total collected</dt><dd className="tabular-nums">{fmt.money(d.totalCollected)}</dd></div>
        <div className="flex justify-between"><dt>Reversed on credit notes</dt><dd className="tabular-nums">−{fmt.money(d.reversedOnCredits)}</dd></div>
        <div className="flex justify-between border-t border-gray-300 pt-1 font-semibold"><dt>Net payable</dt><dd className="tabular-nums">{fmt.money(d.netPayable)}</dd></div>
      </dl>
    </div>
  );
}

function GeneralLedger({ d }: { d: any }) {
  const debitNormal = ['ASSET', 'EXPENSE', 'COST_OF_GOODS_SOLD'].includes(d.account.type);
  let bal = 0;
  const rows = d.lines.map((l: any) => { bal += (toNum(l.debit) - toNum(l.credit)) * (debitNormal ? 1 : -1); return { ...l, balance: bal }; });
  return (
    <>
      <h3 className="mb-2 text-base font-semibold">{d.account.code} · {d.account.name} <span className="text-sm font-normal text-ink-muted">({fmt.label(d.account.type)}; balance shown as period movement)</span></h3>
      <Table dense rows={rows} empty="No activity in this period." cols={[
        { key: 'date', header: 'Date', render: (l) => fmt.date(l.journalEntry.entryDate) }, { key: 'num', header: 'Entry', render: (l) => <span className="font-mono">{l.journalEntry.number}</span> },
        { key: 'src', header: 'Source', render: (l) => fmt.label(l.journalEntry.sourceType) }, { key: 'memo', header: 'Memo', render: (l) => l.description || l.journalEntry.memo },
        { key: 'debit', header: 'Debit', align: 'right', render: (l) => toNum(l.debit) ? fmt.money(l.debit) : '' }, { key: 'credit', header: 'Credit', align: 'right', render: (l) => toNum(l.credit) ? fmt.money(l.credit) : '' },
        { key: 'balance', header: 'Running', align: 'right', render: (l) => fmt.money(l.balance) },
      ]} />
    </>
  );
}

/* ------------------------------ journals ------------------------------ */

function Journals() {
  const { can } = useAuth();
  const list = useList('/accounting/journals', { sourceType: '', from: '', to: '' }, 25);
  const [open, setOpen] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const { busy, run } = useAction();
  return (
    <Card pad={false} title="Journal entries" actions={can('accounting.manage') && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setManual(true)}>Manual journal</Button>}>
      <div className="flex flex-wrap gap-3 border-b border-gray-100 px-4 py-3">
        <Select value={list.filters.sourceType} onChange={(e) => list.set('sourceType', e.target.value)} placeholder="All sources" options={['MANUAL', 'SALES_INVOICE', 'SHIPMENT', 'PAYMENT', 'PAYMENT_ALLOCATION', 'CREDIT_NOTE', 'CREDIT_APPLICATION', 'REFUND', 'SALES_RETURN', 'GOODS_RECEIPT', 'SUPPLIER_INVOICE', 'SUPPLIER_PAYMENT', 'PURCHASE_RETURN', 'STOCK_ADJUSTMENT', 'EXPENSE'].map((v) => ({ value: v, label: fmt.label(v) }))} />
        <Input type="date" value={list.filters.from} onChange={(e) => list.set('from', e.target.value)} />
        <Input type="date" value={list.filters.to} onChange={(e) => list.set('to', e.target.value)} />
      </div>
      {list.isLoading ? <Spinner /> : (
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-4 py-2">Entry</th><th className="px-4 py-2">Date</th><th className="px-4 py-2">Source</th><th className="px-4 py-2">Memo</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2" /></tr></thead>
          <tbody>
            {list.rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-ink-muted">No journal entries.</td></tr>}
            {list.rows.map((j: any) => (
              <Fragment key={j.id}>
                <tr className="cursor-pointer border-t border-gray-100 hover:bg-gray-50" onClick={() => setOpen(open === j.id ? null : j.id)}>
                  <td className="px-4 py-2 font-mono">{j.number}{j.reversalOfId && <span className="ml-2 text-xs text-ink-muted">reversal</span>}</td>
                  <td className="px-4 py-2">{fmt.date(j.entryDate)}</td><td className="px-4 py-2">{fmt.label(j.sourceType)}</td>
                  <td className="max-w-md truncate px-4 py-2">{j.memo}</td><td className="px-4 py-2 text-right tabular-nums">{fmt.money(j.totalDebit)}</td>
                  <td className="px-4 py-2 text-right">{can('accounting.manage') && j.sourceType === 'MANUAL' && !j.reversalOfId && (
                    <Button size="sm" variant="ghost" loading={busy === j.id} onClick={(e) => { e.stopPropagation(); if (confirm(`Post a reversing entry for ${j.number}?`)) run(j.id, async () => { await api.post(`/accounting/journals/${j.id}/reverse`, {}); await list.mutate(); }, 'Reversal posted'); }}>Reverse</Button>
                  )}</td>
                </tr>
                {open === j.id && (
                  <tr className="bg-gray-50/60"><td colSpan={6} className="px-8 pb-3">
                    <table className="w-full text-xs"><tbody>
                      {j.lines.map((l: any) => <tr key={l.id}><td className="py-1 font-mono">{l.account.code}</td><td className={cx('py-1', toNum(l.credit) > 0 && 'pl-6')}>{l.account.name}{l.description && <span className="text-ink-muted"> — {l.description}</span>}</td><td className="py-1 text-right tabular-nums">{toNum(l.debit) ? fmt.money(l.debit) : ''}</td><td className="py-1 text-right tabular-nums">{toNum(l.credit) ? fmt.money(l.credit) : ''}</td></tr>)}
                    </tbody></table>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      <Pagination page={list.page} pageSize={25} total={list.total} onPage={list.setPage} />
      {manual && <ManualJournal onClose={() => setManual(false)} onDone={() => { setManual(false); list.mutate(); }} />}
    </Card>
  );
}

function ManualJournal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { data: accounts } = useApi<any[]>('/accounting/accounts');
  const blank = () => ({ accountId: '', debit: '', credit: '', description: '' });
  const [date, setDate] = useState(todayISO());
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState([blank(), blank()]);
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const dr = lines.reduce((s, l) => s + toNum(l.debit), 0), cr = lines.reduce((s, l) => s + toNum(l.credit), 0);
  const balanced = dr > 0 && Math.abs(dr - cr) < 0.005;
  const valid = balanced && memo && lines.every((l) => !(toNum(l.debit) || toNum(l.credit)) || l.accountId);
  const upd = (i: number, k: string, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'debit' && v ? { credit: '' } : {}), ...(k === 'credit' && v ? { debit: '' } : {}) } : l)));
  const opts = (accounts ?? []).filter((a) => a.isActive).map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
  const save = async () => {
    setErr(null); setSaving(true);
    try {
      await api.post('/accounting/journals', { date, memo, lines: lines.filter((l) => l.accountId && (toNum(l.debit) || toNum(l.credit))).map((l) => ({ accountId: l.accountId, debit: l.debit || undefined, credit: l.credit || undefined, description: l.description || undefined })) });
      onDone();
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open wide title="Manual journal entry" onClose={onClose} footer={<><span className={cx('mr-auto text-sm', balanced ? 'text-emerald-700' : 'text-ink-muted')}>Debits {fmt.money(dr)} · Credits {fmt.money(cr)}{!balanced && dr + cr > 0 && ` · off by ${fmt.money(Math.abs(dr - cr))}`}</span><Button disabled={!valid} loading={saving} onClick={save}>Post entry</Button></>}>
      <ErrorBox error={err} />
      <div className="mb-3 grid grid-cols-3 gap-3">
        <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Memo" required className="col-span-2"><Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="e.g. Owner capital contribution" /></Field>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-ink-muted"><tr><th className="pb-1">Account</th><th className="pb-1">Description</th><th className="w-28 pb-1 text-right">Debit</th><th className="w-28 pb-1 text-right">Credit</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}>
            <td className="py-1 pr-2"><Select value={l.accountId} onChange={(e) => upd(i, 'accountId', e.target.value)} placeholder="Select account" options={opts} /></td>
            <td className="py-1 pr-2"><Input value={l.description} onChange={(e) => upd(i, 'description', e.target.value)} /></td>
            <td className="py-1 pr-2"><Input className="text-right" inputMode="decimal" value={l.debit} onChange={(e) => upd(i, 'debit', e.target.value)} /></td>
            <td className="py-1 pr-2"><Input className="text-right" inputMode="decimal" value={l.credit} onChange={(e) => upd(i, 'credit', e.target.value)} /></td>
            <td>{lines.length > 2 && <button aria-label="Remove line" className="p-1 text-ink-muted hover:text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <Button className="mt-2" size="sm" variant="ghost" icon={<Plus className="h-3 w-3" />} onClick={() => setLines([...lines, blank()])}>Add line</Button>
      <p className="mt-3 text-xs text-ink-muted">Posted entries cannot be edited or deleted. Correct mistakes with a reversing entry.</p>
    </Modal>
  );
}

/* ------------------------------ accounts ------------------------------ */

function Accounts() {
  const { can } = useAuth();
  const { data, mutate, isLoading } = useApi<any[]>('/accounting/accounts');
  const [f, setF] = useState<any>(null);
  const { busy, run } = useAction();
  const grouped = useMemo(() => ACCOUNT_TYPES.map((t) => ({ t, rows: (data ?? []).filter((a) => a.type === t) })).filter((g) => g.rows.length), [data]);
  return (
    <Card pad={false} title="Chart of accounts" actions={can('accounting.manage') && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setF({ code: '', name: '', type: 'EXPENSE', subtype: '' })}>New account</Button>}>
      {isLoading ? <Spinner /> : grouped.map((g) => (
        <div key={g.t}>
          <div className="bg-gray-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">{fmt.label(g.t)}</div>
          <Table dense rows={g.rows} cols={[
            { key: 'code', header: 'Code', render: (a) => <span className="font-mono">{a.code}</span> }, { key: 'name', header: 'Name' },
            { key: 'subtype', header: 'Subtype', render: (a) => a.subtype ? fmt.label(a.subtype) : '' },
            { key: 'systemKey', header: 'Used by posting rules', render: (a) => a.systemKey ? <span className="font-mono text-xs">{a.systemKey}</span> : '' },
            { key: 'isActive', header: '', render: (a) => !a.isActive && <Badge status="INACTIVE" /> },
          ]} />
        </div>
      ))}
      <Modal open={!!f} title="New account" onClose={() => setF(null)} footer={<Button disabled={!f?.code || !f?.name} loading={busy === 'a'} onClick={() => run('a', async () => { await api.post('/accounting/accounts', { code: f.code, name: f.name, type: f.type, subtype: f.subtype || undefined }); setF(null); await mutate(); }, 'Account created')}>Create</Button>}>
        {f && <div className="grid grid-cols-2 gap-3">
          <Field label="Code" required><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="e.g. 6150" /></Field>
          <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} options={ACCOUNT_TYPES.map((t) => ({ value: t, label: fmt.label(t) }))} /></Field>
          <Field label="Name" required className="col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Subtype" hint="Use BANK for accounts that money can be paid from" className="col-span-2"><Input value={f.subtype} onChange={(e) => setF({ ...f, subtype: e.target.value.toUpperCase() })} /></Field>
        </div>}
      </Modal>
    </Card>
  );
}

/* ------------------------------ expenses ------------------------------ */

function Expenses() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayISO());
  const { data, mutate, isLoading } = useApi<any[]>(`/accounting/expenses${qs({ from, to })}`);
  const [open, setOpen] = useState(false);
  const total = rowsOf(data).reduce((s: number, e: any) => s + toNum(e.amount) + toNum(e.taxAmount), 0);
  return (
    <Card pad={false} title="Expenses" actions={<Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setOpen(true)}>Record expense</Button>}>
      <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-4 py-3">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <span className="ml-auto text-sm text-ink-muted">Total {fmt.money(total)}</span>
      </div>
      <Table loading={isLoading} rows={data} empty="No expenses in this period." cols={[
        { key: 'number', header: 'Number', render: (e) => <span className="font-mono">{e.number}</span> }, { key: 'expenseDate', header: 'Date', render: (e) => fmt.date(e.expenseDate) },
        { key: 'description', header: 'Description', render: (e) => <>{e.description}{e.isFreight && <span className="ml-2 rounded bg-gray-100 px-1.5 text-xs">freight</span>}</> },
        { key: 'account', header: 'Account', render: (e) => `${e.account.code} · ${e.account.name}` }, { key: 'supplier', header: 'Supplier', render: (e) => e.supplier?.name ?? '' },
        { key: 'amount', header: 'Amount', align: 'right', render: (e) => fmt.money(toNum(e.amount) + toNum(e.taxAmount)) }, { key: 'status', header: 'Status', render: (e) => <Badge status={e.status} /> },
      ]} />
      {open && <ExpenseModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); mutate(); }} />}
    </Card>
  );
}

function ExpenseModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { data: accounts } = useApi<any[]>('/accounting/accounts');
  const { data: cats } = useApi<any[]>('/accounting/expense-categories');
  const [f, setF] = useState<any>({ expenseDate: todayISO(), description: '', amount: '', taxAmount: '', accountId: '', categoryId: '', paidFromAccountId: '', supplierId: '', method: 'BANK_TRANSFER', reference: '', isFreight: false });
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const acc = accounts ?? [];
  const expenseAccts = acc.filter((a) => a.isActive && ['EXPENSE', 'COST_OF_GOODS_SOLD'].includes(a.type));
  const bankAccts = acc.filter((a) => a.isActive && a.type === 'ASSET' && ['BANK', 'CASH'].includes(a.subtype));
  const onAccount = !f.paidFromAccountId;
  const save = async () => {
    setErr(null); setSaving(true);
    try {
      const body: any = { ...f };
      for (const k of Object.keys(body)) if (body[k] === '') delete body[k];
      if (onAccount) delete body.method;
      await api.post('/accounting/expenses', body);
      onDone();
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open title="Record expense" onClose={onClose} footer={<Button disabled={!f.description || !f.amount || !f.accountId || (onAccount && !f.supplierId)} loading={saving} onClick={save}>Save & post</Button>}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date"><Input type="date" value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} /></Field>
        <Field label="Category"><Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })} placeholder="None" options={(cats ?? []).map((c) => ({ value: c.id, label: c.name }))} /></Field>
        <Field label="Description" required className="col-span-2"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Amount (before tax)" required><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Tax"><Input inputMode="decimal" value={f.taxAmount} onChange={(e) => setF({ ...f, taxAmount: e.target.value })} /></Field>
        <Field label="Expense account" required className="col-span-2"><Select value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} placeholder="Select account" options={expenseAccts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))} /></Field>
        <Field label="Paid from" className="col-span-2"><Select value={f.paidFromAccountId} onChange={(e) => setF({ ...f, paidFromAccountId: e.target.value })} placeholder="Not paid yet (owed to supplier)" options={bankAccts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))} /></Field>
        <Field label={onAccount ? 'Supplier (required when unpaid)' : 'Supplier'} className="col-span-2"><SupplierSelect value={f.supplierId} onChange={(v) => setF({ ...f, supplierId: v })} /></Field>
        {!onAccount && <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={ALL_PAYMENT_METHODS.filter((m) => !['CUSTOMER_CREDIT', 'ONLINE_GATEWAY'].includes(m)).map((m) => ({ value: m, label: fmt.label(m) }))} /></Field>}
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <div className="col-span-2"><Checkbox checked={f.isFreight} onChange={(v) => setF({ ...f, isFreight: v })} label="This is inbound freight not tied to a receipt (expensed, not capitalized)" /></div>
      </div>
    </Modal>
  );
}
