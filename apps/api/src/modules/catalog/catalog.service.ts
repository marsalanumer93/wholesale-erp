import { Injectable } from '@nestjs/common';
import { Prisma, ProductStatus, ProductType } from '@prisma/client';
import Papa from 'papaparse';
import bwipjs from 'bwip-js';
import { PrismaService, Tx } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { d } from '../../common/money';
import { BusinessRuleError, notFound } from '../../common/errors';

export interface VariantInput {
  id?: string; sku: string; barcode?: string | null; name?: string; options?: Record<string, string>; isDefault?: boolean;
  wholesalePrice: number | string; msrp?: number | string; standardCost?: number | string; minOrderQty?: number | string; orderMultiple?: number | string;
  minStockLevel?: number | string; reorderQty?: number | string; weightKg?: number | string; isActive?: boolean;
  units?: { unitId: string; conversionFactor: number | string; barcode?: string; isSellable?: boolean; isPurchasable?: boolean; isDefaultSales?: boolean; isDefaultPurchase?: boolean }[];
  bundleComponents?: { componentVariantId: string; quantity: number | string }[];
}
export interface ProductInput {
  name: string; slug?: string; description?: string; shortDescription?: string; type?: ProductType; status?: ProductStatus;
  categoryId?: string | null; brandId?: string | null; baseUnitId: string; taxable?: boolean; trackBatches?: boolean; trackExpiry?: boolean;
  isVisibleOnline?: boolean; attributes?: Record<string, string[]>; variants: VariantInput[];
}

export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 80);

