'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { fmt } from '@/lib/format';
import { PickedVariant, VariantPicker } from '@/components/pickers';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, KV, LinkButton, Modal, PageHeader, Spinner, Table } from '@/components/ui';
import { SupplierFields, supplierFrom, supplierPayload } from '../supplier-form';

export default function SupplierDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: s, error, mutate } = useApi<any>(`/suppliers/${id}`);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [prod, setProd] = useState<{ v: PickedVariant | null; unitCost: string; supplierSku: string; minOrderQty: string; leadTimeDays: string; isPreferred: boolean } | null>(null);
  const [err, setErr] = useState<any>(null);
  if (error) return <ErrorBox error={error} />;
  if (!s) return <Spinner />;
  return (
    <>
      <PageHeader back="/admin/suppliers" title={<span className="flex items-center gap-3">{s.name} <Badge status={s.isActive ? 'ACTIVE' : 'INACTIVE'} /></span>} subtitle={`${s.code} · ${fmt.label(s.paymentTerms)} · lead time ${s.leadTimeDays ?? '—'} days`}
        actions={<>
          {can('po.create') && <LinkButton variant="primary" href={`/admin/purchase-orders/new?supplierId=${id}`}>New purchase order</LinkButton>}
          {can('supplier.manage') && <Button variant="secondary" onClick={() => setEdit(supplierFrom(s))}>Edit</Button>}
          {can('supplier.manage') && <Button variant="ghost" onClick={async () => { await api.patch(`/suppliers/${id}`, { isActive: !s.isActive }); mutate(); }}>{s.isActive ? 'Deactivate' : 'Activate'}</Button>}
        </>} />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Supplier price list" pad={false} actions={can('supplier.manage') && <Button size="sm" icon={<Plus className="h-3 w-3" />} onClick={() => setProd({ v: null, unitCost: '', supplierSku: '', minOrderQty: '', leadTimeDays: '', isPreferred: true })}>Add product</Button>}>
            <Table dense rows={s.products} empty="No products linked yet." cols={[
              { key: 'sku', header: 'Our SKU', render: (p: any) => <span className="font-mono">{p.variant?.sku}</span> }, { key: 'name', header: 'Product', render: (p: any) => p.variant?.product?.name },
              { key: 'supplierSku', header: 'Supplier SKU', render: (p: any) => p.supplierSku ?? '—' }, { key: 'unitCost', header: 'Cost / base unit', align: 'right', render: (p: any) => fmt.price(p.unitCost) },
              { key: 'minOrderQty', header: 'MOQ', align: 'right', render: (p: any) => p.minOrderQty ? fmt.qty(p.minOrderQty) : '—' }, { key: 'isPreferred', header: 'Preferred', render: (p: any) => (p.isPreferred ? 'Yes' : '') },
            ]} />
          </Card>
          <Card title="Purchase orders" pad={false}>
            <Table dense rows={s.purchaseOrders} empty="No purchase orders." rowHref={(p: any) => `/admin/purchase-orders/${p.id}`} cols={[
              { key: 'number', header: 'PO' }, { key: 'orderDate', header: 'Date', render: (p: any) => fmt.date(p.orderDate) }, { key: 'status', header: 'Status', render: (p: any) => <Badge status={p.status} /> },
              { key: 'total', header: 'Total', align: 'right', render: (p: any) => fmt.money(p.total) },
            ]} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Contact"><KV cols={1} items={[['Contact', s.contactName], ['Email', s.email], ['Phone', s.phone], ['Website', s.website], ['Address', [s.addressLine1, s.addressLine2, [s.city, s.state, s.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'], ['Tax ID', s.taxId], ['Notes', s.notes]]} /></Card>
          <Card title={`Open bills · ${fmt.money(s.apBalance)} owed`} pad={false}>
            <Table dense rows={s.invoices} empty="Nothing owed." cols={[{ key: 'supplierInvoiceNo', header: 'Bill' }, { key: 'dueDate', header: 'Due', render: (b: any) => fmt.date(b.dueDate) }, { key: 'balanceDue', header: 'Balance', align: 'right', render: (b: any) => fmt.money(b.balanceDue) }]} />
          </Card>
        </div>
      </div>
      <Modal open={!!edit} wide title="Edit supplier" onClose={() => setEdit(null)} footer={<Button onClick={async () => { setErr(null); try { await api.patch(`/suppliers/${id}`, supplierPayload(edit!)); setEdit(null); mutate(); } catch (e) { setErr(e); } }}>Save</Button>}>
        <ErrorBox error={err} />{edit && <SupplierFields f={edit} setF={setEdit} />}
      </Modal>
      <Modal open={!!prod} title="Link product to supplier" onClose={() => setProd(null)} footer={<Button disabled={!prod?.v || !prod?.unitCost} onClick={async () => {
        setErr(null);
        try { await api.post(`/suppliers/${id}/products`, { variantId: prod!.v!.id, unitCost: prod!.unitCost, supplierSku: prod!.supplierSku || undefined, minOrderQty: prod!.minOrderQty || undefined, leadTimeDays: prod!.leadTimeDays ? Number(prod!.leadTimeDays) : undefined, isPreferred: prod!.isPreferred }); setProd(null); mutate(); } catch (e) { setErr(e); }
      }}>Save</Button>}>
        <ErrorBox error={err} />
        {prod && <div className="space-y-3">
          {prod.v ? <p className="rounded bg-gray-50 p-2 text-sm"><span className="font-mono">{prod.v.sku}</span> {prod.v.name}</p> : <VariantPicker autoFocus onPick={(v) => setProd({ ...prod, v })} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cost per base unit" required><Input inputMode="decimal" value={prod.unitCost} onChange={(e) => setProd({ ...prod, unitCost: e.target.value })} /></Field>
            <Field label="Supplier SKU"><Input value={prod.supplierSku} onChange={(e) => setProd({ ...prod, supplierSku: e.target.value })} /></Field>
            <Field label="Minimum order (base units)"><Input inputMode="decimal" value={prod.minOrderQty} onChange={(e) => setProd({ ...prod, minOrderQty: e.target.value })} /></Field>
            <Field label="Lead time (days)"><Input type="number" value={prod.leadTimeDays} onChange={(e) => setProd({ ...prod, leadTimeDays: e.target.value })} /></Field>
          </div>
          <Checkbox label="Preferred supplier for this product" checked={prod.isPreferred} onChange={(v) => setProd({ ...prod, isPreferred: v })} />
        </div>}
      </Modal>
    </>
  );
}
