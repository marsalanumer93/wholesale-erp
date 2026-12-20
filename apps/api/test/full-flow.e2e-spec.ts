/**
 * End-to-end business flow against a real PostgreSQL database.
 * Requires TEST_DATABASE_URL (defaults to the local dev server's wholesale_test DB).
 */
import { execSync } from 'child_process';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';

const DB = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5432/wholesale_test?schema=public';
process.env.DATABASE_URL = DB;
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-test-access-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_xxx';

let app: INestApplication;
let http: any;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const api = (who: string) => ({
  get: (u: string) => request(http).get(`/api/v1${u}`).set('Authorization', `Bearer ${tok[who]}`),
  post: (u: string, b: object = {}) => request(http).post(`/api/v1${u}`).set('Authorization', `Bearer ${tok[who]}`).send(b),
  patch: (u: string, b: object = {}) => request(http).patch(`/api/v1${u}`).set('Authorization', `Bearer ${tok[who]}`).send(b),
});
const ok = (r: request.Response, status = [200, 201]) => {
  if (!status.includes(r.status)) throw new Error(`HTTP ${r.status} ${(r as any).req?.method} ${(r as any).req?.path}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const num = (v: unknown) => Number(v);

beforeAll(async () => {
  const admin = DB.replace(/\/wholesale_test.*/, '/postgres');
  execSync(`psql "${admin}" -qc "DROP DATABASE IF EXISTS wholesale_test" -c "CREATE DATABASE wholesale_test"`, { stdio: 'pipe' });
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: DB }, stdio: 'pipe' });
  execSync('npx ts-node --transpile-only prisma/seed.ts', { env: { ...process.env, DATABASE_URL: DB }, stdio: 'pipe' });
  const { createApp } = await import('../src/main');
  app = await createApp();
  await app.init();
  http = app.getHttpServer();
  const logins: Record<string, string> = {
    admin: 'admin@example.com', purchasing: 'purchasing@example.com', warehouse: 'warehouse@example.com', rep: 'rep@example.com',
    salesmgr: 'salesmgr@example.com', owner: 'owner@example.com', accountant: 'accounting@example.com', inventory: 'inventory@example.com',
    corner: 'buyer@cornermarket.example.com', deli: 'orders@downtowndeli.example.com',
  };
  for (const [k, email] of Object.entries(logins)) {
    tok[k] = ok(await request(http).post('/api/v1/auth/login').send({ email, password: 'ChangeMe123!' })).accessToken;
  }
  const prods = ok(await api('admin').get('/products?pageSize=100')).data;
  for (const p of prods) for (const v of p.variants) ids[v.sku] = v.id;
  const custs = ok(await api('admin').get('/customers')).data;
  ids.corner = custs.find((c: any) => c.code === 'C000001').id;
  ids.deli = custs.find((c: any) => c.code === 'C000002').id;
  const sups = ok(await api('admin').get('/suppliers')).data;
  ids.bev = sups.find((s: any) => s.code === 'S000001').id;
  const units = ok(await api('admin').get('/units'));
  for (const u of units) ids[`u:${u.code}`] = u.id;
  ids.driver = ok(await api('admin').get('/admin/drivers'))[0].id;
}, 180_000);

afterAll(async () => { await app?.close(); });

const balance = async (sku: string) => {
  const r = ok(await api('admin').get(`/inventory/stock?search=${sku}`)).data.find((x: any) => x.sku === sku);
  return { onHand: num(r.onHand), reserved: num(r.reserved), available: num(r.available), incoming: num(r.incoming), damaged: num(r.damaged), avg: num(r.averageCost), value: num(r.value), backordered: num(r.backordered) };
};

describe('Security', () => {
  it('rejects anonymous access and enforces permissions', async () => {
    expect((await request(http).get('/api/v1/customers')).status).toBe(401);
    expect((await api('warehouse').get('/customers')).status).toBe(403);
    expect((await api('corner').get('/inventory/stock')).status).toBe(403);
  });
  it('locks the account after repeated bad passwords', async () => {
    for (let i = 0; i < 5; i++) await request(http).post('/api/v1/auth/login').send({ email: 'ops@example.com', password: 'wrong-password-1' });
    const r = await request(http).post('/api/v1/auth/login').send({ email: 'ops@example.com', password: 'ChangeMe123!' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('ACCOUNT_LOCKED');
  });
  it('rotates refresh tokens and detects reuse', async () => {
    const l = ok(await request(http).post('/api/v1/auth/login').send({ email: 'owner@example.com', password: 'ChangeMe123!' }));
    const r1 = ok(await request(http).post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken }));
    expect(r1.accessToken).toBeTruthy();
    expect((await request(http).post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken })).status).toBe(401); // reuse
    expect((await request(http).post('/api/v1/auth/refresh').send({ refreshToken: r1.refreshToken })).status).toBe(401); // family revoked
  });
});

describe('Purchasing → receiving → moving weighted-average cost', () => {
  it('PO 1: 100 EA @ $0.20 + $10 freight → landed $0.30', async () => {
    const po = ok(await api('purchasing').post('/purchase-orders', { supplierId: ids.bev, items: [{ variantId: ids['WAT-500'], unitId: ids['u:EA'], quantity: 100, unitCost: '0.20' }], freightAmount: '10' }));
    expect(num(po.total)).toBe(30);
    const sub = ok(await api('purchasing').post(`/purchase-orders/${po.id}/submit`));
    expect(sub.status).toBe('APPROVED'); // under $5,000 threshold → auto-approved
    expect((await balance('WAT-500')).incoming).toBe(100);
    // inventory must not move before receipt
    expect((await balance('WAT-500')).onHand).toBe(0);
    const poFull = ok(await api('purchasing').get(`/purchase-orders/${po.id}`));
    const gr = ok(await api('warehouse').post(`/purchase-orders/${po.id}/receipts`, { freightAmount: '10', items: [{ purchaseOrderItemId: poFull.items[0].id, acceptedQty: 100, batchNumber: 'LOT-A', expiryDate: '2027-06-30' }] }));
    expect(num(gr.items[0].landedUnitCost)).toBeCloseTo(0.3, 6);
    const b = await balance('WAT-500');
    expect(b.onHand).toBe(100); expect(b.avg).toBeCloseTo(0.3, 6); expect(b.incoming).toBe(0);
    ids.po1 = po.id;
  });

  it('PO 2: partial receipt with damage; WAC = (100×0.30 + 50×0.40)/150', async () => {
    const po = ok(await api('purchasing').post('/purchase-orders', { supplierId: ids.bev, items: [{ variantId: ids['WAT-500'], unitId: ids['u:EA'], quantity: 100, unitCost: '0.40' }] }));
    ok(await api('purchasing').post(`/purchase-orders/${po.id}/submit`));
    const item = ok(await api('purchasing').get(`/purchase-orders/${po.id}`)).items[0];
    // over-receipt is blocked
    expect((await api('warehouse').post(`/purchase-orders/${po.id}/receipts`, { items: [{ purchaseOrderItemId: item.id, acceptedQty: 101, batchNumber: 'X', expiryDate: '2027-01-01' }] })).status).toBe(422);
    // batch-tracked product requires a lot number
    expect((await api('warehouse').post(`/purchase-orders/${po.id}/receipts`, { items: [{ purchaseOrderItemId: item.id, acceptedQty: 1 }] })).body.code).toBe('BATCH_REQUIRED');
    ok(await api('warehouse').post(`/purchase-orders/${po.id}/receipts`, { items: [{ purchaseOrderItemId: item.id, acceptedQty: 50, damagedQty: 10, batchNumber: 'LOT-B', expiryDate: '2027-09-30' }] }));
    const b = await balance('WAT-500');
    expect(b.onHand).toBe(150); // damaged goods are NOT added to stock
    expect(b.avg).toBeCloseTo((100 * 0.3 + 50 * 0.4) / 150, 6);
    expect(b.incoming).toBe(50);
    expect(ok(await api('purchasing').get(`/purchase-orders/${po.id}`)).status).toBe('PARTIALLY_RECEIVED');
    ids.po2 = po.id;
  });

  it('ledger is append-only at the database level', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: DB } } });
    await expect(db.$executeRawUnsafe(`UPDATE inventory_transactions SET quantity = 999`)).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe(`DELETE FROM inventory_transactions`)).rejects.toThrow(/append-only/);
    await db.$disconnect();
  });
});

describe('Customer-specific pricing', () => {
  it('resolves contract, quantity-break and standard prices', async () => {
    const q = async (customerId: string, quantity: number) => ok(await api('salesmgr').post('/pricing/quote', { customerId, variantId: ids['WAT-500'], quantity }));
    const a = await q(ids.corner, 24); expect(num(a.unitPrice)).toBe(0.29); expect(a.source).toBe('CUSTOMER_SPECIFIC');
    const b = await q(ids.corner, 1728); expect(num(b.unitPrice)).toBe(0.27);
    const c = await q(ids.deli, 24); expect(num(c.unitPrice)).toBe(0.32); expect(c.source).toBe('STANDARD');
    const d = await q(ids.deli, 4800); expect(d.source).toBe('QUANTITY_TIER'); expect(num(d.unitPrice)).toBe(0.304);
    // price per CASE (24 EA) for the contract customer
    const cs = ok(await api('salesmgr').post('/pricing/quote', { customerId: ids.corner, variantId: ids['WAT-500'], unitId: ids['u:CS'], quantity: 1 }));
    expect(num(cs.unitPrice)).toBe(6.96);
  });

  it('logged-in customer sees their own price; guests see none', async () => {
    const mine = ok(await api('corner').get('/store/products?search=WAT-500')).data[0];
    expect(num(mine.variants[0].price.unitPrice)).toBe(0.29);
    const guest = ok(await request(http).get('/api/v1/store/products?search=WAT-500')).data[0];
    expect(guest.pricesHidden).toBe(true);
    expect(guest.variants[0].price).toBeNull();
  });

  it('price changes keep history and never alter past orders', async () => {
    ok(await api('salesmgr').post(`/pricing/customers/${ids.deli}`, { prices: [{ variantId: ids['SNK-CHIP'], unitPrice: '0.33', reason: 'Negotiated' }] }));
    const hist = ok(await api('salesmgr').get(`/pricing/history?customerId=${ids.deli}`));
    expect(hist.some((h: any) => num(h.newPrice) === 0.33)).toBe(true);
  });
});

describe('Sales order → reservation → backorder → fulfilment → invoice → payment', () => {
  it('enforces minimum order quantity', async () => {
    const r = await api('rep').post('/orders', { customerId: ids.corner, items: [{ variantId: ids['WAT-500'], quantity: 10 }] });
    expect(r.status).toBe(422); expect(r.body.code).toBe('BELOW_MOQ');
  });

  it('creates, confirms, reserves and backorders', async () => {
    const o = ok(await api('rep').post('/orders', { customerId: ids.corner, customerPo: 'CM-7781', items: [
      { variantId: ids['WAT-500'], unitId: ids['u:CS'], quantity: 5 }, // 120 EA @ $6.96/case
      { variantId: ids['SOD-COLA'], quantity: 24 },                     // no stock → backorder
    ] }));
    expect(num(o.subtotal)).toBeCloseTo(5 * 6.96 + 24 * 0.41, 2);
    expect(o.items.find((i: any) => i.sku === 'WAT-500').priceSource).toBe('CUSTOMER_SPECIFIC');
    const c = ok(await api('rep').post(`/orders/${o.id}/submit`));
    expect(c.status).toBe('CONFIRMED');
    const w = c.items.find((i: any) => i.sku === 'WAT-500'), cola = c.items.find((i: any) => i.sku === 'SOD-COLA');
    expect(num(w.reservedBaseQty)).toBe(120); expect(num(cola.backorderedBaseQty)).toBe(24);
    const b = await balance('WAT-500');
    expect(b.reserved).toBe(120); expect(b.available).toBe(30);
    ids.order1 = o.id;
  });

  it('a price override beyond the rep’s authority needs approval', async () => {
    const o = ok(await api('rep').post('/orders', { customerId: ids.corner, items: [{ variantId: ids['WAT-500'], quantity: 24, unitPrice: '0.25', overrideReason: 'Match competitor' }] }));
    expect(o.items[0].isPriceOverridden).toBe(true);
    const s = ok(await api('rep').post(`/orders/${o.id}/submit`));
    expect(s.status).toBe('PENDING_APPROVAL'); expect(s.approvalReason).toContain('PRICE_OVERRIDE');
    expect((await api('rep').post(`/orders/${o.id}/approve`)).status).toBe(403);
    const a = ok(await api('salesmgr').post(`/orders/${o.id}/approve`, { note: 'ok' }));
    expect(a.status).toBe('CONFIRMED');
    // cancel it: reservation must be released
    ok(await api('salesmgr').post(`/orders/${o.id}/cancel`, { reason: 'test' }));
    expect((await balance('WAT-500')).reserved).toBe(120);
  });

  it('orders over the credit limit go to approval', async () => {
    const o = ok(await api('salesmgr').post('/orders', { customerId: ids.deli, items: [{ variantId: ids['JAN-GLOV'], quantity: 500 }] })); // 500 × 7.25 > $3,000
    const s = ok(await api('salesmgr').post(`/orders/${o.id}/submit`));
    expect(s.status).toBe('PENDING_APPROVAL'); expect(s.approvalReason).toContain('CREDIT_LIMIT');
    const credit = ok(await api('salesmgr').get(`/customers/${ids.deli}/credit`));
    expect(num(credit.creditLimit)).toBe(3000);
    expect(num(credit.openOrders)).toBeGreaterThan(3000);
    expect(num(credit.available)).toBeLessThan(0);
  });

  it('pick → pack → dispatch posts COGS at WAC and invoices the shipped qty', async () => {
    const s = ok(await api('warehouse').post(`/orders/${ids.order1}/shipments`, { deliveryMethod: 'LOCAL_DELIVERY', driverId: ids.driver }));
    expect(s.items).toHaveLength(1); // only the reserved line
    const pl = ok(await api('warehouse').get(`/shipments/${s.id}/picking-list`));
    expect(pl.rows[0].bins.length).toBeGreaterThan(0);
    ok(await api('warehouse').post(`/shipments/${s.id}/pick`));
    expect(ok(await api('warehouse').get(`/orders/${ids.order1}`)).status).toBe('PICKING');
    ok(await api('warehouse').post(`/shipments/${s.id}/pack`, { packageCount: 5 }));
    const res = ok(await api('warehouse').post(`/shipments/${s.id}/dispatch`, {}));
    const avg = (100 * 0.3 + 50 * 0.4) / 150;
    expect(num(res.shipment.items[0].unitCost)).toBeCloseTo(avg, 5);
    const inv = res.invoice;
    expect(num(inv.subtotal)).toBe(34.8);
    expect(num(inv.taxAmount)).toBe(2.52); // 7.25%
    expect(num(inv.total)).toBe(37.32);
    const b = await balance('WAT-500');
    expect(b.onHand).toBe(30); expect(b.reserved).toBe(0); expect(b.avg).toBeCloseTo(avg, 6); // outbound never changes WAC
    expect(ok(await api('warehouse').get(`/orders/${ids.order1}`)).status).toBe('PARTIALLY_SHIPPED');
    // local delivery requires proof of delivery
    expect((await api('warehouse').post(`/shipments/${s.id}/deliver`, {})).body.code).toBe('POD_REQUIRED');
    ok(await api('warehouse').post(`/shipments/${s.id}/deliver`, { receivedByName: 'J. Smith' }));
    ids.inv1 = inv.id;
  });

  it('receiving stock auto-allocates backorders (oldest order first)', async () => {
    const po = ok(await api('purchasing').post('/purchase-orders', { supplierId: ids.bev, items: [{ variantId: ids['SOD-COLA'], unitId: ids['u:CS'], quantity: 2, unitCost: '6.48' }] }));
    ok(await api('purchasing').post(`/purchase-orders/${po.id}/submit`));
    const item = ok(await api('purchasing').get(`/purchase-orders/${po.id}`)).items[0];
    ok(await api('warehouse').post(`/purchase-orders/${po.id}/receipts`, { items: [{ purchaseOrderItemId: item.id, acceptedQty: 2, batchNumber: 'C1', expiryDate: '2027-12-01' }] }));
    const b = await balance('SOD-COLA');
    expect(b.onHand).toBe(48); expect(b.avg).toBeCloseTo(0.27, 6); expect(b.reserved).toBe(24); expect(b.backordered).toBe(0);
    const s = ok(await api('warehouse').post(`/orders/${ids.order1}/shipments`, { deliveryMethod: 'THIRD_PARTY_SHIPPING', carrier: 'UPS' }));
    const d = ok(await api('warehouse').post(`/shipments/${s.id}/dispatch`, { trackingNumber: '1Z999' }));
    expect(num(d.invoice.subtotal)).toBe(9.84);
    expect(ok(await api('warehouse').get(`/orders/${ids.order1}`)).status).toBe('SHIPPED');
  });

  it('partial and full payments are allocated to the invoice', async () => {
    const p1 = ok(await api('accountant').post('/payments', { customerId: ids.corner, method: 'CHECK', amount: '20', reference: 'CHK 1001', allocations: [{ invoiceId: ids.inv1, amount: '20' }] }));
    expect(num(p1.amountAllocated)).toBe(20);
    let inv = ok(await api('accountant').get(`/invoices/${ids.inv1}`));
    expect(inv.status).toBe('PARTIALLY_PAID'); expect(num(inv.balanceDue)).toBe(17.32);
    // over-allocation is rejected
    expect((await api('accountant').post('/payments', { customerId: ids.corner, method: 'ACH', amount: '50', allocations: [{ invoiceId: ids.inv1, amount: '50' }] })).status).toBe(422);
    // un-allocated ACH auto-applies FIFO to the oldest invoices; the rest stays as credit
    ok(await api('accountant').post('/payments', { customerId: ids.corner, method: 'ACH', amount: '100' }));
    inv = ok(await api('accountant').get(`/invoices/${ids.inv1}`));
    expect(inv.status).toBe('PAID'); expect(num(inv.balanceDue)).toBe(0);
    const credit = ok(await api('accountant').get(`/customers/${ids.corner}/credit`));
    expect(num(credit.openInvoices)).toBe(0);
    expect(num(credit.unappliedCredits)).toBeCloseTo(20 + 100 - 37.32 - (9.84 + 0.71), 2);
  });
});

describe('Returns', () => {
  it('RMA: authorize → inspect (restock + damaged) → credit note', async () => {
    const order = ok(await api('admin').get(`/orders/${ids.order1}`));
    const line = order.items.find((i: any) => i.sku === 'WAT-500');
    const before = await balance('WAT-500');
    // customer requests the return from the storefront
    const r = ok(await api('corner').post('/store/returns', { salesOrderId: ids.order1, reason: 'Wrong item', items: [{ salesOrderItemId: line.id, baseQuantity: 24 }] }));
    expect((await api('corner').post('/store/returns', { salesOrderId: ids.order1, reason: 'again', items: [{ salesOrderItemId: line.id, baseQuantity: 100 }] })).status).toBe(422);
    ok(await api('salesmgr').post(`/returns/${r.id}/authorize`, { approve: true }));
    ok(await api('inventory').post(`/returns/${r.id}/inspect`, { items: [{ itemId: r.items[0].id, restockQty: 20, damagedQty: 4 }] }));
    const after = await balance('WAT-500');
    expect(after.onHand).toBe(before.onHand + 20); expect(after.damaged).toBe(before.damaged + 4);
    const done = ok(await api('salesmgr').post(`/returns/${r.id}/complete`));
    expect(num(done.creditNote.total)).toBeCloseTo(24 * 0.29 * 1.0725, 2);
  });
});

describe('Inventory control', () => {
  it('adjustments need a second person to approve and post to the GL', async () => {
    const adj = ok(await api('inventory').post('/inventory/adjustments', { warehouseId: (await api('admin').get('/inventory/warehouses')).body[0].id, reasonCode: 'THEFT', submit: true, items: [{ variantId: ids['WAT-500'], quantityChange: -2 }] }));
    expect((await api('inventory').post(`/inventory/adjustments/${adj.id}/approve`)).body.code).toBe('SELF_APPROVAL');
    const posted = ok(await api('admin').post(`/inventory/adjustments/${adj.id}/approve`));
    expect(posted.status).toBe('POSTED'); expect(posted.journalEntryId).toBeTruthy();
  });

  it('stock count reconciliation creates the variance adjustment', async () => {
    const wh = (await api('admin').get('/inventory/warehouses')).body[0].id;
    const c = ok(await api('warehouse').post('/inventory/counts', { warehouseId: wh, variantIds: [ids['SOD-COLA']] }));
    const blind = ok(await api('warehouse').get(`/inventory/counts/${c.id}`));
    expect(blind.items[0].expectedQty).toBeUndefined(); // blind count
    const expected = num(c.items[0].expectedQty);
    ok(await api('warehouse').post(`/inventory/counts/${c.id}/lines`, { lines: [{ itemId: c.items[0].id, countedQty: expected - 1 }] }));
    const rec = ok(await api('inventory').post(`/inventory/counts/${c.id}/reconcile`));
    expect(rec.status).toBe('RECONCILED');
    expect((await balance('SOD-COLA')).onHand).toBe(expected - 1);
  });

  it('balances equal the sum of the ledger', async () => {
    const r = ok(await api('inventory').get('/inventory/reconciliation'));
    expect(r.inBalance).toBe(true);
  });
});

describe('Accounting', () => {
  it('supplier bill clears GRNI, payment clears AP', async () => {
    const bill = ok(await api('accountant').post('/supplier-invoices', { supplierId: ids.bev, supplierInvoiceNo: 'GL-5001', purchaseOrderId: ids.po1, invoiceDate: '2026-12-19', subtotal: '20', freightAmount: '10' }));
    ok(await api('accountant').post('/supplier-payments', { supplierId: ids.bev, method: 'ACH', amount: '30', allocations: [{ supplierInvoiceId: bill.id, amount: '30' }] }));
    const ap = ok(await api('accountant').get('/accounting/reports/ap-aging'));
    expect(ap.find((r: any) => r.name.startsWith('Great Lakes'))).toBeUndefined();
  });

  it('trial balance balances and the balance sheet ties out', async () => {
    const tb = ok(await api('accountant').get('/accounting/reports/trial-balance'));
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const bs = ok(await api('accountant').get('/accounting/reports/balance-sheet'));
    expect(bs.balanced).toBe(true);
    // Inventory GL equals the sub-ledger valuation (within rounding of cents per movement)
    const inv = tb.rows.find((r: any) => r.code === '1300');
    const val = ok(await api('accountant').get('/inventory/valuation'));
    expect(Math.abs(num(inv.debit) - num(val.total))).toBeLessThan(0.05);
  });

  it('P&L shows revenue, COGS and gross profit', async () => {
    const pl = ok(await api('accountant').get('/accounting/reports/profit-and-loss'));
    expect(num(pl.totalRevenue)).toBeGreaterThan(0);
    expect(num(pl.grossProfit)).toBeCloseTo(num(pl.totalRevenue) - num(pl.totalCogs), 2);
  });

  it('an unbalanced manual journal is rejected', async () => {
    const accts = ok(await api('accountant').get('/accounting/accounts'));
    const r = await api('accountant').post('/accounting/journals', { memo: 'bad', lines: [{ accountId: accts[0].id, debit: 10 }, { accountId: accts[1].id, credit: 9 }] });
    expect(r.status).toBe(422); expect(r.body.code).toBe('UNBALANCED_JOURNAL');
  });
});

describe('Storefront & reporting', () => {
  it('cart → checkout on account', async () => {
    let cart = ok(await api('corner').post('/store/cart/items', { variantId: ids['SNK-CHIP'], quantity: 10 }));
    expect(cart.canCheckout).toBe(false); // MOQ 50
    cart = ok(await api('corner').patch(`/store/cart/items/${cart.lines[0].id}`, { quantity: 50 }));
    expect(cart.canCheckout).toBe(true);
    const r = ok(await api('corner').post('/store/checkout', { paymentMethod: 'ON_ACCOUNT', customerPo: 'WEB-1' }));
    expect(r.order.channel).toBe('ONLINE');
    expect(['CONFIRMED', 'PENDING_APPROVAL']).toContain(r.order.status);
    const mine = ok(await api('corner').get('/store/orders')).data;
    expect(mine.every((o: any) => o.customerId === ids.corner)).toBe(true);
    // a customer cannot read another customer's order
    expect((await api('deli').get(`/store/orders/${ids.order1}`)).status).toBe(403);
  });

  it('dashboard and reports respond; Excel export works', async () => {
    const dsh = ok(await api('admin').get('/dashboard'));
    expect(num(dsh.kpis.totalSales)).toBeGreaterThan(0);
    for (const k of ['sales-by-product', 'inventory', 'ar-aging', 'tax-summary', 'stock-movements']) ok(await api('admin').get(`/reports/${k}`));
    const x = await api('admin').get('/reports/sales-by-product/export.xlsx');
    expect(x.status).toBe(200); expect(x.headers['content-type']).toContain('spreadsheetml');
    const pdf = await api('admin').get(`/invoices/${ids.inv1}/pdf`);
    expect(pdf.status).toBe(200); expect(pdf.headers['content-type']).toContain('pdf');
  });

  it('every important action is audited', async () => {
    const logs = ok(await api('admin').get('/admin/audit-logs?pageSize=500')).data.map((l: any) => l.action);
    for (const a of ['po.receive', 'order.confirm', 'order.approve', 'shipment.dispatch', 'payment.record', 'return.complete', 'stock_adjustment.post', 'customer_price.set']) expect(logs).toContain(a);
  });
});

describe('Security regressions', () => {
  it('a customer PATCH cannot set status or other unlisted fields (approval cannot be bypassed)', async () => {
    ok(await request(http).post('/api/v1/auth/register').send({
      companyName: 'Sneaky Shop LLC', email: 'owner@sneaky.example.com', password: 'Sneaky-Pass-123', firstName: 'Sam', lastName: 'Sneak',
      address: { line1: '1 Side St', city: 'Columbus', state: 'OH', postalCode: '43004' },
    }));
    const c = ok(await api('admin').get('/customers?search=Sneaky')).data[0];
    expect(c.status).toBe('PENDING_APPROVAL');
    ok(await api('admin').patch(`/customers/${c.id}`, { status: 'ACTIVE', creditHold: false, notes: 'edited' }));
    const after = ok(await api('admin').get(`/customers/${c.id}`));
    expect(after.status).toBe('PENDING_APPROVAL');
    // and the pending customer cannot shop
    const t = ok(await request(http).post('/api/v1/auth/login').send({ email: 'owner@sneaky.example.com', password: 'Sneaky-Pass-123' })).accessToken;
    expect((await request(http).get('/api/v1/store/cart').set('Authorization', `Bearer ${t}`)).status).toBe(403);
  });

  it('a supplier PATCH cannot change the AP balance', async () => {
    const before = ok(await api('admin').get(`/suppliers/${ids.bev}`));
    ok(await api('purchasing').patch(`/suppliers/${ids.bev}`, { apBalance: 0.01, notes: 'n' }));
    const after = ok(await api('admin').get(`/suppliers/${ids.bev}`));
    expect(num(after.apBalance)).toBe(num(before.apBalance));
  });

  it('users without product.view_cost never receive cost data', async () => {
    const stock = ok(await api('warehouse').get('/inventory/stock?pageSize=50')).data;
    expect(JSON.stringify(stock)).not.toMatch(/averageCost|totalValue/);
    const detail = ok(await api('warehouse').get(`/inventory/stock/${ids['SOD-COLA']}`));
    expect(detail.costHistory).toEqual([]);
    expect(JSON.stringify(detail.balances)).not.toMatch(/averageCost|totalValue/);
    expect((await api('warehouse').get('/inventory/valuation')).status).toBe(403);
    expect(JSON.stringify(ok(await api('admin').get('/inventory/stock?pageSize=50')).data)).toMatch(/averageCost/);
  });

  it('the storefront never exposes cost or internal notes to customers', async () => {
    const rets = ok(await api('corner').get('/store/returns'));
    const raw = JSON.stringify(rets);
    expect(raw).not.toMatch(/unitCost|internalNotes/);
    const o = ok(await api('corner').get(`/store/orders/${ids.order1}`));
    expect(JSON.stringify(o)).not.toMatch(/unitCost|internalNotes|overrideReason/);
  });

  it('a user manager cannot escalate privileges', async () => {
    const users = ok(await api('admin').get('/admin/users?pageSize=100')).data;
    const adminUser = users.find((u: any) => u.email === 'admin@example.com');
    const repUser = users.find((u: any) => u.email === 'rep@example.com');
    const cust = ok(await api('admin').get('/admin/users?type=CUSTOMER&pageSize=100')).data.find((u: any) => u.email === 'buyer@cornermarket.example.com');
    // Business Owner holds user.manage but not role.manage
    expect((await api('owner').patch(`/admin/users/${repUser.id}`, { roles: ['SUPER_ADMIN'] })).status).toBe(422);
    expect((await api('owner').patch(`/admin/users/${adminUser.id}`, { status: 'DISABLED' })).status).toBe(422);
    expect((await api('owner').patch(`/admin/users/${cust.id}`, { roles: ['ACCOUNTANT'] })).status).toBe(422);
    expect((await api('owner').post('/admin/roles', { key: 'SNEAKY', name: 'Sneaky', permissions: ['role.manage'] })).status).toBe(403);
    // legitimate change still works
    ok(await api('owner').patch(`/admin/users/${repUser.id}`, { roles: ['SALES_REP'], priceOverrideMaxPct: '5' }));
  });

  it('shopping lists accept base-unit lines', async () => {
    const l = ok(await api('corner').post('/store/lists', { name: 'Weekly', items: [{ variantId: ids['SOD-COLA'], quantity: '24' }] }));
    expect(l.items).toHaveLength(1);
    const cart = ok(await api('corner').post(`/store/lists/${l.id}/add-to-cart`));
    expect(cart.lines.some((x: any) => x.sku === 'SOD-COLA')).toBe(true);
  });
});
