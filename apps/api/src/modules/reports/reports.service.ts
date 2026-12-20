import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../common/prisma.service';
import { LedgerReportsService, Range } from '../accounting/ledger-reports.service';
import { BusinessRuleError } from '../../common/errors';

export type ReportKey = 'sales-by-day' | 'sales-by-product' | 'sales-by-customer' | 'gross-profit' | 'inventory' | 'stock-movements' | 'low-stock'
  | 'purchases' | 'purchases-by-supplier' | 'ar-aging' | 'ap-aging' | 'expenses' | 'returns' | 'tax-summary';

/** Operational & analytic reports. Each returns { columns, rows } so it can be rendered or exported uniformly. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly ledger: LedgerReportsService) {}

  async run(key: ReportKey, r: Range): Promise<{ title: string; columns: { key: string; label: string; money?: boolean }[]; rows: Record<string, unknown>[] }> {
    const p = this.prisma;
    switch (key) {
      case 'sales-by-day': return { title: 'Sales by day', columns: [{ key: 'day', label: 'Date' }, { key: 'invoices', label: 'Invoices' }, { key: 'sales', label: 'Net sales', money: true }, { key: 'tax', label: 'Tax', money: true }, { key: 'total', label: 'Total', money: true }],
        rows: await p.$queryRaw`SELECT to_char(date_trunc('day',"invoiceDate"),'YYYY-MM-DD') AS day, COUNT(*)::int AS invoices, SUM(subtotal) AS sales, SUM("taxAmount") AS tax, SUM(total) AS total FROM sales_invoices WHERE status<>'VOID' AND "invoiceDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1 ORDER BY 1` };
      case 'sales-by-product': return { title: 'Product sales', columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Product' }, { key: 'qty', label: 'Base qty' }, { key: 'revenue', label: 'Revenue', money: true }, { key: 'cogs', label: 'COGS', money: true }, { key: 'profit', label: 'Gross profit', money: true }, { key: 'margin', label: 'Margin %' }],
        rows: await p.$queryRaw`
          WITH rev AS (SELECT ii."variantId", SUM(ii."baseQuantity") qty, SUM(ii."lineTotal") revenue FROM sales_invoice_items ii JOIN sales_invoices i ON i.id=ii."invoiceId" WHERE i.status<>'VOID' AND i."invoiceDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1),
               c AS (SELECT si."variantId", SUM(si."baseQuantity"*si."unitCost") cogs FROM shipment_items si JOIN shipments s ON s.id=si."shipmentId" WHERE s."dispatchedAt" BETWEEN ${r.from} AND ${r.to} GROUP BY 1)
          SELECT v.sku, p.name, rev.qty, rev.revenue, ROUND(COALESCE(c.cogs,0),2) cogs, ROUND(rev.revenue-COALESCE(c.cogs,0),2) profit,
                 CASE WHEN rev.revenue>0 THEN ROUND((rev.revenue-COALESCE(c.cogs,0))/rev.revenue*100,1) END margin
          FROM rev JOIN product_variants v ON v.id=rev."variantId" JOIN products p ON p.id=v."productId" LEFT JOIN c ON c."variantId"=rev."variantId" ORDER BY rev.revenue DESC` };
      case 'sales-by-customer': return { title: 'Customer sales', columns: [{ key: 'code', label: 'Code' }, { key: 'companyName', label: 'Customer' }, { key: 'orders', label: 'Invoices' }, { key: 'revenue', label: 'Net sales', money: true }, { key: 'balance', label: 'Open balance', money: true }],
        rows: await p.$queryRaw`SELECT c.code, c."companyName", COUNT(i.id)::int orders, SUM(i.subtotal) revenue, SUM(i."balanceDue") balance FROM sales_invoices i JOIN customers c ON c.id=i."customerId" WHERE i.status<>'VOID' AND i."invoiceDate" BETWEEN ${r.from} AND ${r.to} GROUP BY c.id ORDER BY revenue DESC` };
      case 'gross-profit': {
        const pl = await this.ledger.profitAndLoss(r);
        return { title: 'Gross profit', columns: [{ key: 'line', label: 'Line' }, { key: 'amount', label: 'Amount', money: true }], rows: [
          ...pl.revenue.map((x) => ({ line: x.name, amount: x.amount })), { line: 'Total revenue', amount: pl.totalRevenue },
          ...pl.cogs.map((x) => ({ line: x.name, amount: x.amount })), { line: 'Total COGS', amount: pl.totalCogs },
          { line: 'Gross profit', amount: pl.grossProfit }, { line: 'Gross margin %', amount: pl.grossMarginPct }] };
      }
      case 'inventory': return { title: 'Inventory valuation', columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Product' }, { key: 'onHand', label: 'On hand' }, { key: 'reserved', label: 'Reserved' }, { key: 'damaged', label: 'Damaged' }, { key: 'incoming', label: 'Incoming' }, { key: 'avgCost', label: 'Avg cost', money: true }, { key: 'value', label: 'Value', money: true }],
        rows: await p.$queryRaw`SELECT v.sku, p.name, b."onHandQty" "onHand", b."reservedQty" reserved, b."damagedQty" damaged, b."incomingQty" incoming, b."averageCost" "avgCost", b."totalValue" value FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId" ORDER BY b."totalValue" DESC` };
      case 'stock-movements': return { title: 'Stock movements', columns: [{ key: 'occurredAt', label: 'When' }, { key: 'sku', label: 'SKU' }, { key: 'type', label: 'Type' }, { key: 'bucket', label: 'Bucket' }, { key: 'quantity', label: 'Qty' }, { key: 'unitCost', label: 'Unit cost', money: true }, { key: 'totalCost', label: 'Value', money: true }, { key: 'qtyAfter', label: 'Qty after' }, { key: 'sourceType', label: 'Source' }],
        rows: await p.$queryRaw`SELECT t."occurredAt", v.sku, t.type, t.bucket, t.quantity, t."unitCost", t."totalCost", t."qtyAfter", t."sourceType" FROM inventory_transactions t JOIN product_variants v ON v.id=t."variantId" WHERE t."occurredAt" BETWEEN ${r.from} AND ${r.to} ORDER BY t.sequence` };
      case 'low-stock': return { title: 'Low stock', columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Product' }, { key: 'available', label: 'Available' }, { key: 'incoming', label: 'Incoming' }, { key: 'minStockLevel', label: 'Min level' }, { key: 'reorderQty', label: 'Reorder qty' }],
        rows: await p.$queryRaw`SELECT v.sku, p.name, b."onHandQty"-b."reservedQty" available, b."incomingQty" incoming, v."minStockLevel", v."reorderQty" FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId" WHERE v."minStockLevel">0 AND b."onHandQty"-b."reservedQty" <= v."minStockLevel" ORDER BY 3` };
      case 'purchases': return { title: 'Purchase orders', columns: [{ key: 'number', label: 'PO' }, { key: 'orderDate', label: 'Date' }, { key: 'supplier', label: 'Supplier' }, { key: 'status', label: 'Status' }, { key: 'total', label: 'Total', money: true }],
        rows: await p.$queryRaw`SELECT po.number, po."orderDate", s.name supplier, po.status, po.total FROM purchase_orders po JOIN suppliers s ON s.id=po."supplierId" WHERE po."orderDate" BETWEEN ${r.from} AND ${r.to} ORDER BY po."orderDate"` };
      case 'purchases-by-supplier': return { title: 'Supplier report', columns: [{ key: 'name', label: 'Supplier' }, { key: 'pos', label: 'POs' }, { key: 'ordered', label: 'Ordered', money: true }, { key: 'received', label: 'Received value', money: true }, { key: 'damaged', label: 'Damaged units' }, { key: 'apBalance', label: 'AP balance', money: true }],
        rows: await p.$queryRaw`SELECT s.name, COUNT(DISTINCT po.id)::int pos, SUM(DISTINCT po.total) ordered,
            (SELECT SUM(gi."acceptedBaseQty"*gi."landedUnitCost") FROM goods_receipt_items gi JOIN goods_receipts g ON g.id=gi."goodsReceiptId" WHERE g."supplierId"=s.id AND g."receivedAt" BETWEEN ${r.from} AND ${r.to}) received,
            (SELECT SUM(gi."damagedBaseQty") FROM goods_receipt_items gi JOIN goods_receipts g ON g.id=gi."goodsReceiptId" WHERE g."supplierId"=s.id AND g."receivedAt" BETWEEN ${r.from} AND ${r.to}) damaged, s."apBalance"
          FROM suppliers s LEFT JOIN purchase_orders po ON po."supplierId"=s.id AND po."orderDate" BETWEEN ${r.from} AND ${r.to} GROUP BY s.id ORDER BY ordered DESC NULLS LAST` };
      case 'ar-aging': return { title: 'Accounts receivable aging', columns: [{ key: 'companyName', label: 'Customer' }, { key: 'current', label: 'Current', money: true }, { key: 'd1_30', label: '1–30', money: true }, { key: 'd31_60', label: '31–60', money: true }, { key: 'd61_90', label: '61–90', money: true }, { key: 'd90_plus', label: '90+', money: true }, { key: 'total', label: 'Total', money: true }], rows: await this.ledger.arAging() };
      case 'ap-aging': return { title: 'Accounts payable aging', columns: [{ key: 'name', label: 'Supplier' }, { key: 'current', label: 'Current', money: true }, { key: 'd1_30', label: '1–30', money: true }, { key: 'd31_60', label: '31–60', money: true }, { key: 'd60_plus', label: '60+', money: true }, { key: 'total', label: 'Total', money: true }], rows: await this.ledger.apAging() };
      case 'expenses': return { title: 'Expenses', columns: [{ key: 'expenseDate', label: 'Date' }, { key: 'number', label: 'No.' }, { key: 'account', label: 'Account' }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', money: true }, { key: 'taxAmount', label: 'Tax', money: true }],
        rows: await p.$queryRaw`SELECT e."expenseDate", e.number, a.name account, e.description, e.amount, e."taxAmount" FROM expenses e JOIN financial_accounts a ON a.id=e."accountId" WHERE e."expenseDate" BETWEEN ${r.from}::date AND ${r.to}::date ORDER BY e."expenseDate"` };
      case 'returns': return { title: 'Returns & refunds', columns: [{ key: 'number', label: 'RMA' }, { key: 'createdAt', label: 'Date' }, { key: 'companyName', label: 'Customer' }, { key: 'status', label: 'Status' }, { key: 'reason', label: 'Reason' }, { key: 'credit', label: 'Credit note', money: true }, { key: 'refunded', label: 'Refunded', money: true }],
        rows: await p.$queryRaw`SELECT r.number, r."createdAt", c."companyName", r.status, r.reason, cn.total credit, cn."amountRefunded" refunded FROM sales_returns r JOIN customers c ON c.id=r."customerId" LEFT JOIN credit_notes cn ON cn."salesReturnId"=r.id WHERE r."createdAt" BETWEEN ${r.from} AND ${r.to} ORDER BY r."createdAt"` };
      case 'tax-summary': { const t = await this.ledger.taxSummary(r); return { title: 'Sales tax summary', columns: [{ key: 'rate', label: 'Rate' }, { key: 'pct', label: '%' }, { key: 'taxableSales', label: 'Taxable sales', money: true }, { key: 'tax', label: 'Tax', money: true }], rows: [...t.collected.map((x: any) => ({ ...x, pct: Number(x.pct) * 100 })), { rate: 'Less: credit notes', tax: t.reversedOnCredits.neg() }, { rate: 'Net payable', tax: t.netPayable }] }; }
      default: throw new BusinessRuleError('UNKNOWN_REPORT', `Unknown report ${key}`);
    }
  }

  async toXlsx(key: ReportKey, r: Range) {
    const rep = await this.run(key, r);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(rep.title.slice(0, 31));
    ws.addRow([rep.title]).font = { bold: true, size: 14 };
    ws.addRow([`${r.from.toISOString().slice(0, 10)} to ${r.to.toISOString().slice(0, 10)}`]);
    ws.addRow([]);
    const header = ws.addRow(rep.columns.map((c) => c.label));
    header.font = { bold: true };
    for (const row of rep.rows) ws.addRow(rep.columns.map((c) => { const v = row[c.key]; return v === null || v === undefined ? '' : typeof v === 'object' && !(v instanceof Date) ? Number(v.toString()) : v; }));
    rep.columns.forEach((c, i) => { const col = ws.getColumn(i + 1); col.width = Math.max(12, c.label.length + 4); if (c.money) col.numFmt = '"$"#,##0.00'; });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async toPdf(key: ReportKey, r: Range) {
    const rep = await this.run(key, r);
    const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 36 });
    const chunks: Buffer[] = []; doc.on('data', (c) => chunks.push(c));
    const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
    doc.fontSize(16).font('Helvetica-Bold').text(rep.title).fontSize(9).font('Helvetica').text(`${r.from.toISOString().slice(0, 10)} to ${r.to.toISOString().slice(0, 10)}`).moveDown();
    const w = 720 / rep.columns.length;
    const line = (cells: string[], bold = false) => { if (doc.y > 560) doc.addPage(); const y = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica'); cells.forEach((c, i) => doc.text(c, 36 + i * w, y, { width: w - 4, align: rep.columns[i].money ? 'right' : 'left' })); doc.y = y + 14; };
    line(rep.columns.map((c) => c.label), true);
    for (const row of rep.rows) line(rep.columns.map((c) => { const v = row[c.key]; if (v == null) return ''; if (v instanceof Date) return v.toISOString().slice(0, 10); return c.money ? Number(v.toString()).toFixed(2) : String(v); }));
    doc.end();
    return done;
  }
}
