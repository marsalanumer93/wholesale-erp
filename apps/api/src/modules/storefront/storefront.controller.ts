import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { AddressType, DeliveryMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { d, Dec, money, sum, ZERO } from '../../common/money';
import { BusinessRuleError, forbidden, notFound } from '../../common/errors';
import { PricingService } from '../pricing/pricing.service';
import { OrdersService } from '../sales/orders.service';
import { BillingService } from '../sales/billing.service';
import { ReturnsService } from '../sales/returns.service';
import { CreditService } from '../customers/credit.service';
import { StripeService } from '../payments/stripe.service';
import { PdfService } from '../documents/pdf.service';
import { NotificationsService } from '../notifications/notifications.service';
import { templates } from '../notifications/mail.service';

class CatalogQuery extends PageQuery {
  @IsOptional() @IsString() category?: string; @IsOptional() @IsString() brand?: string; @IsOptional() @IsString() inStock?: string;
  @IsOptional() @IsIn(['name', 'newest', 'price_asc', 'price_desc']) order?: string;
}
class CartItemDto { @IsUUID() variantId: string; @IsOptional() @IsUUID() unitId?: string; @IsDecimalLike() quantity: number | string }
class QtyDto { @IsDecimalLike() quantity: number | string }
class CheckoutDto {
  @IsOptional() @IsUUID() billingAddressId?: string; @IsOptional() @IsUUID() shippingAddressId?: string; @IsOptional() @IsEnum(DeliveryMethod) deliveryMethod?: DeliveryMethod;
  @IsOptional() @IsString() customerPo?: string; @IsOptional() @IsString() notes?: string; @IsIn(['ON_ACCOUNT', 'CARD', 'ACH']) paymentMethod: 'ON_ACCOUNT' | 'CARD' | 'ACH'; @IsOptional() @IsString() discountCode?: string;
}
class ListDto { @IsString() name: string; @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CartItemDto) items?: CartItemDto[] }
class StoreAddressDto {
  @IsEnum(AddressType) type: AddressType; @IsString() line1: string; @IsOptional() @IsString() line2?: string; @IsString() city: string; @IsString() state: string; @IsString() postalCode: string;
  @IsOptional() @IsString() attention?: string; @IsOptional() @IsString() phone?: string; @IsOptional() @IsBoolean() isDefault?: boolean;
}
class ReturnLineDto { @IsUUID() salesOrderItemId: string; @IsDecimalLike() baseQuantity: number | string }
class ReturnRequestDto { @IsUUID() salesOrderId: string; @IsString() reason: string; @IsArray() @ValidateNested({ each: true }) @Type(() => ReturnLineDto) items: ReturnLineDto[]; @IsOptional() @IsString() notes?: string }

/**
 * B2B storefront API. Prices are resolved per logged-in customer; guests and
 * unapproved accounts see no prices when `hidePricesFromGuests` is on.
 */
@ApiTags('Storefront') @ApiBearerAuth()
@Controller('store')
export class StorefrontController {
  constructor(
    private readonly prisma: PrismaService, private readonly pricing: PricingService, private readonly orders: OrdersService,
    private readonly billing: BillingService, private readonly returns: ReturnsService, private readonly credit: CreditService,
    private readonly stripe: StripeService, private readonly pdf: PdfService, private readonly notify: NotificationsService,
  ) {}

  private async canSeePrices(u?: AuthUser) {
    if (u?.permissions.has('store.shop') || u?.type === 'EMPLOYEE') return true;
    const s = await this.prisma.companySettings.findFirst();
    return !(s?.hidePricesFromGuests ?? true);
  }
  private customerOf(u: AuthUser) { if (!u.customerId) throw forbidden('Customer account required'); return u.customerId; }

