import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { InventoryTxnType, StockBucket } from '@prisma/client';
import { InventoryService } from './inventory.service';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, can, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';

class StockQuery extends PageQuery { @IsOptional() @IsUUID() warehouseId?: string; @IsOptional() @IsString() filter?: 'low' | 'out' }
class MovementQuery extends PageQuery { @IsOptional() @IsUUID() variantId?: string; @IsOptional() @IsEnum(InventoryTxnType) type?: InventoryTxnType; @IsOptional() @IsString() sourceType?: string; @IsOptional() @IsDateString() from?: string; @IsOptional() @IsDateString() to?: string }
class AdjLineDto { @IsUUID() variantId: string; @IsDecimalLike() quantityChange: number | string; @IsOptional() @IsEnum(StockBucket) bucket?: StockBucket; @IsOptional() @IsEnum(StockBucket) moveToBucket?: StockBucket; @IsOptional() @IsDecimalLike() unitCost?: number | string; @IsOptional() @IsUUID() locationId?: string; @IsOptional() @IsUUID() batchId?: string; @IsOptional() @IsString() notes?: string }
class AdjustmentDto { @IsUUID() warehouseId: string; @IsString() reasonCode: string; @IsOptional() @IsString() notes?: string; @IsOptional() @IsBoolean() submit?: boolean; @IsArray() @ValidateNested({ each: true }) @Type(() => AdjLineDto) items: AdjLineDto[] }
class CountDto { @IsUUID() warehouseId: string; @IsOptional() @IsArray() variantIds?: string[]; @IsOptional() @IsUUID() categoryId?: string; @IsOptional() @IsBoolean() blindCount?: boolean; @IsOptional() @IsString() notes?: string }
class CountLineDto { @IsUUID() itemId: string; @IsDecimalLike() countedQty: number | string }
class CountLinesDto { @IsArray() @ValidateNested({ each: true }) @Type(() => CountLineDto) lines: CountLineDto[] }
class LocationDto { @IsString() code: string; @IsOptional() @IsString() name?: string; @IsOptional() @IsString() type?: string; @IsOptional() @IsUUID() parentId?: string; @IsOptional() @IsBoolean() isPickable?: boolean }
class LocationUpdateDto extends PartialType(LocationDto) { @IsOptional() @IsBoolean() isActive?: boolean }
class WarehouseDto { @IsString() code: string; @IsString() name: string; @IsOptional() @IsString() addressLine1?: string; @IsOptional() @IsString() city?: string; @IsOptional() @IsString() state?: string; @IsOptional() @IsString() postalCode?: string }

