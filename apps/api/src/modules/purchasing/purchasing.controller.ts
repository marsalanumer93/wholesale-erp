import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsInt, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { FreightAllocationMethod, PaymentMethod, PaymentTermsType, Prisma, PurchaseOrderStatus } from '@prisma/client';
import { PurchasingService } from './purchasing.service';
import { PrismaService } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { PdfService } from '../documents/pdf.service';
import { d } from '../../common/money';

class SupplierDto {
  @IsString() name: string; @IsOptional() @IsString() contactName?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() website?: string; @IsOptional() @IsString() taxId?: string; @IsOptional() @IsString() addressLine1?: string; @IsOptional() @IsString() addressLine2?: string;
  @IsOptional() @IsString() city?: string; @IsOptional() @IsString() state?: string; @IsOptional() @IsString() postalCode?: string; @IsOptional() @IsString() country?: string;
  @IsOptional() @IsEnum(PaymentTermsType) paymentTerms?: PaymentTermsType; @IsOptional() @IsInt() leadTimeDays?: number; @IsOptional() @IsString() notes?: string; @IsOptional() @IsBoolean() isActive?: boolean;
}
class SupplierUpdateDto extends PartialType(SupplierDto) {}
class SupplierProductDto { @IsUUID() variantId: string; @IsOptional() @IsString() supplierSku?: string; @IsDecimalLike() unitCost: number | string; @IsOptional() @IsUUID() purchaseUnitId?: string; @IsOptional() @IsDecimalLike() conversionFactor?: number | string; @IsOptional() @IsDecimalLike() minOrderQty?: number | string; @IsOptional() @IsInt() leadTimeDays?: number; @IsOptional() @IsBoolean() isPreferred?: boolean }
class PoLineDto { @IsUUID() variantId: string; @IsOptional() @IsUUID() unitId?: string; @IsDecimalLike() quantity: number | string; @IsOptional() @IsDecimalLike() unitCost?: number | string }
class PoDto { @IsUUID() supplierId: string; @IsOptional() @IsUUID() warehouseId?: string; @IsOptional() @IsDateString() expectedDate?: string; @IsOptional() @IsDecimalLike() freightAmount?: number | string; @IsOptional() @IsDecimalLike() taxAmount?: number | string; @IsOptional() @IsString() notes?: string; @IsOptional() @IsString() supplierRef?: string; @IsArray() @ValidateNested({ each: true }) @Type(() => PoLineDto) items: PoLineDto[] }
class PoQuery extends PageQuery { @IsOptional() @IsEnum(PurchaseOrderStatus) status?: PurchaseOrderStatus; @IsOptional() @IsUUID() supplierId?: string }
class ReceiptLineDto { @IsUUID() purchaseOrderItemId: string; @IsDecimalLike() acceptedQty: number | string; @IsOptional() @IsDecimalLike() damagedQty?: number | string; @IsOptional() @IsDecimalLike() rejectedQty?: number | string; @IsOptional() @IsUUID() locationId?: string; @IsOptional() @IsString() batchNumber?: string; @IsOptional() @IsDateString() expiryDate?: string; @IsOptional() @IsString() inspectionNotes?: string }
class ReceiptDto { @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) items: ReceiptLineDto[]; @IsOptional() @IsDecimalLike() freightAmount?: number | string; @IsOptional() @IsEnum(FreightAllocationMethod) freightAllocation?: FreightAllocationMethod; @IsOptional() @IsString() carrier?: string; @IsOptional() @IsString() packingSlipRef?: string; @IsOptional() @IsString() notes?: string; @IsOptional() @IsDateString() receivedAt?: string }
class BillDto { @IsUUID() supplierId: string; @IsString() supplierInvoiceNo: string; @IsOptional() @IsUUID() purchaseOrderId?: string; @IsDateString() invoiceDate: string; @IsOptional() @IsDateString() dueDate?: string; @IsDecimalLike() subtotal: number | string; @IsOptional() @IsDecimalLike() freightAmount?: number | string; @IsOptional() @IsDecimalLike() taxAmount?: number | string; @IsOptional() @IsString() notes?: string; @IsOptional() @IsUUID() fileId?: string }
class AllocDto { @IsUUID() supplierInvoiceId: string; @IsDecimalLike() amount: number | string }
class SupplierPaymentDto { @IsUUID() supplierId: string; @IsEnum(PaymentMethod) method: PaymentMethod; @IsDecimalLike() amount: number | string; @IsOptional() @IsDateString() paidAt?: string; @IsOptional() @IsString() reference?: string; @IsOptional() @IsString() notes?: string; @IsArray() @ValidateNested({ each: true }) @Type(() => AllocDto) allocations: AllocDto[] }
class ReturnLineDto { @IsUUID() variantId: string; @IsDecimalLike() baseQuantity: number | string; @IsOptional() @IsUUID() purchaseOrderItemId?: string; @IsOptional() @IsString() reason?: string }
class PurchaseReturnDto { @IsUUID() supplierId: string; @IsOptional() @IsUUID() purchaseOrderId?: string; @IsOptional() @IsUUID() warehouseId?: string; @IsOptional() @IsString() reason?: string; @IsOptional() @IsBoolean() fromDamaged?: boolean; @IsArray() @ValidateNested({ each: true }) @Type(() => ReturnLineDto) items: ReturnLineDto[] }