/** GS1 check digit for EAN-13 / UPC */
export function ean13(base12: string) {
  const digits = base12.split('').map(Number);
  const sum = digits.reduce((a, n, i) => a + n * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + ((10 - (sum % 10)) % 10);
}

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async uniqueSlug(tx: Tx, base: string, excludeId?: string) {
    let slug = slugify(base) || 'product';
    for (let i = 2; await tx.product.findFirst({ where: { slug, id: excludeId ? { not: excludeId } : undefined } }); i++) slug = `${slugify(base)}-${i}`;
    return slug;
  }

  private variantData(v: VariantInput) {
    return {
      sku: v.sku.trim().toUpperCase(), barcode: v.barcode || null, name: v.name, options: v.options as Prisma.InputJsonValue, isDefault: !!v.isDefault,
      wholesalePrice: d(v.wholesalePrice), msrp: v.msrp !== undefined ? d(v.msrp) : null,
      standardCost: v.standardCost !== undefined ? d(v.standardCost) : undefined, minOrderQty: d(v.minOrderQty ?? 1),
      orderMultiple: v.orderMultiple !== undefined ? d(v.orderMultiple) : null, minStockLevel: d(v.minStockLevel ?? 0),
      reorderQty: d(v.reorderQty ?? 0), weightKg: v.weightKg !== undefined ? d(v.weightKg) : null, isActive: v.isActive ?? true,
    };
  }

  private async syncVariantChildren(tx: Tx, variantId: string, v: VariantInput, type: ProductType, baseUnitId: string) {
    if (v.units) {
      if (v.units.some((u) => u.unitId === baseUnitId)) throw new BusinessRuleError('BASE_UNIT_CONVERSION', 'The base unit is implicit (factor 1); do not list it as a conversion');
      await tx.productUnit.deleteMany({ where: { variantId } });
      for (const u of v.units) {
        if (d(u.conversionFactor).lte(0)) throw new BusinessRuleError('BAD_FACTOR', 'Conversion factor must be positive');
        await tx.productUnit.create({ data: { variantId, unitId: u.unitId, conversionFactor: d(u.conversionFactor), barcode: u.barcode || null, isSellable: u.isSellable ?? true, isPurchasable: u.isPurchasable ?? true, isDefaultSales: !!u.isDefaultSales, isDefaultPurchase: !!u.isDefaultPurchase } });
      }
    }
    if (type === 'BUNDLE') {
      if (!v.bundleComponents?.length) throw new BusinessRuleError('BUNDLE_EMPTY', 'A bundle needs components');
      if (v.bundleComponents.some((c) => c.componentVariantId === variantId)) throw new BusinessRuleError('BUNDLE_SELF', 'A bundle cannot contain itself');
      const comps = await tx.productVariant.findMany({ where: { id: { in: v.bundleComponents.map((c) => c.componentVariantId) } }, include: { product: true } });
      if (comps.some((c) => c.product.type === 'BUNDLE')) throw new BusinessRuleError('NESTED_BUNDLE', 'Bundles cannot contain bundles');
      await tx.productBundleComponent.deleteMany({ where: { bundleVariantId: variantId } });
      await tx.productBundleComponent.createMany({ data: v.bundleComponents.map((c) => ({ bundleVariantId: variantId, componentVariantId: c.componentVariantId, quantity: d(c.quantity) })) });
    }
  }

  async create(userId: string, input: ProductInput) {
    if (!input.variants?.length) throw new BusinessRuleError('NO_VARIANTS', 'A product needs at least one variant/SKU');
    if (!input.variants.some((v) => v.isDefault)) input.variants[0].isDefault = true;
    return this.prisma.run(async (tx) => {
      const product = await tx.product.create({
        data: {
          name: input.name, slug: await this.uniqueSlug(tx, input.slug ?? input.name), description: input.description, shortDescription: input.shortDescription,
          type: input.type ?? 'STANDARD', status: input.status ?? 'DRAFT', categoryId: input.categoryId, brandId: input.brandId, baseUnitId: input.baseUnitId,
          taxable: input.taxable ?? true, trackBatches: !!input.trackBatches, trackExpiry: !!input.trackExpiry, isVisibleOnline: input.isVisibleOnline ?? true,
          attributes: input.attributes as Prisma.InputJsonValue,
        },
      });
      for (const v of input.variants) {
        const variant = await tx.productVariant.create({ data: { ...this.variantData(v), productId: product.id } });
        await this.syncVariantChildren(tx, variant.id, v, product.type, product.baseUnitId);
        await tx.priceHistory.create({ data: { variantId: variant.id, priceType: 'STANDARD', newPrice: variant.wholesalePrice, changedById: userId, reason: 'Created' } });
      }
      await this.audit.log(tx, { userId, action: 'product.create', entityType: 'Product', entityId: product.id, after: input });
      return this.getInTx(tx, product.id);
    });
  }

  async update(userId: string, id: string, input: Partial<ProductInput>) {
    return this.prisma.run(async (tx) => {
      const before = await this.getInTx(tx, id);
      const product = await tx.product.update({
        where: { id },
        data: {
          name: input.name, slug: input.slug ? await this.uniqueSlug(tx, input.slug, id) : undefined, description: input.description,
          shortDescription: input.shortDescription, status: input.status, categoryId: input.categoryId, brandId: input.brandId,
          taxable: input.taxable, trackBatches: input.trackBatches, trackExpiry: input.trackExpiry, isVisibleOnline: input.isVisibleOnline,
          attributes: input.attributes as Prisma.InputJsonValue | undefined,
          // base unit can't change once stock exists: quantities are stored in it
          baseUnitId: input.baseUnitId && input.baseUnitId !== before.baseUnitId ? await this.assertNoStock(tx, id).then(() => input.baseUnitId) : undefined,
        },
      });
      for (const v of input.variants ?? []) {
        const data = this.variantData(v);
        if (v.id) {
          const old = before.variants.find((x) => x.id === v.id);
          if (!old) throw notFound('Variant', v.id);
          await tx.productVariant.update({ where: { id: v.id }, data });
          if (!d(old.wholesalePrice).equals(data.wholesalePrice))
            await tx.priceHistory.create({ data: { variantId: v.id, priceType: 'STANDARD', oldPrice: old.wholesalePrice, newPrice: data.wholesalePrice, changedById: userId } });
          await this.syncVariantChildren(tx, v.id, v, product.type, product.baseUnitId);
        } else {
          const nv = await tx.productVariant.create({ data: { ...data, productId: id } });
          await this.syncVariantChildren(tx, nv.id, v, product.type, product.baseUnitId);
        }
      }
      const after = await this.getInTx(tx, id);
      await this.audit.log(tx, { userId, action: 'product.update', entityType: 'Product', entityId: id, before, after });
      return after;
    });
  }

  private async assertNoStock(tx: Tx, productId: string) {
    const n = await tx.inventoryTransaction.count({ where: { variant: { productId } } });
    if (n) throw new BusinessRuleError('BASE_UNIT_LOCKED', 'Base unit cannot change after stock movements exist');
  }

  async archive(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const p = await tx.product.update({ where: { id }, data: { status: 'ARCHIVED', archivedAt: new Date() } });
      await this.audit.log(tx, { userId, action: 'product.archive', entityType: 'Product', entityId: id });
      return p;
    });
  }

  getInTx(tx: Tx | PrismaService, id: string) {
    return tx.product.findUniqueOrThrow({
      where: { id },
      include: {
        category: true, brand: true, baseUnit: true, images: { include: { file: true }, orderBy: { sortOrder: 'asc' } },
        variants: { where: { deletedAt: null }, include: { units: { include: { unit: true } }, bundleComponents: { include: { component: { select: { id: true, sku: true, name: true } } } }, priceTiers: true, balances: true } },
      },
    });
  }
  get(id: string) { return this.getInTx(this.prisma, id); }

  async list(q: { search?: string; categoryId?: string; brandId?: string; status?: ProductStatus; skip: number; take: number }) {
    const where: Prisma.ProductWhereInput = {
      deletedAt: null, categoryId: q.categoryId, brandId: q.brandId, status: q.status,
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { variants: { some: { OR: [{ sku: { contains: q.search, mode: 'insensitive' } }, { barcode: q.search }] } } }] } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.product.findMany({ where, skip: q.skip, take: q.take, orderBy: { name: 'asc' }, include: { category: true, brand: true, baseUnit: true, variants: { where: { deletedAt: null }, include: { balances: true, units: { include: { unit: true } } } }, images: { take: 1, include: { file: true } } } }),
      this.prisma.product.count({ where }),
    ]);
    return { data, total };
  }

  async lookupBarcode(code: string) {
    const v = await this.prisma.productVariant.findFirst({ where: { OR: [{ barcode: code }, { sku: code.toUpperCase() }] }, include: { product: true } });
    if (v) return { variant: v, unitId: v.product.baseUnitId, conversionFactor: 1 };
    const pu = await this.prisma.productUnit.findUnique({ where: { barcode: code }, include: { variant: { include: { product: true } } } });
    if (pu) return { variant: pu.variant, unitId: pu.unitId, conversionFactor: pu.conversionFactor };
    throw notFound('Barcode', code);
  }

  /** Assign an internal EAN-13 (prefix 2 = in-store/restricted range) to variants without a barcode. */
  async generateBarcode(userId: string, variantId: string) {
    const v = await this.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    if (v.barcode) return v;
    for (let i = 0; i < 5; i++) {
      const code = ean13('2' + String(Math.floor(Math.random() * 1e11)).padStart(11, '0'));
      if (!(await this.prisma.productVariant.findFirst({ where: { barcode: code } }))) {
        const r = await this.prisma.productVariant.update({ where: { id: variantId }, data: { barcode: code } });
        await this.audit.log(this.prisma, { userId, action: 'product.barcode_generate', entityType: 'ProductVariant', entityId: variantId, after: { barcode: code } });
        return r;
      }
    }
    throw new BusinessRuleError('BARCODE_EXHAUSTED', 'Could not allocate a unique barcode');
  }

  async barcodePng(text: string, type: 'ean13' | 'code128' = 'code128') {
    return bwipjs.toBuffer({ bcid: type, text, scale: 3, height: 12, includetext: true, textxalign: 'center' });
  }

  // ------------------------------------------------------ import / export
  static CSV_COLUMNS = ['product_name', 'sku', 'barcode', 'variant_name', 'category', 'brand', 'base_unit', 'wholesale_price', 'msrp', 'cost', 'min_order_qty', 'min_stock_level', 'reorder_qty', 'weight_kg', 'status', 'description', 'case_qty', 'box_qty', 'pallet_qty'];

  async exportCsv() {
    const rows = await this.prisma.productVariant.findMany({ where: { deletedAt: null, product: { deletedAt: null } }, include: { product: { include: { category: true, brand: true, baseUnit: true } }, units: { include: { unit: true } } }, orderBy: { sku: 'asc' } });
    const f = (v: (typeof rows)[number], code: string) => v.units.find((u) => u.unit.code === code)?.conversionFactor?.toString() ?? '';
    return Papa.unparse(rows.map((v) => ({
      product_name: v.product.name, sku: v.sku, barcode: v.barcode ?? '', variant_name: v.name ?? '', category: v.product.category?.name ?? '', brand: v.product.brand?.name ?? '',
      base_unit: v.product.baseUnit.code, wholesale_price: v.wholesalePrice.toString(), msrp: v.msrp?.toString() ?? '', cost: v.standardCost.toString(),
      min_order_qty: v.minOrderQty.toString(), min_stock_level: v.minStockLevel.toString(), reorder_qty: v.reorderQty.toString(), weight_kg: v.weightKg?.toString() ?? '',
      status: v.product.status, description: v.product.description ?? '', case_qty: f(v, 'CS'), box_qty: f(v, 'BOX'), pallet_qty: f(v, 'PLT'),
    })), { columns: CatalogService.CSV_COLUMNS });
  }

  /**
   * Upsert by SKU. Validates every row first and returns all errors without
   * writing anything (dry run), or imports all rows in one transaction.
   */
  async importCsv(userId: string, csv: string, dryRun = false) {
    const parsed = Papa.parse<Record<string, string>>(csv.trim(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
    const errors: { row: number; message: string }[] = parsed.errors.map((e) => ({ row: (e.row ?? 0) + 2, message: e.message }));
    const units = await this.prisma.unitOfMeasure.findMany();
    const unitBy = (c: string) => units.find((u) => u.code === c.toUpperCase());
    const seen = new Set<string>();
    parsed.data.forEach((r, i) => {
      const row = i + 2;
      if (!r.sku) errors.push({ row, message: 'sku is required' });
      if (r.sku && seen.has(r.sku.toUpperCase())) errors.push({ row, message: `duplicate sku ${r.sku} in file` });
      seen.add((r.sku ?? '').toUpperCase());
      if (!r.product_name) errors.push({ row, message: 'product_name is required' });
      if (!r.wholesale_price || isNaN(Number(r.wholesale_price)) || Number(r.wholesale_price) < 0) errors.push({ row, message: 'wholesale_price must be a non-negative number' });
      if (!unitBy(r.base_unit || 'EA')) errors.push({ row, message: `unknown base_unit ${r.base_unit}` });
      for (const k of ['msrp', 'cost', 'min_order_qty', 'min_stock_level', 'reorder_qty', 'weight_kg', 'case_qty', 'box_qty', 'pallet_qty'])
        if (r[k] && isNaN(Number(r[k]))) errors.push({ row, message: `${k} must be numeric` });
    });
    if (errors.length || dryRun) return { ok: errors.length === 0, rows: parsed.data.length, errors, created: 0, updated: 0 };

    let created = 0, updated = 0;
    await this.prisma.run(async (tx) => {
      for (const r of parsed.data) {
        const category = r.category ? await tx.category.upsert({ where: { slug: slugify(r.category) }, create: { name: r.category, slug: slugify(r.category) }, update: {} }) : null;
        const brand = r.brand ? await tx.brand.upsert({ where: { name: r.brand }, create: { name: r.brand, slug: slugify(r.brand) }, update: {} }) : null;
        const baseUnit = unitBy(r.base_unit || 'EA')!;
        const conv = [['CS', r.case_qty], ['BOX', r.box_qty], ['PLT', r.pallet_qty]].filter(([, v]) => v).map(([c, v]) => ({ unitId: unitBy(c!)!.id, conversionFactor: v! }));
        const variant: VariantInput = { sku: r.sku, barcode: r.barcode || null, name: r.variant_name || undefined, wholesalePrice: r.wholesale_price, msrp: r.msrp || undefined, standardCost: r.cost || undefined, minOrderQty: r.min_order_qty || 1, minStockLevel: r.min_stock_level || 0, reorderQty: r.reorder_qty || 0, weightKg: r.weight_kg || undefined, units: conv.length ? conv : undefined };
        const existing = await tx.productVariant.findUnique({ where: { sku: r.sku.toUpperCase() }, include: { product: true } });
        if (existing) {
          const data = this.variantData(variant);
          await tx.productVariant.update({ where: { id: existing.id }, data: { ...data, isDefault: existing.isDefault } });
          if (!d(existing.wholesalePrice).equals(data.wholesalePrice)) await tx.priceHistory.create({ data: { variantId: existing.id, priceType: 'STANDARD', oldPrice: existing.wholesalePrice, newPrice: data.wholesalePrice, changedById: userId, reason: 'CSV import' } });
          await tx.product.update({ where: { id: existing.productId }, data: { name: r.product_name, description: r.description || undefined, categoryId: category?.id, brandId: brand?.id, status: (r.status as ProductStatus) || undefined } });
          await this.syncVariantChildren(tx, existing.id, variant, existing.product.type, existing.product.baseUnitId);
          updated++;
        } else {
          // group variants by product_name: attach to an existing product of the same name if created in this import
          let product = await tx.product.findFirst({ where: { name: r.product_name, deletedAt: null } });
          if (!product) product = await tx.product.create({ data: { name: r.product_name, slug: await this.uniqueSlug(tx, r.product_name), description: r.description || null, categoryId: category?.id, brandId: brand?.id, baseUnitId: baseUnit.id, status: (r.status as ProductStatus) || 'ACTIVE' } });
          const isFirst = (await tx.productVariant.count({ where: { productId: product.id } })) === 0;
          const v = await tx.productVariant.create({ data: { ...this.variantData(variant), isDefault: isFirst, productId: product.id } });
          await this.syncVariantChildren(tx, v.id, variant, product.type, product.baseUnitId);
          created++;
        }
      }
      await this.audit.log(tx, { userId, action: 'product.import', entityType: 'Product', metadata: { rows: parsed.data.length, created, updated } });
    }, { timeout: 300_000 });
    return { ok: true, rows: parsed.data.length, errors: [], created, updated };
  }
}