  @Public() @Get('settings')
  async settings() {
    const s = await this.prisma.companySettings.findFirst();
    return { companyName: s?.companyName, hidePricesFromGuests: s?.hidePricesFromGuests, requireCustomerApproval: s?.requireCustomerApproval, phone: s?.phone, email: s?.email, onlinePayments: this.stripe.enabled };
  }
  @Public() @Get('categories')
  categories() { return this.prisma.category.findMany({ where: { deletedAt: null, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, slug: true, parentId: true } }); }
  @Public() @Get('brands')
  brands() { return this.prisma.brand.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true } }); }

  @Public() @Get('products')
  async products(@Query() q: CatalogQuery, @CurrentUser() u?: AuthUser) {
    const where: Prisma.ProductWhereInput = {
      deletedAt: null, status: 'ACTIVE', isVisibleOnline: true,
      ...(q.category ? { category: { OR: [{ slug: q.category }, { parent: { slug: q.category } }] } } : {}),
      ...(q.brand ? { brand: { slug: q.brand } } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { description: { contains: q.search, mode: 'insensitive' } }, { variants: { some: { OR: [{ sku: { contains: q.search, mode: 'insensitive' } }, { barcode: q.search }] } } }] } : {}),
      ...(q.inStock === 'true' ? { variants: { some: { balances: { some: { onHandQty: { gt: 0 } } } } } } : {}),
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput = q.order === 'newest' ? { createdAt: 'desc' } : { name: 'asc' };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({ where, ...pageArgs(q), orderBy, include: { brand: { select: { name: true } }, category: { select: { name: true, slug: true } }, baseUnit: true, images: { take: 1, orderBy: { sortOrder: 'asc' }, include: { file: true } }, variants: { where: { deletedAt: null, isActive: true }, include: { balances: true, units: { where: { isSellable: true }, include: { unit: true } } } } } }),
      this.prisma.product.count({ where }),
    ]);
    const showPrices = await this.canSeePrices(u);
    const data = await Promise.all(rows.map((p) => this.present(p, showPrices ? u?.customerId ?? null : undefined)));
    if (q.order === 'price_asc' || q.order === 'price_desc') data.sort((a, b) => (Number(a.fromPrice ?? 0) - Number(b.fromPrice ?? 0)) * (q.order === 'price_asc' ? 1 : -1));
    return paged(data, total, q);
  }

  @Public() @Get('products/:slug')
  async product(@Param('slug') slug: string, @CurrentUser() u?: AuthUser) {
    const p = await this.prisma.product.findFirst({ where: { slug, deletedAt: null, status: 'ACTIVE', isVisibleOnline: true }, include: { brand: true, category: true, baseUnit: true, images: { orderBy: { sortOrder: 'asc' }, include: { file: true } }, variants: { where: { deletedAt: null, isActive: true }, include: { balances: true, units: { where: { isSellable: true }, include: { unit: true } }, priceTiers: true, bundleComponents: { include: { component: { select: { sku: true, name: true, product: { select: { name: true } } } } } } } } } });
    if (!p) throw notFound('Product', slug);
    return this.present(p, (await this.canSeePrices(u)) ? u?.customerId ?? null : undefined, true);
  }

  /** customerId: string → customer prices; null → standard prices (staff/public allowed); undefined → hide prices. */
  private async present(p: any, customerId: string | null | undefined, detail = false) {
    const variants = await Promise.all(p.variants.map(async (v: any) => {
      const available = sum(v.balances.map((b: any) => d(b.onHandQty).minus(d(b.reservedQty))));
      let price = null;
      if (customerId !== undefined) {
        const r = await this.pricing.resolve({ customerId, variantId: v.id });
        price = { unitPrice: r.unitPrice, listUnitPrice: r.listUnitPrice, source: r.source, minOrderQty: r.minOrderBaseQty, nextBreak: r.nextBreak,
          units: await Promise.all(v.units.map(async (pu: any) => ({ unitId: pu.unitId, code: pu.unit.code, name: pu.unit.name, factor: pu.conversionFactor, unitPrice: (await this.pricing.resolve({ customerId, variantId: v.id, unitId: pu.unitId })).unitPrice }))),
          tiers: detail ? v.priceTiers.filter((t: any) => !t.effectiveTo || t.effectiveTo > new Date()).map((t: any) => ({ minQuantity: t.minQuantity, unitPrice: t.unitPrice })) : undefined };
      }
      return { id: v.id, sku: v.sku, name: v.name, options: v.options, barcode: detail ? v.barcode : undefined, available: Dec.max(ZERO, available), inStock: available.gt(0), price,
        units: v.units.map((pu: any) => ({ unitId: pu.unitId, code: pu.unit.code, name: pu.unit.name, factor: pu.conversionFactor })), bundle: detail ? v.bundleComponents : undefined };
    }));
    const prices = variants.map((v) => v.price?.unitPrice).filter(Boolean) as Dec[];
    return {
      id: p.id, name: p.name, slug: p.slug, shortDescription: p.shortDescription, description: detail ? p.description : undefined, type: p.type,
      brand: p.brand?.name, category: p.category ? { name: p.category.name, slug: p.category.slug } : null, baseUnit: { id: p.baseUnit.id, code: p.baseUnit.code, name: p.baseUnit.name },
      images: p.images.map((i: any) => ({ fileId: i.fileId, key: i.file.key, alt: i.altText })), attributes: detail ? p.attributes : undefined,
      fromPrice: prices.length ? Dec.min(...prices) : null, pricesHidden: customerId === undefined, variants,
    };
  }

  // ---------------------------------------------------------------- cart
  private async activeCart(u: AuthUser) {
    const customerId = this.customerOf(u);
    return (await this.prisma.cart.findFirst({ where: { userId: u.id, isActive: true } })) ?? this.prisma.cart.create({ data: { userId: u.id, customerId } });
  }

  @Get('cart') @RequirePermissions('store.shop')
  async cart(@CurrentUser() u: AuthUser) {
    const cart = await this.activeCart(u);
    const items = await this.prisma.cartItem.findMany({ where: { cartId: cart.id }, include: { variant: { include: { product: { include: { images: { take: 1, include: { file: true } } } }, balances: true } }, unit: true }, orderBy: { addedAt: 'asc' } });
    const lines = await Promise.all(items.map(async (i) => {
      const r = await this.pricing.resolve({ customerId: u.customerId, variantId: i.variantId, unitId: i.unitId, quantity: i.quantity });
      const available = sum(i.variant.balances.map((b) => d(b.onHandQty).minus(d(b.reservedQty))));
      const warnings: string[] = [];
      if (r.baseQuantity.lt(r.minOrderBaseQty)) warnings.push(`Minimum order is ${r.minOrderBaseQty} ${i.unit.code === 'EA' ? 'units' : 'base units'}`);
      if (i.variant.orderMultiple && !r.baseQuantity.mod(d(i.variant.orderMultiple)).isZero()) warnings.push(`Order in multiples of ${i.variant.orderMultiple}`);
      if (available.lt(r.baseQuantity)) warnings.push(available.gt(0) ? `Only ${available} in stock — the rest will be backordered` : 'Out of stock — will be backordered');
      if (i.variant.product.status !== 'ACTIVE') warnings.push('No longer available');
      return { id: i.id, variantId: i.variantId, sku: i.variant.sku, name: i.variant.product.name, variantName: i.variant.name, slug: i.variant.product.slug, image: i.variant.product.images[0]?.fileId,
        unit: { id: i.unitId, code: i.unit.code }, quantity: i.quantity, unitPrice: r.unitPrice, listUnitPrice: r.listUnitPrice, priceSource: r.source, lineTotal: money(r.unitPrice.mul(d(i.quantity))), nextBreak: r.nextBreak, warnings };
    }));
    const subtotal = money(sum(lines.map((l) => l.lineTotal)));
    const credit = await this.credit.position(u.customerId!);
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: u.customerId! }, include: { addresses: { where: { deletedAt: null } } } });
    return { id: cart.id, lines, subtotal, itemCount: lines.length, paymentTerms: customer.paymentTerms, availableCredit: customer.paymentTerms === 'PREPAID' ? null : credit.available, addresses: customer.addresses, canCheckout: lines.length > 0 && lines.every((l) => !l.warnings.some((w) => w.startsWith('Minimum') || w.startsWith('Order in') || w.startsWith('No longer'))) };
  }

  @Post('cart/items') @RequirePermissions('store.shop')
  async addItem(@Body() b: CartItemDto, @CurrentUser() u: AuthUser) {
    const cart = await this.activeCart(u);
    const v = await this.prisma.productVariant.findFirst({ where: { id: b.variantId, deletedAt: null, isActive: true, product: { status: 'ACTIVE', isVisibleOnline: true } }, include: { product: true } });
    if (!v) throw notFound('Product', b.variantId);
    const unitId = b.unitId ?? v.product.baseUnitId;
    const q = d(b.quantity);
    if (q.lte(0)) throw new BusinessRuleError('BAD_QTY', 'Quantity must be positive');
    await this.prisma.cartItem.upsert({ where: { cartId_variantId_unitId: { cartId: cart.id, variantId: v.id, unitId } }, create: { cartId: cart.id, variantId: v.id, unitId, quantity: q }, update: { quantity: { increment: q } } });
    return this.cart(u);
  }
  @Patch('cart/items/:id') @RequirePermissions('store.shop')
  async setQty(@Param('id', ParseUUIDPipe) id: string, @Body() b: QtyDto, @CurrentUser() u: AuthUser) {
    const cart = await this.activeCart(u);
    if (d(b.quantity).lte(0)) await this.prisma.cartItem.deleteMany({ where: { id, cartId: cart.id } });
    else await this.prisma.cartItem.updateMany({ where: { id, cartId: cart.id }, data: { quantity: d(b.quantity) } });
    return this.cart(u);
  }
  @Delete('cart/items/:id') @RequirePermissions('store.shop')
  async removeItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const cart = await this.activeCart(u);
    await this.prisma.cartItem.deleteMany({ where: { id, cartId: cart.id } });
    return this.cart(u);
  }

  @Post('checkout') @RequirePermissions('store.shop')
  async checkout(@Body() b: CheckoutDto, @CurrentUser() u: AuthUser) {
    const cart = await this.activeCart(u);
    const items = await this.prisma.cartItem.findMany({ where: { cartId: cart.id } });
    if (!items.length) throw new BusinessRuleError('CART_EMPTY', 'Your cart is empty');
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: this.customerOf(u) } });
    if (b.paymentMethod === 'ON_ACCOUNT' && customer.paymentTerms === 'PREPAID') throw new BusinessRuleError('NO_CREDIT_TERMS', 'Your account requires payment at checkout');
    const order = await this.orders.create(u, {
      customerId: customer.id, channel: 'ONLINE', items: items.map((i) => ({ variantId: i.variantId, unitId: i.unitId, quantity: i.quantity.toString() })),
      billingAddressId: b.billingAddressId, shippingAddressId: b.shippingAddressId, deliveryMethod: b.deliveryMethod, customerPo: b.customerPo, notes: b.notes, discountCode: b.discountCode,
      paymentTerms: b.paymentMethod === 'ON_ACCOUNT' ? customer.paymentTerms : 'PREPAID',
    });
    await this.prisma.cart.update({ where: { id: cart.id }, data: { isActive: false } });
    let payment = null;
    if (b.paymentMethod !== 'ON_ACCOUNT') {
      payment = await this.stripe.createIntent(u.id, { customerId: customer.id, salesOrderId: order.id, method: b.paymentMethod });
      // Prepaid order is submitted now; it is fulfilled once the webhook confirms payment (order.amountPaid).
    }
    const submitted = await this.orders.submit(u, order.id);
    await this.notify.email({ to: u.email, subject: `Order ${order.number} received`, html: templates.orderConfirmation(order.number, d(order.total).toFixed(2)) });
    return { order: submitted, payment };
  }

  // ------------------------------------------------------ shopping lists
  @Get('lists') @RequirePermissions('store.shop')
  lists(@CurrentUser() u: AuthUser) { return this.prisma.shoppingList.findMany({ where: { customerId: this.customerOf(u) }, include: { items: { include: { variant: { select: { sku: true, product: { select: { name: true, slug: true } } } }, unit: true } } }, orderBy: { updatedAt: 'desc' } }); }
  @Post('lists') @RequirePermissions('store.shop')
  async createList(@Body() b: ListDto, @CurrentUser() u: AuthUser) {
    const customerId = this.customerOf(u);
    const variants = b.items?.length ? await this.prisma.productVariant.findMany({ where: { id: { in: b.items.map((i) => i.variantId) }, deletedAt: null }, include: { product: { select: { baseUnitId: true } } } }) : [];
    const items = (b.items ?? []).map((i) => {
      const v = variants.find((x) => x.id === i.variantId);
      if (!v) throw notFound('Product', i.variantId);
      return { variantId: v.id, unitId: i.unitId ?? v.product.baseUnitId, quantity: d(i.quantity) };
    });
    return this.prisma.shoppingList.create({ data: { userId: u.id, customerId, name: b.name, items: items.length ? { create: items } : undefined }, include: { items: true } });
  }
  @Post('lists/:id/items') @RequirePermissions('store.shop')
  async addToList(@Param('id', ParseUUIDPipe) id: string, @Body() b: CartItemDto, @CurrentUser() u: AuthUser) {
    const l = await this.prisma.shoppingList.findFirstOrThrow({ where: { id, customerId: this.customerOf(u) } });
    const v = await this.prisma.productVariant.findFirst({ where: { id: b.variantId, deletedAt: null }, include: { product: true } });
    if (!v) throw notFound('Product', b.variantId);
    const unitId = b.unitId ?? v.product.baseUnitId;
    return this.prisma.shoppingListItem.upsert({ where: { shoppingListId_variantId_unitId: { shoppingListId: l.id, variantId: v.id, unitId } }, create: { shoppingListId: l.id, variantId: v.id, unitId, quantity: d(b.quantity) }, update: { quantity: d(b.quantity) } });
  }
  @Delete('lists/:id') @RequirePermissions('store.shop')
  async deleteList(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.prisma.shoppingList.deleteMany({ where: { id, customerId: this.customerOf(u) } }); return { ok: true }; }
  @Post('lists/:id/add-to-cart') @RequirePermissions('store.shop')
  async listToCart(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const l = await this.prisma.shoppingList.findFirstOrThrow({ where: { id, customerId: this.customerOf(u) }, include: { items: true } });
    for (const i of l.items) await this.addItem({ variantId: i.variantId, unitId: i.unitId, quantity: i.quantity.toString() }, u);
    return this.cart(u);
  }

  // ------------------------------------------------------------- account
  @Get('account') @RequirePermissions('store.account')
  async account(@CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: this.customerOf(u) }, include: { addresses: { where: { deletedAt: null } }, contacts: true, group: { select: { name: true } } } });
    return { ...c, stripeCustomerId: undefined, notes: undefined, credit: c.paymentTerms === 'PREPAID' ? null : await this.credit.position(c.id) };
  }
  @Post('account/addresses') @RequirePermissions('store.account')
  async addAddress(@Body() b: StoreAddressDto, @CurrentUser() u: AuthUser) {
    const customerId = this.customerOf(u);
    if (b.isDefault) await this.prisma.customerAddress.updateMany({ where: { customerId, type: b.type }, data: { isDefault: false } });
    return this.prisma.customerAddress.create({ data: { customerId, type: b.type, line1: b.line1, line2: b.line2, city: b.city, state: b.state, postalCode: b.postalCode, attention: b.attention, phone: b.phone, isDefault: !!b.isDefault } });
  }
  @Get('orders') @RequirePermissions('store.account')
  async myOrders(@Query() q: PageQuery, @CurrentUser() u: AuthUser) { const r = await this.orders.list(u, { search: q.search, ...pageArgs(q) }); return paged(r.data, r.total, q); }
  @Get('orders/:id') @RequirePermissions('store.account')
  async myOrder(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const o = await this.orders.get(u, id);
    return {
      ...o, items: o.items.map((i: any) => ({ ...i, overrideById: undefined, overrideReason: undefined, priceRuleId: undefined })),
      statusHistory: o.statusHistory.map((h: any) => ({ toStatus: h.toStatus, createdAt: h.createdAt })),
      returns: o.returns.map((r: any) => ({ id: r.id, number: r.number, status: r.status, reason: r.reason, createdAt: r.createdAt })),
      payments: o.payments.map((p: any) => ({ id: p.id, number: p.number, method: p.method, status: p.status, amount: p.amount, receivedAt: p.receivedAt ?? p.createdAt })),
      invoices: o.invoices.map((i: any) => ({ id: i.id, number: i.number, status: i.status, invoiceDate: i.invoiceDate, dueDate: i.dueDate, total: i.total, balanceDue: i.balanceDue })),
      shipments: o.shipments.map((s: any) => ({ id: s.id, number: s.number, status: s.status, carrier: s.carrier, trackingNumber: s.trackingNumber, trackingUrl: s.trackingUrl, dispatchedAt: s.dispatchedAt, deliveredAt: s.deliveredAt, receivedByName: s.receivedByName })) };
  }
  @Post('orders/:id/reorder') @RequirePermissions('store.shop')
  async reorder(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const o = await this.orders.get(u, id);
    for (const i of o.items) await this.addItem({ variantId: i.variantId, unitId: i.unitId, quantity: i.quantity.toString() }, u).catch(() => undefined);
    return this.cart(u);
  }
  @Post('orders/:id/cancel') @RequirePermissions('store.shop')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.orders.cancel(u, id, 'Cancelled by customer'); }
  @Get('invoices') @RequirePermissions('store.account')
  invoices(@CurrentUser() u: AuthUser) { return this.prisma.salesInvoice.findMany({ where: { customerId: this.customerOf(u), status: { not: 'DRAFT' } }, orderBy: { invoiceDate: 'desc' }, select: { id: true, number: true, invoiceDate: true, dueDate: true, total: true, balanceDue: true, status: true, salesOrder: { select: { number: true } } } }); }
  @Get('invoices/:id/pdf') @RequirePermissions('store.account')
  async invoicePdf(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    await this.prisma.salesInvoice.findFirstOrThrow({ where: { id, customerId: this.customerOf(u) } });
    res.type('pdf').setHeader('Content-Disposition', `attachment; filename="invoice-${id}.pdf"`).send(await this.pdf.invoice(id));
  }
  @Get('statement') @RequirePermissions('store.account')
  statement(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    const t = to ? new Date(to) : new Date();
    return this.billing.statement(this.customerOf(u), from ? new Date(from) : new Date(t.getTime() - 90 * 86_400_000), t);
  }
  @Post('returns') @RequirePermissions('store.account')
  requestReturn(@Body() b: ReturnRequestDto, @CurrentUser() u: AuthUser) { return this.returns.request(u, { salesOrderId: b.salesOrderId, reason: b.reason, items: b.items, customerNotes: b.notes }); }
  @Get('returns') @RequirePermissions('store.account')
  myReturns(@CurrentUser() u: AuthUser) { return this.prisma.salesReturn.findMany({ where: { customerId: this.customerOf(u) }, orderBy: { createdAt: 'desc' }, omit: { internalNotes: true }, include: { items: { select: { id: true, salesOrderItemId: true, variantId: true, requestedBaseQty: true, receivedBaseQty: true, unitPrice: true } }, creditNote: { select: { number: true, total: true } } } }); }
}
