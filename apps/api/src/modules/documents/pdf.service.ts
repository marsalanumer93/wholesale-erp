import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../common/prisma.service';
import { d } from '../../common/money';
import { notFound } from '../../common/errors';

type Col = { label: string; width: number; align?: 'left' | 'right' };
const usd = (v: unknown) => '$' + d(v as any).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmtDate = (v?: Date | null) => (v ? new Date(v).toLocaleDateString('en-US') : '');
const addr = (a: any) => (a ? [a.attention, a.line1, a.line2, `${a.city ?? ''}, ${a.state ?? ''} ${a.postalCode ?? ''}`, a.country].filter(Boolean).join('\n') : '');

/** Server-side PDF rendering for business documents. */
@Injectable()
export class PdfService {
  constructor(private readonly prisma: PrismaService) {}

  private async frame(title: string, number: string, meta: [string, string][], build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
    const s = await this.prisma.companySettings.findFirst();
    const doc = new PDFDocument({ size: 'LETTER', margin: 48, info: { Title: `${title} ${number}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
    doc.fontSize(18).font('Helvetica-Bold').text(s?.companyName ?? 'Company', 48, 48);
    doc.fontSize(9).font('Helvetica').fillColor('#555').text([s?.addressLine1, `${s?.city ?? ''} ${s?.state ?? ''} ${s?.postalCode ?? ''}`, s?.phone, s?.email].filter(Boolean).join('\n'));
    doc.fillColor('#000').fontSize(20).font('Helvetica-Bold').text(title.toUpperCase(), 330, 48, { width: 234, align: 'right' });
    doc.fontSize(10).font('Helvetica');
    let y = 76;
    for (const [k, v] of [['Number', number], ...meta]) { doc.text(`${k}: ${v}`, 330, y, { width: 234, align: 'right' }); y += 14; }
    doc.moveDown(2);
    doc.y = Math.max(doc.y, y + 10);
    build(doc);
    if (s?.invoiceFooter) doc.fontSize(8).fillColor('#666').text(s.invoiceFooter, 48, 730, { width: 516, align: 'center' });
    doc.end();
    return done;
  }

  private table(doc: PDFKit.PDFDocument, cols: Col[], rows: string[][]) {
    const x0 = 48;
    const row = (cells: string[], bold = false) => {
      if (doc.y > 680) doc.addPage();
      const y = doc.y; let x = x0; let h = 0;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      cells.forEach((c, i) => { doc.text(c, x + 2, y, { width: cols[i].width - 4, align: cols[i].align ?? 'left' }); h = Math.max(h, doc.y - y); x += cols[i].width; });
      doc.y = y + h + 4;
      doc.moveTo(x0, doc.y - 2).lineTo(x0 + cols.reduce((a, c) => a + c.width, 0), doc.y - 2).strokeColor('#ddd').stroke();
    };
    row(cols.map((c) => c.label), true);
    rows.forEach((r) => row(r));
  }

  private totals(doc: PDFKit.PDFDocument, lines: [string, string][]) {
    doc.moveDown(0.5);
    for (const [k, v] of lines) { const y = doc.y; doc.font(k.startsWith('Total') || k.startsWith('Balance') ? 'Helvetica-Bold' : 'Helvetica').text(k, 360, y, { width: 110, align: 'right' }).text(v, 470, y, { width: 94, align: 'right' }); }
  }

  private addresses(doc: PDFKit.PDFDocument, left: [string, string], right?: [string, string]) {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).text(left[0], 48, y).font('Helvetica').text(left[1], 48, y + 12, { width: 240 });
    if (right) doc.font('Helvetica-Bold').text(right[0], 310, y).font('Helvetica').text(right[1], 310, y + 12, { width: 240 });
    doc.y = y + 80; doc.x = 48;
  }

  async invoice(id: string) {
    const inv = await this.prisma.salesInvoice.findUnique({ where: { id }, include: { items: true, customer: true, salesOrder: true } });
    if (!inv) throw notFound('Invoice', id);
    return this.frame('Invoice', inv.number, [['Date', fmtDate(inv.invoiceDate)], ['Due', fmtDate(inv.dueDate)], ['Terms', inv.paymentTerms.replace('_', ' ')], ['Order', inv.salesOrder?.number ?? ''], ['Customer PO', inv.salesOrder?.customerPo ?? '']], (doc) => {
      this.addresses(doc, ['Bill to', `${inv.customer.companyName}\n${addr(inv.billingAddress)}`], inv.salesOrder ? ['Ship to', addr(inv.salesOrder.shippingAddress)] : undefined);
      this.table(doc, [{ label: 'SKU', width: 80 }, { label: 'Description', width: 196 }, { label: 'Qty', width: 60, align: 'right' }, { label: 'Unit price', width: 80, align: 'right' }, { label: 'Amount', width: 100, align: 'right' }],
        inv.items.map((i) => [i.sku ?? '', i.description, d(i.quantity).toString(), usd(i.unitPrice), usd(i.lineTotal)]));
      this.totals(doc, [['Subtotal', usd(inv.subtotal)], ...(d(inv.discountAmount).gt(0) ? [['Discount', '-' + usd(inv.discountAmount)] as [string, string]] : []), ['Shipping', usd(inv.shippingAmount)], ['Tax', usd(inv.taxAmount)], ['Total', usd(inv.total)], ['Paid / credited', usd(d(inv.amountPaid).plus(d(inv.amountCredited)))], ['Balance due', usd(inv.balanceDue)]]);
    });
  }

  async purchaseOrder(id: string) {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { items: { include: { variant: { include: { product: true } }, unit: true } }, supplier: true, warehouse: true } });
    if (!po) throw notFound('Purchase order', id);
    return this.frame('Purchase Order', po.number, [['Date', fmtDate(po.orderDate)], ['Expected', fmtDate(po.expectedDate)], ['Status', po.status], ['Terms', po.supplier.paymentTerms.replace('_', ' ')]], (doc) => {
      const s = po.supplier;
      this.addresses(doc, ['Supplier', [s.name, s.contactName, s.addressLine1, `${s.city ?? ''} ${s.state ?? ''} ${s.postalCode ?? ''}`, s.email].filter(Boolean).join('\n')], ['Deliver to', [po.warehouse.name, po.warehouse.addressLine1, `${po.warehouse.city ?? ''} ${po.warehouse.state ?? ''} ${po.warehouse.postalCode ?? ''}`].filter(Boolean).join('\n')]);
      this.table(doc, [{ label: 'SKU', width: 90 }, { label: 'Description', width: 186 }, { label: 'Qty', width: 50, align: 'right' }, { label: 'Unit', width: 40 }, { label: 'Unit cost', width: 70, align: 'right' }, { label: 'Amount', width: 80, align: 'right' }],
        po.items.map((i) => [i.variant.sku, i.variant.product.name, d(i.quantity).toString(), i.unit.code, usd(i.unitCost), usd(i.lineTotal)]));
      this.totals(doc, [['Subtotal', usd(po.subtotal)], ['Freight', usd(po.freightAmount)], ['Tax', usd(po.taxAmount)], ['Total', usd(po.total)]]);
      if (po.notes) doc.moveDown().font('Helvetica').text(`Notes: ${po.notes}`, 48);
    });
  }

  async packingSlip(shipmentId: string) {
    const s = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: { salesOrder: { include: { customer: true } }, items: { include: { salesOrderItem: { include: { unit: true } } } }, driver: { include: { user: true } } } });
    if (!s) throw notFound('Shipment', shipmentId);
    return this.frame('Packing Slip', s.number, [['Order', s.salesOrder.number], ['Customer PO', s.salesOrder.customerPo ?? ''], ['Method', s.deliveryMethod.replace(/_/g, ' ')], ['Carrier', s.carrier ?? (s.driver ? `Driver: ${s.driver.user.firstName}` : '')], ['Tracking', s.trackingNumber ?? '']], (doc) => {
      this.addresses(doc, ['Ship to', `${s.salesOrder.customer.companyName}\n${addr(s.shippingAddress)}`]);
      this.table(doc, [{ label: 'SKU', width: 110 }, { label: 'Description', width: 246 }, { label: 'Qty', width: 80, align: 'right' }, { label: 'Unit', width: 80 }],
        s.items.map((i) => [i.salesOrderItem.sku, i.salesOrderItem.description, d(i.baseQuantity).div(d(i.salesOrderItem.conversionFactor)).toString(), i.salesOrderItem.unit.code]));
      doc.moveDown(3).text('Received by: ______________________   Date: __________   Signature: ______________________', 48);
    });
  }

  async pickingList(data: { shipment: { number: string; order: string; customer: string }; rows: { sku: string; name: string; quantity: unknown; bins: { location: string; batch?: string | null; qty: unknown }[] }[] }) {
    return this.frame('Picking List', data.shipment.number, [['Order', data.shipment.order], ['Customer', data.shipment.customer]], (doc) => {
      this.table(doc, [{ label: 'Bin', width: 90 }, { label: 'SKU', width: 100 }, { label: 'Description', width: 196 }, { label: 'Batch', width: 70 }, { label: 'Pick qty', width: 60, align: 'right' }],
        data.rows.map((r) => [r.bins.map((b) => `${b.location} (${d(b.qty as any)})`).join('\n') || '—', r.sku, r.name, r.bins.map((b) => b.batch ?? '').join('\n'), d(r.quantity as any).toString()]));
    });
  }

  async paymentReceipt(paymentId: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId }, include: { customer: true, allocations: { include: { invoice: true } } } });
    if (!p) throw notFound('Payment', paymentId);
    return this.frame('Payment Receipt', p.number, [['Date', fmtDate(p.receivedAt)], ['Method', p.method], ['Reference', p.reference ?? '']], (doc) => {
      this.addresses(doc, ['Received from', p.customer.companyName]);
      this.table(doc, [{ label: 'Invoice', width: 200 }, { label: 'Applied', width: 316, align: 'right' }], p.allocations.map((a) => [a.invoice.number, usd(a.amount)]));
      this.totals(doc, [['Total received', usd(p.amount)], ['Unapplied credit', usd(d(p.amount).minus(d(p.amountAllocated)).minus(d(p.amountRefunded)))]]);
    });
  }
}