@ApiTags('Inventory') @ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(private readonly svc: InventoryService, private readonly prisma: PrismaService) {}

  @Get('stock') @RequirePermissions('inventory.view')
  async stock(@Query() q: StockQuery, @CurrentUser() u: AuthUser) {
    const r = await this.svc.stockLevels({ warehouseId: q.warehouseId, search: q.search, lowStockOnly: q.filter === 'low', outOfStockOnly: q.filter === 'out', ...pageArgs(q) });
    const rows = can(u, 'product.view_cost') ? r.data : r.data.map((x: any) => ({ ...x, averageCost: undefined, value: undefined }));
    return paged(rows, r.total, q);
  }
  @Get('stock/:variantId') @RequirePermissions('inventory.view')
  async stockDetail(@Param('variantId', ParseUUIDPipe) variantId: string, @CurrentUser() u: AuthUser) {
    const [variant, balances, bins, reservations, costHistory] = await Promise.all([
      this.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { id: true, sku: true, name: true, productId: true, barcode: true, minStockLevel: true, reorderQty: true, product: { select: { name: true, baseUnit: true } } } }),
      this.prisma.inventoryBalance.findMany({ where: { variantId }, include: { warehouse: true } }),
      this.prisma.inventoryLocationStock.findMany({ where: { variantId, quantity: { gt: 0 } }, include: { location: true, batch: true } }),
      this.prisma.stockReservation.findMany({ where: { variantId, status: 'ACTIVE' }, include: { salesOrder: { select: { number: true, customer: { select: { companyName: true } } } } } }),
      this.prisma.inventoryCostRecord.findMany({ where: { variantId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    // cost figures need product.view_cost, as in the catalog
    if (!can(u, 'product.view_cost')) return { variant, balances: balances.map((b) => ({ ...b, averageCost: undefined, totalValue: undefined })), bins, reservations, costHistory: [] };
    return { variant, balances, bins, reservations, costHistory };
  }
  @Get('movements') @RequirePermissions('inventory.view')
  async movements(@Query() q: MovementQuery, @CurrentUser() u: AuthUser) {
    const r = await this.svc.movements({ variantId: q.variantId, type: q.type, sourceType: q.sourceType, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, ...pageArgs(q) });
    const rows = can(u, 'product.view_cost') ? r.data : r.data.map((x: any) => ({ ...x, unitCost: undefined, totalCost: undefined, avgCostBefore: undefined, avgCostAfter: undefined }));
    return paged(rows, r.total, q);
  }
  @Get('valuation') @RequirePermissions('inventory.view', 'product.view_cost')
  valuation(@Query('warehouseId') w?: string) { return this.svc.valuation(w); }
  @Get('low-stock') @RequirePermissions('inventory.view')
  lowStock(@Query('warehouseId') w?: string) { return this.svc.lowStock(w); }
  @Get('reconciliation') @RequirePermissions('inventory.reconcile')
  async reconciliation() { const diffs = await this.svc.reconcileLedger(); return { inBalance: diffs.length === 0, differences: diffs }; }
  @Get('batches/expiring') @RequirePermissions('inventory.view')
  expiring(@Query('days') days = '60') {
    return this.prisma.inventoryLocationStock.findMany({ where: { quantity: { gt: 0 }, batch: { expiryDate: { lte: new Date(Date.now() + Number(days) * 86_400_000) } } }, include: { batch: true, variant: { select: { sku: true, product: { select: { name: true } } } }, location: true }, orderBy: { batch: { expiryDate: 'asc' } } });
  }

  // adjustments
  @Get('adjustments') @RequirePermissions('inventory.view')
  adjustments(@Query() q: PageQuery) { return this.prisma.stockAdjustment.findMany({ ...pageArgs(q), orderBy: { createdAt: 'desc' }, include: { items: { include: { variant: { select: { sku: true } } } } } }); }
  @Post('adjustments') @RequirePermissions('inventory.adjust')
  createAdj(@Body() b: AdjustmentDto, @CurrentUser() u: AuthUser) { return this.svc.createAdjustment(u.id, b); }
  @Post('adjustments/:id/approve') @RequirePermissions('inventory.adjust_approve')
  approveAdj(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.approveAdjustment(u.id, id); }
  @Post('adjustments/:id/reject') @RequirePermissions('inventory.adjust_approve')
  rejectAdj(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.stockAdjustment.update({ where: { id, status: { in: ['DRAFT', 'PENDING_APPROVAL'] } }, data: { status: 'REJECTED' } }); }

  // counts
  @Get('counts') @RequirePermissions('inventory.view')
  counts() { return this.prisma.stockCount.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { items: true } } } }); }
  @Get('counts/:id') @RequirePermissions('inventory.count')
  async count(@Param('id', ParseUUIDPipe) id: string) {
    const c = await this.prisma.stockCount.findUniqueOrThrow({ where: { id }, include: { items: { include: { variant: { select: { sku: true, barcode: true, product: { select: { name: true } } } } } } } });
    return c.blindCount && c.status === 'IN_PROGRESS' ? { ...c, items: c.items.map((i) => ({ ...i, expectedQty: undefined, variance: undefined })) } : c;
  }
  @Post('counts') @RequirePermissions('inventory.count')
  startCount(@Body() b: CountDto, @CurrentUser() u: AuthUser) { return this.svc.startCount(u.id, b); }
  @Post('counts/:id/lines') @RequirePermissions('inventory.count')
  recordCounts(@Param('id', ParseUUIDPipe) id: string, @Body() b: CountLinesDto, @CurrentUser() u: AuthUser) { return this.svc.recordCounts(u.id, id, b.lines); }
  @Post('counts/:id/reconcile') @RequirePermissions('inventory.reconcile')
  reconcile(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.reconcileCount(u.id, id); }

  // warehouses & bins
  @Get('warehouses') @RequirePermissions('inventory.view')
  warehouses() { return this.prisma.warehouse.findMany({ include: { _count: { select: { locations: true } } } }); }
  @Post('warehouses') @RequirePermissions('warehouse.manage')
  createWarehouse(@Body() b: WarehouseDto) { return this.prisma.warehouse.create({ data: b }); }
  @Get('warehouses/:id/locations') @RequirePermissions('inventory.view')
  locations(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.warehouseLocation.findMany({ where: { warehouseId: id }, orderBy: { code: 'asc' } }); }
  @Post('warehouses/:id/locations') @RequirePermissions('warehouse.manage')
  addLocation(@Param('id', ParseUUIDPipe) id: string, @Body() b: LocationDto) { return this.prisma.warehouseLocation.create({ data: { ...b, code: b.code.toUpperCase(), warehouseId: id } }); }
  @Patch('locations/:id') @RequirePermissions('warehouse.manage')
  updateLocation(@Param('id', ParseUUIDPipe) id: string, @Body() b: LocationUpdateDto) { return this.prisma.warehouseLocation.update({ where: { id }, data: b }); }
}
