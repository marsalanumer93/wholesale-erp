/* eslint-disable no-console */
import { PrismaClient, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PERMISSIONS, DEFAULT_ROLES } from '../src/common/auth/permissions';
import { SYSTEM_ACCOUNTS } from '../src/modules/accounting/accounts';

const prisma = new PrismaClient();
const D = (v: number | string) => new Prisma.Decimal(v);

/**
 * Idempotent seed. Reference data (permissions, roles, chart of accounts,
 * units, warehouse, settings) is always ensured. Demo data (users, catalog,
 * customers, suppliers) only when SEED_DEMO !== 'false'.
 */
async function main() {
  // --- permissions & roles
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { key }, create: { key, description, module: key.split('.')[0] }, update: { description } });
  }
  const allPerms = await prisma.permission.findMany();
  for (const [key, r] of Object.entries(DEFAULT_ROLES)) {
    const role = await prisma.role.upsert({ where: { key }, create: { key, name: r.name, isSystem: true }, update: { name: r.name } });
    const existing = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existing === 0 || key === 'SUPER_ADMIN') {
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      await prisma.rolePermission.createMany({ data: allPerms.filter((p) => (r.permissions as string[]).includes(p.key)).map((p) => ({ roleId: role.id, permissionId: p.id })) });
    }
  }

  // --- chart of accounts
  for (const [systemKey, a] of Object.entries(SYSTEM_ACCOUNTS)) {
    await prisma.financialAccount.upsert({ where: { code: a.code }, create: { ...a, systemKey }, update: { name: a.name, systemKey } });
  }
  const expAcct = async (code: string) => (await prisma.financialAccount.findUniqueOrThrow({ where: { code } })).id;
  for (const [name, code] of [['Rent', '6300'], ['Payroll', '6400'], ['Utilities', '6500'], ['Freight & Delivery', '6100'], ['Office & General', '6000']] as const) {
    await prisma.expenseCategory.upsert({ where: { name }, create: { name, accountId: await expAcct(code) }, update: {} });
  }

  // --- units
  const units: Record<string, string> = { EA: 'Piece', BOX: 'Box', CS: 'Case', PLT: 'Pallet', KG: 'Kilogram', LB: 'Pound', L: 'Litre' };
  for (const [code, name] of Object.entries(units)) await prisma.unitOfMeasure.upsert({ where: { code }, create: { code, name }, update: {} });
  const unit = async (code: string) => (await prisma.unitOfMeasure.findUniqueOrThrow({ where: { code } })).id;

  // --- warehouse, bins, settings, tax
  const wh = await prisma.warehouse.upsert({ where: { code: 'MAIN' }, create: { code: 'MAIN', name: 'Main Warehouse', addressLine1: '100 Distribution Way', city: 'Columbus', state: 'OH', postalCode: '43004' }, update: {} });
  for (const aisle of ['A', 'B', 'C']) for (const shelf of ['01', '02', '03']) {
    const code = `${aisle}-${shelf}`;
    await prisma.warehouseLocation.upsert({ where: { warehouseId_code: { warehouseId: wh.id, code } }, create: { warehouseId: wh.id, code, type: 'SHELF' }, update: {} });
  }
  for (const code of ['RECEIVING', 'QUARANTINE', 'SHIPPING']) await prisma.warehouseLocation.upsert({ where: { warehouseId_code: { warehouseId: wh.id, code } }, create: { warehouseId: wh.id, code, type: code === 'QUARANTINE' ? 'QUARANTINE' : 'DOCK', isPickable: false }, update: {} });
  if (!(await prisma.companySettings.findFirst())) {
    await prisma.companySettings.create({ data: { companyName: 'Acme Wholesale Supply', legalName: 'Acme Wholesale Supply LLC', email: 'orders@example.com', phone: '(555) 010-2000', addressLine1: '100 Distribution Way', city: 'Columbus', state: 'OH', postalCode: '43004', defaultWarehouseId: wh.id, requireOrderApprovalAbove: D(25000), requirePoApprovalAbove: D(5000), defaultCreditLimit: D(5000), lowStockEmailRecipients: [], invoiceFooter: 'Thank you for your business. Late payments are subject to 1.5% monthly finance charge.' } });
  }
  await prisma.taxRate.upsert({ where: { code: 'OH-STD' }, create: { code: 'OH-STD', name: 'Ohio sales tax', rate: D('0.0725'), jurisdiction: 'OH', isDefault: true }, update: {} });

  // --- Super Admin (always)
  const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD ?? 'ChangeMe123!', 12);
  const roleId = async (key: string) => (await prisma.role.findUniqueOrThrow({ where: { key } })).id;
  const mkEmployee = async (email: string, first: string, last: string, role: string, code: string, extra: Partial<Prisma.EmployeeCreateWithoutUserInput> = {}) =>
    prisma.user.upsert({
      where: { email }, update: {},
      create: { email, passwordHash: hash, firstName: first, lastName: last, type: 'EMPLOYEE', roles: { create: { roleId: await roleId(role) } }, employee: { create: { employeeCode: code, jobTitle: DEFAULT_ROLES[role].name, ...extra } } },
      include: { employee: true },
    });
  await mkEmployee(process.env.ADMIN_EMAIL ?? 'admin@example.com', 'System', 'Administrator', 'SUPER_ADMIN', 'E0001');

  if (process.env.SEED_DEMO === 'false') return console.log('Seeded reference data');

  // --- demo staff (one per role)
  await mkEmployee('owner@example.com', 'Olivia', 'Owner', 'BUSINESS_OWNER', 'E0002');
  await mkEmployee('ops@example.com', 'Omar', 'Operations', 'OPERATIONS_MANAGER', 'E0003');
  await mkEmployee('salesmgr@example.com', 'Sara', 'Manager', 'SALES_MANAGER', 'E0004', { priceOverrideMaxPct: D(25) });
  const rep = await mkEmployee('rep@example.com', 'Ray', 'Rep', 'SALES_REP', 'E0005', { priceOverrideMaxPct: D(5) });
  await mkEmployee('inventory@example.com', 'Ian', 'Inventory', 'INVENTORY_MANAGER', 'E0006');
  await mkEmployee('warehouse@example.com', 'Wendy', 'Warehouse', 'WAREHOUSE_STAFF', 'E0007', { isDriver: true, vehiclePlate: 'TRK-01' });
  await mkEmployee('purchasing@example.com', 'Paul', 'Purchasing', 'PURCHASING_MANAGER', 'E0008', { poApprovalLimit: D(50000) });
  await mkEmployee('accounting@example.com', 'Alice', 'Accountant', 'ACCOUNTANT', 'E0009');

  // --- catalog
  const ea = await unit('EA'), box = await unit('BOX'), cs = await unit('CS'), plt = await unit('PLT');
  const cat = async (name: string, parent?: string) => {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return prisma.category.upsert({ where: { slug }, create: { name, slug, parentId: parent ?? null }, update: {} });
  };
  const bev = await cat('Beverages'), water = await cat('Bottled Water', bev.id), soda = await cat('Soft Drinks', bev.id);
  const snacks = await cat('Snacks'), clean = await cat('Janitorial'), paper = await cat('Paper Goods');
  const brand = async (name: string) => prisma.brand.upsert({ where: { name }, create: { name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') }, update: {} });
  const [aqua, fizz, crunch, sparkle, softy] = await Promise.all(['AquaPure', 'FizzCo', 'CrunchTime', 'SparkleClean', 'SoftTouch'].map(brand));

  const products: { name: string; sku: string; cat: string; brand: string; price: number; cost: number; units: [string, number][]; min: number; reorder: number; moq?: number; batch?: boolean; desc: string }[] = [
    { name: 'Spring Water 500ml', sku: 'WAT-500', cat: water.id, brand: aqua.id, price: 0.32, cost: 0.18, units: [[cs, 24], [plt, 1728]], min: 2400, reorder: 4800, moq: 24, batch: true, desc: 'Natural spring water, 500ml PET bottle.' },
    { name: 'Spring Water 1.5L', sku: 'WAT-1500', cat: water.id, brand: aqua.id, price: 0.69, cost: 0.41, units: [[cs, 12], [plt, 720]], min: 1200, reorder: 2400, moq: 12, batch: true, desc: 'Family size spring water.' },
    { name: 'Cola 355ml Can', sku: 'SOD-COLA', cat: soda.id, brand: fizz.id, price: 0.45, cost: 0.27, units: [[cs, 24], [plt, 2016]], min: 2400, reorder: 4800, moq: 24, batch: true, desc: 'Classic cola, 355ml can.' },
    { name: 'Lemon-Lime Soda 355ml Can', sku: 'SOD-LIME', cat: soda.id, brand: fizz.id, price: 0.45, cost: 0.26, units: [[cs, 24]], min: 1200, reorder: 2400, moq: 24, batch: true, desc: 'Crisp lemon-lime soda.' },
    { name: 'Sea Salt Potato Chips 28g', sku: 'SNK-CHIP', cat: snacks.id, brand: crunch.id, price: 0.38, cost: 0.21, units: [[box, 50], [cs, 200]], min: 1000, reorder: 2000, moq: 50, desc: 'Kettle cooked chips, single serve.' },
    { name: 'Granola Bar 40g', sku: 'SNK-GRAN', cat: snacks.id, brand: crunch.id, price: 0.55, cost: 0.30, units: [[box, 24], [cs, 144]], min: 720, reorder: 1440, moq: 24, desc: 'Oats & honey granola bar.' },
    { name: 'All-Purpose Cleaner 1gal', sku: 'JAN-APC', cat: clean.id, brand: sparkle.id, price: 6.90, cost: 3.85, units: [[cs, 4]], min: 40, reorder: 80, moq: 4, desc: 'Concentrated cleaner, 1 gallon jug.' },
    { name: 'Nitrile Gloves (100)', sku: 'JAN-GLOV', cat: clean.id, brand: sparkle.id, price: 7.25, cost: 4.10, units: [[cs, 10]], min: 50, reorder: 100, desc: 'Powder-free nitrile gloves, box of 100, size L.' },
    { name: 'Paper Towel Roll', sku: 'PAP-TOWL', cat: paper.id, brand: softy.id, price: 1.15, cost: 0.62, units: [[cs, 30]], min: 300, reorder: 600, moq: 30, desc: '2-ply kitchen roll.' },
    { name: 'Toilet Tissue Roll', sku: 'PAP-TISS', cat: paper.id, brand: softy.id, price: 0.58, cost: 0.31, units: [[cs, 48]], min: 480, reorder: 960, moq: 48, desc: '2-ply, 500 sheets.' },
  ];
  const variantIds: Record<string, string> = {};
  for (const p of products) {
    const existing = await prisma.productVariant.findUnique({ where: { sku: p.sku } });
    if (existing) { variantIds[p.sku] = existing.id; continue; }
    const prod = await prisma.product.create({
      data: {
        name: p.name, slug: p.sku.toLowerCase(), description: p.desc, shortDescription: p.desc, status: 'ACTIVE', categoryId: p.cat, brandId: p.brand, baseUnitId: ea, trackBatches: !!p.batch, trackExpiry: !!p.batch,
        variants: { create: { sku: p.sku, isDefault: true, wholesalePrice: D(p.price), msrp: D((p.price * 1.8).toFixed(2)), standardCost: D(p.cost), minOrderQty: D(p.moq ?? 1), minStockLevel: D(p.min), reorderQty: D(p.reorder), barcode: `20000000${String(Object.keys(variantIds).length + 10).padStart(4, '0')}0`,
          units: { create: p.units.map(([unitId, f], i) => ({ unitId, conversionFactor: D(f), isDefaultSales: i === 0, isDefaultPurchase: i === 0 })) } } },
      },
      include: { variants: true },
    });
    variantIds[p.sku] = prod.variants[0].id;
    await prisma.productPriceTier.createMany({ data: [{ variantId: prod.variants[0].id, minQuantity: D(p.reorder), unitPrice: D((p.price * 0.95).toFixed(4)) }, { variantId: prod.variants[0].id, minQuantity: D(p.reorder * 4), unitPrice: D((p.price * 0.9).toFixed(4)) }] });
  }
  // bundle: Office Breakroom Kit
  if (!(await prisma.productVariant.findUnique({ where: { sku: 'KIT-BREAK' } }))) {
    await prisma.product.create({ data: { name: 'Breakroom Starter Kit', slug: 'breakroom-starter-kit', type: 'BUNDLE', status: 'ACTIVE', categoryId: paper.id, baseUnitId: ea, description: '24 waters, 24 colas, 12 paper towels.',
      variants: { create: { sku: 'KIT-BREAK', isDefault: true, wholesalePrice: D(29.5), bundleComponents: { create: [{ componentVariantId: variantIds['WAT-500'], quantity: D(24) }, { componentVariantId: variantIds['SOD-COLA'], quantity: D(24) }, { componentVariantId: variantIds['PAP-TOWL'], quantity: D(12) }] } } } } });
  }

  // --- suppliers
  const sup = async (code: string, name: string, email: string) => prisma.supplier.upsert({ where: { code }, create: { code, name, email, contactName: 'Accounts', paymentTerms: 'NET_30', leadTimeDays: 7, city: 'Chicago', state: 'IL' }, update: {} });
  const s1 = await sup('S000001', 'Great Lakes Beverage Distributors', 'ap@glbd.example.com');
  const s2 = await sup('S000002', 'Midwest Paper & Janitorial', 'sales@mpj.example.com');
  for (const [sku, s] of [['WAT-500', s1], ['WAT-1500', s1], ['SOD-COLA', s1], ['SOD-LIME', s1], ['SNK-CHIP', s1], ['SNK-GRAN', s1], ['JAN-APC', s2], ['JAN-GLOV', s2], ['PAP-TOWL', s2], ['PAP-TISS', s2]] as const) {
    const p = products.find((x) => x.sku === sku)!;
    await prisma.supplierProduct.upsert({ where: { supplierId_variantId_effectiveFrom: { supplierId: s.id, variantId: variantIds[sku], effectiveFrom: new Date('2026-01-01') } }, create: { supplierId: s.id, variantId: variantIds[sku], unitCost: D(p.cost), effectiveFrom: new Date('2026-01-01'), isPreferred: true }, update: {} });
  }

  // --- customers
  const custRole = await roleId('CUSTOMER');
  const mkCustomer = async (code: string, name: string, email: string, terms: 'NET_30' | 'NET_15' | 'PREPAID', limit: number) => {
    const c = await prisma.customer.upsert({
      where: { code }, update: {},
      create: { code, companyName: name, email, status: 'ACTIVE', paymentTerms: terms, salesRepId: rep.employee!.id, approvedAt: new Date(), creditAccount: { create: { creditLimit: D(limit) } },
        addresses: { create: [{ type: 'BILLING', isDefault: true, line1: '42 Commerce St', city: 'Columbus', state: 'OH', postalCode: '43215' }, { type: 'SHIPPING', isDefault: true, line1: '42 Commerce St', city: 'Columbus', state: 'OH', postalCode: '43215', deliveryNotes: 'Dock door 3, before 2pm' }] },
        contacts: { create: { name: 'Purchasing Dept', email, isPrimary: true, receivesInvoices: true } } },
    });
    await prisma.user.upsert({ where: { email }, update: {}, create: { email, passwordHash: hash, firstName: name.split(' ')[0], lastName: 'Buyer', type: 'CUSTOMER', customerId: c.id, roles: { create: { roleId: custRole } } } });
    return c;
  };
  const corner = await mkCustomer('C000001', 'Corner Market Co', 'buyer@cornermarket.example.com', 'NET_30', 10000);
  await mkCustomer('C000002', 'Downtown Deli LLC', 'orders@downtowndeli.example.com', 'NET_15', 3000);
  await mkCustomer('C000003', 'Campus Vending Inc', 'ap@campusvending.example.com', 'PREPAID', 0);
  const ss = await prisma.customer.count({ where: { id: corner.id, prices: { some: {} } } });
  if (!ss) {
    await prisma.customerPrice.createMany({ data: [
      { customerId: corner.id, variantId: variantIds['WAT-500'], unitPrice: D(0.29), minQuantity: D(1), notes: 'Annual contract 2026' },
      { customerId: corner.id, variantId: variantIds['WAT-500'], unitPrice: D(0.27), minQuantity: D(1728), notes: 'Pallet price' },
      { customerId: corner.id, variantId: variantIds['SOD-COLA'], unitPrice: D(0.41), minQuantity: D(1), effectiveTo: new Date('2027-12-31') },
    ] });
  }
  // Seeded rows use fixed codes; move the document sequences past them so new records never collide.
  const syncSeq = async (key: string, prefix: string, table: 'customers' | 'suppliers') => {
    const [{ max }] = await prisma.$queryRawUnsafe<{ max: number | null }[]>(`SELECT MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::int) AS max FROM ${table} WHERE code LIKE $1`, `${prefix}%`);
    if (!max) return;
    await prisma.$executeRaw`INSERT INTO document_sequences (key, prefix, "nextValue", padding, "updatedAt") VALUES (${key}, ${prefix}, ${max + 1}, 6, now())
      ON CONFLICT (key) DO UPDATE SET "nextValue" = GREATEST(document_sequences."nextValue", ${max + 1}), "updatedAt" = now()`;
  };
  await syncSeq('CUSTOMER', 'C', 'customers');
  await syncSeq('SUPPLIER', 'S', 'suppliers');
  console.log('Seeded reference + demo data. Default password for all demo users:', process.env.ADMIN_PASSWORD ?? 'ChangeMe123!');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
