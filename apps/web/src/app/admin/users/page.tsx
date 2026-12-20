'use client';
import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt, toNum } from '@/lib/format';
import { useList } from '@/components/use-list';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Modal, PageHeader, Pagination, SearchInput, Select, Table, Tabs, useAction } from '@/components/ui';

export default function UsersPage() {
  const { can } = useAuth();
  const tabs = [can('user.manage') && { key: 'staff', label: 'Staff' }, can('user.manage') && { key: 'customers', label: 'Customer logins' }, can('role.manage') && { key: 'roles', label: 'Roles & permissions' }].filter(Boolean) as any[];
  const [tab, setTab] = useState(tabs[0]?.key ?? 'staff');
  return (
    <>
      <PageHeader title="Users & roles" subtitle="Staff accounts, their roles and approval limits. Every change is written to the audit log." />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'staff' && <UsersTab type="EMPLOYEE" />}
      {tab === 'customers' && <UsersTab type="CUSTOMER" />}
      {tab === 'roles' && <RolesTab />}
    </>
  );
}

function UsersTab({ type }: { type: 'EMPLOYEE' | 'CUSTOMER' }) {
  const { user: me, can } = useAuth();
  const list = useList('/admin/users', { type, search: '' }, 25);
  const { data: roles } = useApi<any[]>(can('role.manage') ? '/admin/roles' : null);
  const [edit, setEdit] = useState<any>(null);
  const [create, setCreate] = useState(false);
  const staffRoles = (roles ?? []).filter((r) => r.key !== 'CUSTOMER');
  const roleOptions = staffRoles.length ? staffRoles.map((r) => ({ key: r.key, name: r.name })) : FALLBACK_ROLES;
  return (
    <Card pad={false} title={type === 'EMPLOYEE' ? 'Staff' : 'Customer logins'} actions={type === 'EMPLOYEE' && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setCreate(true)}>Add employee</Button>}>
      <div className="border-b border-gray-100 px-4 py-3"><SearchInput value={list.filters.search} onChange={(v) => list.set('search', v)} placeholder="Search email or last name" /></div>
      <Table loading={list.isLoading} rows={list.rows} empty="No users." cols={[
        { key: 'name', header: 'Name', render: (u) => <div><div className="font-medium">{u.firstName} {u.lastName}{u.id === me?.id && <span className="ml-1 text-xs text-ink-muted">(you)</span>}</div><div className="text-xs text-ink-muted">{u.email}</div></div> },
        type === 'EMPLOYEE'
          ? { key: 'job', header: 'Job title', render: (u) => <>{u.employee?.jobTitle ?? ''}{u.employee?.isDriver && <span className="ml-2 rounded bg-gray-100 px-1.5 text-xs">driver</span>}</> }
          : { key: 'co', header: 'Company', render: (u) => u.customer?.companyName ?? '' },
        { key: 'roles', header: 'Roles', render: (u) => u.roles.map((r: any) => r.role.name).join(', ') },
        ...(type === 'EMPLOYEE' ? [{ key: 'limits', header: 'Limits', render: (u: any) => <span className="text-xs text-ink-muted">{[u.employee?.poApprovalLimit != null && `PO ≤ ${fmt.money(u.employee.poApprovalLimit)}`, u.employee?.priceOverrideMaxPct != null && `price override ≤ ${fmt.pct(toNum(u.employee.priceOverrideMaxPct))}`].filter(Boolean).join(' · ')}</span> }] : []),
        { key: 'lastLoginAt', header: 'Last login', render: (u) => u.lastLoginAt ? fmt.dateTime(u.lastLoginAt) : 'Never' },
        { key: 'status', header: 'Status', render: (u) => <Badge status={u.status} /> },
        { key: 'x', header: '', render: (u) => <Button size="sm" variant="ghost" onClick={() => setEdit(u)}>Edit</Button> },
      ]} />
      <Pagination page={list.page} pageSize={25} total={list.total} onPage={list.setPage} />
      {edit && <EditUser u={edit} roles={type === 'EMPLOYEE' ? roleOptions : [{ key: 'CUSTOMER', name: 'Customer' }]} onClose={() => setEdit(null)} onDone={() => { setEdit(null); list.mutate(); }} />}
      {create && <CreateEmployee roles={roleOptions} onClose={() => setCreate(false)} onDone={() => { setCreate(false); list.mutate(); }} />}
    </Card>
  );
}