@ApiTags('Purchasing') @ApiBearerAuth()
@Controller()
export class PurchasingController {
  constructor(private readonly svc: PurchasingService, private readonly prisma: PrismaService, private readonly seq: SequenceService, private readonly audit: AuditService, private readonly pdf: PdfService) {}

  // suppliers
  @Get('suppliers') @RequirePermissions('supplier.view')
  async suppliers(@Query() q: PageQuery) {
    const where: Prisma.SupplierWhereInput = { deletedAt: null, ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}) };
    const [data, total] = await Promise.all([this.prisma.supplier.findMany({ where, ...pageArgs(q), orderBy: { name: 'asc' } }), this.prisma.supplier.count({ where })]);
    return paged(data, total, q);
  }
  @Get('suppliers/:id') @RequirePermissions('supplier.view')
  supplier(@Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.supplier.findUniqueOrThrow({ where: { id }, include: { products: { include: { variant: { select: { sku: true, product: { select: { name: true } } } } } }, purchaseOrders: { orderBy: { orderDate: 'desc' }, take: 50 }, invoices: { where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] } } } } });
  }
  @Post('suppliers') @RequirePermissions('supplier.manage')
  async createSupplier(@Body() b: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const s = await tx.supplier.create({ data: { ...b, email: b.email?.toLowerCase(), code: await this.seq.next(tx, 'SUPPLIER') } });
      await this.audit.log(tx, { userId: u.id, action: 'supplier.create', entityType: 'Supplier', entityId: s.id, after: s });
      return s;
    });
  }
  @Patch('suppliers/:id') @RequirePermissions('supplier.manage')
  async updateSupplier(@Param('id', ParseUUIDPipe) id: string, @Body() b: SupplierUpdateDto, @CurrentUser() u: AuthUser) {
    const s = await this.prisma.supplier.update({ where: { id }, data: b });
    await this.audit.log(this.prisma, { userId: u.id, action: 'supplier.update', entityType: 'Supplier', entityId: id, after: b });
    return s;
  }
  @Post('suppliers/:id/products') @RequirePermissions('supplier.manage')
  supplierProduct(@Param('id', ParseUUIDPipe) id: string, @Body() b: SupplierProductDto) {
    return this.prisma.supplierProduct.create({ data: { supplierId: id, variantId: b.variantId, supplierSku: b.supplierSku, unitCost: d(b.unitCost), purchaseUnitId: b.purchaseUnitId, conversionFactor: d(b.conversionFactor ?? 1), minOrderQty: b.minOrderQty !== undefined ? d(b.minOrderQty) : null, leadTimeDays: b.leadTimeDays, isPreferred: !!b.isPreferred } });
  }

  // purchase orders
  @Get('purchase-orders') @RequirePermissions('po.view')
  async pos(@Query() q: PoQuery) {
    const where: Prisma.PurchaseOrderWhereInput = { status: q.status, supplierId: q.supplierId, ...(q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { supplier: { name: { contains: q.search, mode: 'insensitive' } } }] } : {}) };
    const [data, total] = await Promise.all([this.prisma.purchaseOrder.findMany({ where, ...pageArgs(q), orderBy: { orderDate: 'desc' }, include: { supplier: { select: { name: true } } } }), this.prisma.purchaseOrder.count({ where })]);
    return paged(data, total, q);
  }
  @Get('purchase-orders/:id') @RequirePermissions('po.view')
  po(@Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { supplier: true, warehouse: true, items: { include: { variant: { select: { sku: true, product: { select: { name: true, trackBatches: true, trackExpiry: true } } } }, unit: true }, orderBy: { sortOrder: 'asc' } }, receipts: { include: { items: true } }, invoices: true } });
  }
  @Get('purchase-orders/:id/pdf') @RequirePermissions('po.view')
  async poPdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { res.type('pdf').setHeader('Content-Disposition', `inline; filename="po-${id}.pdf"`).send(await this.pdf.purchaseOrder(id)); }
  @Post('purchase-orders') @RequirePermissions('po.create')
  createPo(@Body() b: PoDto, @CurrentUser() u: AuthUser) { return this.svc.createPO(u.id, b); }
  @Patch('purchase-orders/:id') @RequirePermissions('po.create')
  updatePo(@Param('id', ParseUUIDPipe) id: string, @Body() b: PoDto, @CurrentUser() u: AuthUser) { return this.svc.updatePO(u.id, id, b); }
  @Post('purchase-orders/:id/submit') @RequirePermissions('po.create')
  submit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.submitPO(u.id, id); }
  @Post('purchase-orders/:id/approve') @RequirePermissions('po.approve')
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.approvePO(u.id, id); }
  @Post('purchase-orders/:id/reject') @RequirePermissions('po.approve')
  reject(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string, @CurrentUser() u: AuthUser) { return this.svc.rejectPO(u.id, id, reason); }
  @Post('purchase-orders/:id/send') @RequirePermissions('po.create')
  send(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.markSent(u.id, id); }
  @Post('purchase-orders/:id/cancel') @RequirePermissions('po.create')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string, @CurrentUser() u: AuthUser) { return this.svc.cancelPO(u.id, id, reason); }
  @Post('purchase-orders/:id/receipts') @RequirePermissions('po.receive')
  receive(@Param('id', ParseUUIDPipe) id: string, @Body() b: ReceiptDto, @CurrentUser() u: AuthUser) { return this.svc.receive(u.id, id, b); }
  @Get('goods-receipts') @RequirePermissions('po.view')
  receipts(@Query() q: PageQuery) { return this.prisma.goodsReceipt.findMany({ ...pageArgs(q), orderBy: { receivedAt: 'desc' }, include: { supplier: { select: { name: true } }, purchaseOrder: { select: { number: true } }, items: true } }); }

  // AP
  @Get('supplier-invoices') @RequirePermissions('supplier_invoice.manage')
  bills(@Query('status') status?: any) { return this.prisma.supplierInvoice.findMany({ where: { status }, orderBy: { dueDate: 'asc' }, include: { supplier: { select: { name: true } } } }); }
  @Post('supplier-invoices') @RequirePermissions('supplier_invoice.manage')
  createBill(@Body() b: BillDto, @CurrentUser() u: AuthUser) { return this.svc.createSupplierInvoice(u.id, b); }
  @Post('supplier-payments') @RequirePermissions('supplier_payment.manage')
  pay(@Body() b: SupplierPaymentDto, @CurrentUser() u: AuthUser) { return this.svc.paySupplier(u.id, b); }
  @Get('supplier-payments') @RequirePermissions('supplier_payment.manage')
  payments() { return this.prisma.supplierPayment.findMany({ orderBy: { paidAt: 'desc' }, take: 200, include: { supplier: { select: { name: true } }, allocations: true } }); }
  @Post('purchase-returns') @RequirePermissions('po.return')
  purchaseReturn(@Body() b: PurchaseReturnDto, @CurrentUser() u: AuthUser) { return this.svc.purchaseReturn(u.id, b); }
  @Get('purchase-returns') @RequirePermissions('po.view')
  purchaseReturns() { return this.prisma.purchaseReturn.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { supplier: { select: { name: true } }, items: true } }); }
}
