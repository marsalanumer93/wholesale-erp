import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsInt, Min, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { DiscountScope, DiscountType } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { PricingService } from './pricing.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { d } from '../../common/money';
import { BusinessRuleError } from '../../common/errors';
import { OrdersService } from '../sales/orders.service';

class CustomerPriceDto {
  @IsUUID() variantId: string; @IsOptional() @IsUUID() unitId?: string; @IsDecimalLike() unitPrice: number | string; @IsOptional() @IsDecimalLike() minQuantity?: number | string;
  @IsOptional() @IsDecimalLike() minOrderQty?: number | string; @IsOptional() @IsDateString() effectiveFrom?: string; @IsOptional() @IsDateString() effectiveTo?: string;
  @IsOptional() @IsString() notes?: string; @IsOptional() @IsString() reason?: string;
}
class BulkCustomerPriceDto { @IsArray() @ValidateNested({ each: true }) @Type(() => CustomerPriceDto) prices: CustomerPriceDto[] }
class TierDto { @IsUUID() variantId: string; @IsDecimalLike() minQuantity: number | string; @IsDecimalLike() unitPrice: number | string; @IsOptional() @IsDateString() effectiveFrom?: string; @IsOptional() @IsDateString() effectiveTo?: string }
class GroupPriceDto extends TierDto { @IsUUID() groupId: string }
class DiscountDto {
  @IsOptional() @IsString() code?: string; @IsString() name: string; @IsEnum(DiscountType) type: DiscountType; @IsEnum(DiscountScope) scope: DiscountScope;
  @IsDecimalLike() value: number | string; @IsOptional() @IsUUID() targetId?: string; @IsOptional() @IsUUID() customerId?: string; @IsOptional() @IsUUID() customerGroupId?: string;
  @IsOptional() @IsDecimalLike() minOrderAmount?: number | string; @IsOptional() @IsDateString() startsAt?: string; @IsOptional() @IsDateString() endsAt?: string; @IsOptional() @IsInt() @Min(1) usageLimit?: number; @IsOptional() @IsBoolean() isActive?: boolean;
}
class GroupDto { @IsString() name: string; @IsOptional() @IsString() description?: string; @IsOptional() @IsDecimalLike() discountPercent?: number | string }
class DiscountUpdateDto { @IsOptional() @IsBoolean() isActive?: boolean; @IsOptional() @IsDateString() endsAt?: string }
class QuoteDto { @IsOptional() @IsUUID() customerId?: string; @IsUUID() variantId: string; @IsOptional() @IsUUID() unitId?: string; @IsOptional() @IsDecimalLike() quantity?: number | string }

@ApiTags('Pricing') @ApiBearerAuth()
@Controller('pricing')
export class PricingController {
  constructor(private readonly prisma: PrismaService, private readonly pricing: PricingService, private readonly audit: AuditService, private readonly orders: OrdersService) {}

  @Post('quote') @RequirePermissions('pricing.view')
  quote(@Body() b: QuoteDto) { return this.pricing.resolve(b); }