const FALLBACK_ROLES = ['BUSINESS_OWNER', 'OPERATIONS_MANAGER', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER', 'WAREHOUSE_STAFF', 'PURCHASING_MANAGER', 'ACCOUNTANT'].map((k) => ({ key: k, name: fmt.label(k) }));

function RolePicker({ roles, value, onChange }: { roles: { key: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {roles.map((r) => <Checkbox key={r.key} checked={value.includes(r.key)} label={r.name} onChange={(c) => onChange(c ? [...value, r.key] : value.filter((k) => k !== r.key))} />)}
    </div>
  );
}

function EditUser({ u, roles, onClose, onDone }: { u: any; roles: { key: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const emp = u.employee;
  const [f, setF] = useState({ status: u.status, roles: u.roles.map((r: any) => r.role.key) as string[], jobTitle: emp?.jobTitle ?? '', isDriver: !!emp?.isDriver, poApprovalLimit: emp?.poApprovalLimit ?? '', priceOverrideMaxPct: emp?.priceOverrideMaxPct ?? '' });
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setErr(null); setSaving(true);
    try {
      const body: any = { status: f.status, roles: f.roles };
      if (emp) Object.assign(body, { jobTitle: f.jobTitle || undefined, isDriver: f.isDriver, poApprovalLimit: f.poApprovalLimit === '' ? null : String(f.poApprovalLimit), priceOverrideMaxPct: f.priceOverrideMaxPct === '' ? null : String(f.priceOverrideMaxPct) });
      await api.patch(`/admin/users/${u.id}`, body);
      onDone();
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open title={`${u.firstName} ${u.lastName}`} onClose={onClose} footer={<Button disabled={!f.roles.length} loading={saving} onClick={save}>Save</Button>}>
      <ErrorBox error={err} />
      <div className="space-y-4">
        <Field label="Status" hint="Suspending or disabling signs the user out everywhere."><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={['ACTIVE', 'SUSPENDED', 'DISABLED'].map((s) => ({ value: s, label: fmt.label(s) }))} /></Field>
        <Field label="Roles"><RolePicker roles={roles} value={f.roles} onChange={(v) => setF({ ...f, roles: v })} /></Field>
        {emp && <div className="grid grid-cols-2 gap-3">
          <Field label="Job title"><Input value={f.jobTitle} onChange={(e) => setF({ ...f, jobTitle: e.target.value })} /></Field>
          <div className="flex items-end pb-2"><Checkbox checked={f.isDriver} onChange={(v) => setF({ ...f, isDriver: v })} label="Delivery driver" /></div>
          <Field label="PO approval limit ($)" hint="Blank = cannot approve POs"><Input inputMode="decimal" value={f.poApprovalLimit} onChange={(e) => setF({ ...f, poApprovalLimit: e.target.value })} /></Field>
          <Field label="Max price override (%)" hint="Blank = every override needs approval"><Input inputMode="decimal" value={f.priceOverrideMaxPct} onChange={(e) => setF({ ...f, priceOverrideMaxPct: e.target.value })} /></Field>
        </div>}
      </div>
    </Modal>
  );
}

function CreateEmployee({ roles, onClose, onDone }: { roles: { key: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ email: '', firstName: '', lastName: '', phone: '', password: '', employeeCode: '', jobTitle: '', department: '', isDriver: false, poApprovalLimit: '', priceOverrideMaxPct: '', roles: [] as string[] });
  const [err, setErr] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null); setSaving(true);
    try {
      const body: any = { ...f };
      for (const k of ['phone', 'jobTitle', 'department', 'poApprovalLimit', 'priceOverrideMaxPct']) if (body[k] === '') delete body[k];
      await api.post('/admin/employees', body);
      onDone();
    } catch (e) { setErr(e); } finally { setSaving(false); }
  };
  return (
    <Modal open wide title="Add employee" onClose={onClose} footer={<Button disabled={!f.email || !f.firstName || !f.lastName || f.password.length < 10 || !f.employeeCode || !f.roles.length} loading={saving} onClick={save}>Create account</Button>}>
      <ErrorBox error={err} />
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="First name" required><Input value={f.firstName} onChange={set('firstName')} /></Field>
        <Field label="Last name" required><Input value={f.lastName} onChange={set('lastName')} /></Field>
        <Field label="Employee code" required><Input value={f.employeeCode} onChange={set('employeeCode')} placeholder="E0010" /></Field>
        <Field label="Email" required><Input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Temporary password" required hint="At least 10 characters with letters and numbers"><Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} /></Field>
        <Field label="Job title"><Input value={f.jobTitle} onChange={set('jobTitle')} /></Field>
        <Field label="Department"><Input value={f.department} onChange={set('department')} /></Field>
        <div className="flex items-end pb-2"><Checkbox checked={f.isDriver} onChange={(v) => setF({ ...f, isDriver: v })} label="Delivery driver" /></div>
        <Field label="PO approval limit ($)"><Input inputMode="decimal" value={f.poApprovalLimit} onChange={set('poApprovalLimit')} /></Field>
        <Field label="Max price override (%)"><Input inputMode="decimal" value={f.priceOverrideMaxPct} onChange={set('priceOverrideMaxPct')} /></Field>
      </div>
      <div className="mt-4"><Field label="Roles" required><RolePicker roles={roles} value={f.roles} onChange={(v) => setF({ ...f, roles: v })} /></Field></div>
    </Modal>
  );
}

function RolesTab() {
  const { data: roles, mutate, isLoading } = useApi<any[]>('/admin/roles');
  const { data: perms } = useApi<any[]>('/admin/permissions');
  const [sel, setSel] = useState<any>(null);
  const { busy, run } = useAction();
  const modules = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of perms ?? []) m.set(p.module, [...(m.get(p.module) ?? []), p]);
    return [...m.entries()];
  }, [perms]);
  const open = (r?: any) => setSel(r ? { key: r.key, name: r.name, description: r.description ?? '', permissions: r.permissions.map((p: any) => p.permission.key), isNew: false, locked: r.key === 'SUPER_ADMIN' } : { key: '', name: '', description: '', permissions: [], isNew: true, locked: false });
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <Card pad={false} title="Roles" actions={<Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => open()}>New role</Button>}>
        <Table loading={isLoading} rows={roles} cols={[
          { key: 'name', header: 'Role', render: (r) => <button className="text-left font-medium text-brand-700 hover:underline" onClick={() => open(r)}>{r.name}</button> },
          { key: 'n', header: 'Users', align: 'right', render: (r) => r._count?.users ?? 0 }, { key: 'p', header: 'Perms', align: 'right', render: (r) => r.permissions.length },
        ]} />
      </Card>
      {sel ? (
        <Card title={sel.isNew ? 'New role' : sel.name} actions={!sel.locked && <Button size="sm" disabled={!sel.key || !sel.name} loading={busy === 'r'} onClick={() => run('r', async () => { await api.post('/admin/roles', { key: sel.key, name: sel.name, description: sel.description || undefined, permissions: sel.permissions }); await mutate(); setSel({ ...sel, isNew: false }); }, 'Role saved')}>Save role</Button>}>
          {sel.locked && <p className="mb-3 rounded-md bg-amber-50 p-2 text-sm text-amber-800">Super Admin always has every permission and cannot be edited.</p>}
          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <Field label="Key"><Input value={sel.key} disabled={!sel.isNew} onChange={(e) => setSel({ ...sel, key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} /></Field>
            <Field label="Name"><Input value={sel.name} disabled={sel.locked} onChange={(e) => setSel({ ...sel, name: e.target.value })} /></Field>
            <Field label="Description"><Input value={sel.description} disabled={sel.locked} onChange={(e) => setSel({ ...sel, description: e.target.value })} /></Field>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {modules.map(([mod, ps]) => {
              const all = ps.every((p) => sel.permissions.includes(p.key));
              return (
                <div key={mod} className="rounded-lg border border-gray-200 p-3">
                  <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">{fmt.label(mod)}</span>
                    {!sel.locked && <button className="text-xs text-brand-700" onClick={() => setSel({ ...sel, permissions: all ? sel.permissions.filter((k: string) => !ps.some((p) => p.key === k)) : [...new Set([...sel.permissions, ...ps.map((p) => p.key)])] })}>{all ? 'Clear' : 'All'}</button>}
                  </div>
                  <div className="space-y-1">{ps.map((p) => (
                    <Checkbox key={p.key} disabled={sel.locked} checked={sel.locked || sel.permissions.includes(p.key)} onChange={(c) => setSel({ ...sel, permissions: c ? [...sel.permissions, p.key] : sel.permissions.filter((k: string) => k !== p.key) })}
                      label={<span title={p.key}>{p.description ?? p.key}</span>} />
                  ))}</div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-ink-muted">You can only grant permissions you hold yourself. Changes take effect on the user’s next request.</p>
        </Card>
      ) : <Card><p className="text-sm text-ink-muted">Select a role to view or change its permissions.</p></Card>}
    </div>
  );
}