  // -------- customer-specific prices
  @Get('customers/:customerId') @RequirePermissions('pricing.view')
  async customerPrices(@Param('customerId', ParseUUIDPipe) customerId: string, @CurrentUser() u: AuthUser, @Query('includeExpired') inc?: string) {
    await this.orders.assertAccess(u, customerId);
    return this.prisma.customerPrice.findMany({
      where: { customerId, ...(inc === 'true' ? {} : { isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] }) },
      include: { variant: { select: { sku: true, wholesalePrice: true, product: { select: { name: true } } } }, unit: true },
      orderBy: [{ variant: { sku: 'asc' } }, { minQuantity: 'asc' }],
    });
  }

  /** Upsert many contract prices at once. A changed price closes the old row (effectiveTo) and opens a new one, keeping history. */
  @Post('customers/:customerId') @RequirePermissions('pricing.customer_manage')
  async setCustomerPrices(@Param('customerId', ParseUUIDPipe) customerId: string, @Body() b: BulkCustomerPriceDto, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, customerId);
    return this.prisma.run(async (tx) => {
      const out = [];
      for (const p of b.prices) {
        const price = d(p.unitPrice);
        if (price.isNegative()) throw new BusinessRuleError('NEGATIVE_PRICE', 'Price cannot be negative');
        const from = p.effectiveFrom ? new Date(p.effectiveFrom) : new Date();
        const to = p.effectiveTo ? new Date(p.effectiveTo) : null;
        if (to && to <= from) throw new BusinessRuleError('BAD_DATES', 'Expiration must be after the effective date');
        const minQ = d(p.minQuantity ?? 1);
        // close overlapping open rows for the same key
        const overlapping = await tx.customerPrice.findMany({ where: { customerId, variantId: p.variantId, unitId: p.unitId ?? null, minQuantity: minQ, isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: from } }] } });
        for (const o of overlapping) await tx.customerPrice.update({ where: { id: o.id }, data: o.effectiveFrom >= from ? { isActive: false } : { effectiveTo: from } });
        const row = await tx.customerPrice.create({ data: { customerId, variantId: p.variantId, unitId: p.unitId, unitPrice: price, minQuantity: minQ, minOrderQty: p.minOrderQty !== undefined ? d(p.minOrderQty) : null, effectiveFrom: from, effectiveTo: to, notes: p.notes, createdById: u.id, approvedById: u.id } });
        await tx.priceHistory.create({ data: { variantId: p.variantId, customerId, priceType: 'CUSTOMER_SPECIFIC', oldPrice: overlapping[0]?.unitPrice, newPrice: price, minQuantity: minQ, effectiveFrom: from, effectiveTo: to, changedById: u.id, reason: p.reason } });
        out.push(row);
      }
      await this.audit.log(tx, { userId: u.id, action: 'customer_price.set', entityType: 'Customer', entityId: customerId, after: b.prices });
      return out;
    });
  }

  @Delete('customer-prices/:id') @RequirePermissions('pricing.customer_manage')
  async expire(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const p = await tx.customerPrice.update({ where: { id }, data: { effectiveTo: new Date(), isActive: false } });
      await tx.priceHistory.create({ data: { variantId: p.variantId, customerId: p.customerId, priceType: 'CUSTOMER_SPECIFIC', oldPrice: p.unitPrice, newPrice: null, changedById: u.id, reason: 'Expired' } });
      await this.audit.log(tx, { userId: u.id, action: 'customer_price.expire', entityType: 'CustomerPrice', entityId: id });
      return p;
    });
  }

  @Get('history') @RequirePermissions('pricing.view')
  history(@Query('variantId') variantId?: string, @Query('customerId') customerId?: string) {
    return this.prisma.priceHistory.findMany({ where: { variantId, customerId }, orderBy: { createdAt: 'desc' }, take: 200, include: { variant: { select: { sku: true } } } });
  }

  // -------- standard tiers & group prices
  @Get('tiers/:variantId') @RequirePermissions('pricing.view')
  tiers(@Param('variantId', ParseUUIDPipe) variantId: string) { return this.prisma.productPriceTier.findMany({ where: { variantId }, orderBy: { minQuantity: 'asc' } }); }
  @Post('tiers') @RequirePermissions('pricing.manage')
  async addTier(@Body() b: TierDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const t = await tx.productPriceTier.create({ data: { variantId: b.variantId, minQuantity: d(b.minQuantity), unitPrice: d(b.unitPrice), effectiveFrom: b.effectiveFrom ? new Date(b.effectiveFrom) : undefined, effectiveTo: b.effectiveTo ? new Date(b.effectiveTo) : null } });
      await tx.priceHistory.create({ data: { variantId: b.variantId, priceType: 'QUANTITY_TIER', newPrice: t.unitPrice, minQuantity: t.minQuantity, changedById: u.id } });
      return t;
    });
  }
  @Delete('tiers/:id') @RequirePermissions('pricing.manage')
  async delTier(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const t = await this.prisma.productPriceTier.update({ where: { id }, data: { effectiveTo: new Date() } });
    await this.prisma.priceHistory.create({ data: { variantId: t.variantId, priceType: 'QUANTITY_TIER', oldPrice: t.unitPrice, minQuantity: t.minQuantity, changedById: u.id, reason: 'Ended' } });
    return t;
  }
  @Get('groups') @RequirePermissions('pricing.view')
  groups() { return this.prisma.customerGroup.findMany({ include: { _count: { select: { customers: true, prices: true } } } }); }
  @Post('groups') @RequirePermissions('pricing.manage')
  createGroup(@Body() b: GroupDto) { return this.prisma.customerGroup.create({ data: { name: b.name, description: b.description, discountPercent: d(b.discountPercent ?? 0) } }); }
  @Post('group-prices') @RequirePermissions('pricing.manage')
  async groupPrice(@Body() b: GroupPriceDto, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.customerGroupPrice.create({ data: { groupId: b.groupId, variantId: b.variantId, minQuantity: d(b.minQuantity), unitPrice: d(b.unitPrice), effectiveFrom: b.effectiveFrom ? new Date(b.effectiveFrom) : undefined, effectiveTo: b.effectiveTo ? new Date(b.effectiveTo) : null } });
    await this.prisma.priceHistory.create({ data: { variantId: b.variantId, groupId: b.groupId, priceType: 'CUSTOMER_GROUP', newPrice: r.unitPrice, minQuantity: r.minQuantity, changedById: u.id } });
    return r;
  }

  // -------- discounts
  @Get('discounts') @RequirePermissions('pricing.view')
  discounts() { return this.prisma.discount.findMany({ orderBy: { createdAt: 'desc' } }); }
  @Post('discounts') @RequirePermissions('discount.manage')
  createDiscount(@Body() b: DiscountDto) { return this.prisma.discount.create({ data: { ...b, value: d(b.value), minOrderAmount: b.minOrderAmount !== undefined ? d(b.minOrderAmount) : null, startsAt: b.startsAt ? new Date(b.startsAt) : null, endsAt: b.endsAt ? new Date(b.endsAt) : null } }); }
  @Patch('discounts/:id') @RequirePermissions('discount.manage')
  updateDiscount(@Param('id', ParseUUIDPipe) id: string, @Body() b: DiscountUpdateDto) { return this.prisma.discount.update({ where: { id }, data: { isActive: b.isActive, endsAt: b.endsAt ? new Date(b.endsAt) : undefined } }); }
}
