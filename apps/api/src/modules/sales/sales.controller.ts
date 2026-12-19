import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { DeliveryMethod, InvoiceStatus, PaymentTermsType, Prisma, ReturnResolution, SalesOrderStatus, ShipmentStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { OrdersService } from './orders.service';
import { FulfillmentService } from './fulfillment.service';
import { BillingService } from './billing.service';
import { ReturnsService } from './returns.service';
import { PdfService } from '../documents/pdf.service';
import { d } from '../../common/money';

export class OrderLineDto { @IsUUID() variantId: string; @IsOptional() @IsUUID() unitId?: string; @IsDecimalLike() quantity: number | string; @IsOptional() @IsDecimalLike() unitPrice?: number | string; @IsOptional() @IsString() overrideReason?: string }
export class OrderDto {
  @IsUUID() customerId: string; @IsOptional() @IsUUID() warehouseId?: string; @IsArray() @ValidateNested({ each: true }) @Type(() => OrderLineDto) items: OrderLineDto[];
  @IsOptional() @IsEnum(DeliveryMethod) deliveryMethod?: DeliveryMethod; @IsOptional() @IsUUID() billingAddressId?: string; @IsOptional() @IsUUID() shippingAddressId?: string;
  @IsOptional() @IsDecimalLike() shippingAmount?: number | string; @IsOptional() @IsEnum(PaymentTermsType) paymentTerms?: PaymentTermsType; @IsOptional() @IsString() customerPo?: string;
  @IsOptional() @IsDateString() requestedDate?: string; @IsOptional() @IsString() notes?: string; @IsOptional() @IsString() internalNotes?: string; @IsOptional() @IsBoolean() allowBackorder?: boolean;
  @IsOptional() @IsString() discountCode?: string; @IsOptional() @IsBoolean() submit?: boolean;
}
class OrderQuery extends PageQuery { @IsOptional() @IsEnum(SalesOrderStatus) status?: SalesOrderStatus; @IsOptional() @IsUUID() customerId?: string; @IsOptional() @IsDateString() from?: string; @IsOptional() @IsDateString() to?: string }
class ShipLineDto { @IsUUID() salesOrderItemId: string; @IsDecimalLike() baseQuantity: number | string }
class ShipmentDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ShipLineDto) items?: ShipLineDto[]; @IsOptional() @IsEnum(DeliveryMethod) deliveryMethod?: DeliveryMethod;
  @IsOptional() @IsDateString() scheduledDate?: string; @IsOptional() @IsUUID() driverId?: string; @IsOptional() @IsString() vehicle?: string; @IsOptional() @IsString() deliveryRoute?: string;
  @IsOptional() @IsString() carrier?: string; @IsOptional() @IsString() serviceLevel?: string; @IsOptional() @IsDecimalLike() shippingCharge?: number | string; @IsOptional() @IsString() notes?: string;
}
class PackDto { @IsOptional() @IsInt() packageCount?: number; @IsOptional() @IsDecimalLike() totalWeightKg?: number | string }
class DispatchDto { @IsOptional() @IsString() carrier?: string; @IsOptional() @IsString() trackingNumber?: string; @IsOptional() @IsString() trackingUrl?: string; @IsOptional() @IsUUID() driverId?: string; @IsOptional() @IsString() vehicle?: string; @IsOptional() @IsDecimalLike() shippingCost?: number | string; @IsOptional() @IsBoolean() invoice?: boolean }
class DeliverDto { @IsOptional() @IsString() receivedByName?: string; @IsOptional() @IsUUID() proofOfDeliveryFileId?: string; @IsOptional() @IsDateString() deliveredAt?: string; @IsOptional() @IsString() notes?: string }
class ReasonDto { @IsString() reason: string }
class ReturnLineDto { @IsUUID() salesOrderItemId: string; @IsDecimalLike() baseQuantity: number | string }
class ReturnDto { @IsUUID() salesOrderId: string; @IsString() reason: string; @IsOptional() @IsEnum(ReturnResolution) resolution?: ReturnResolution; @IsOptional() @IsString() customerNotes?: string; @IsArray() @ValidateNested({ each: true }) @Type(() => ReturnLineDto) items: ReturnLineDto[] }
class AuthorizeDto { @IsBoolean() approve: boolean; @IsOptional() @IsDecimalLike() restockingFeePct?: number | string; @IsOptional() @IsString() internalNotes?: string }
class InspectLineDto { @IsUUID() itemId: string; @IsOptional() @IsDecimalLike() restockQty?: number | string; @IsOptional() @IsDecimalLike() damagedQty?: number | string; @IsOptional() @IsDecimalLike() scrapQty?: number | string; @IsOptional() @IsString() conditionNotes?: string }
class InspectDto { @IsArray() @ValidateNested({ each: true }) @Type(() => InspectLineDto) items: InspectLineDto[] }
class ManualInvoiceDto { @IsArray() @ValidateNested({ each: true }) @Type(() => ShipLineDto) items: ShipLineDto[] }

@ApiTags('Sales') @ApiBearerAuth()
@Controller()
export class SalesController {
  constructor(
    private readonly prisma: PrismaService, private readonly orders: OrdersService, private readonly fulfil: FulfillmentService,
    private readonly billing: BillingService, private readonly returns: ReturnsService, private readonly pdf: PdfService,
  ) {}

  // ---------------- orders
  @Get('orders') @RequirePermissions('order.view')
  async list(@Query() q: OrderQuery, @CurrentUser() u: AuthUser) {
    const r = await this.orders.list(u, { status: q.status, customerId: q.customerId, search: q.search, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, ...pageArgs(q) });
    return paged(r.data, r.total, q);
  }
  @Get('orders/:id') @RequirePermissions('order.view')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.orders.get(u, id); }
  @Post('orders') @RequirePermissions('order.create')
  async create(@Body() b: OrderDto, @CurrentUser() u: AuthUser) { const o = await this.orders.create(u, b); return b.submit ? this.orders.submit(u, o.id) : o; }
  @Patch('orders/:id') @RequirePermissions('order.create')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() b: OrderDto, @CurrentUser() u: AuthUser) { return this.orders.update(u, id, b); }
  @Post('orders/:id/submit') @RequirePermissions('order.create')
  submit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.orders.submit(u, id); }
  @Post('orders/:id/approve') @RequirePermissions('order.approve')
  approve(@Param('id', ParseUUIDPipe) id: string, @Body('note') note: string, @CurrentUser() u: AuthUser) { return this.orders.approve(u, id, note); }
  @Post('orders/:id/reject') @RequirePermissions('order.approve')
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() b: ReasonDto, @CurrentUser() u: AuthUser) { return this.orders.reject(u, id, b.reason); }
  @Post('orders/:id/cancel') @RequirePermissions('order.cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() b: ReasonDto, @CurrentUser() u: AuthUser) { return this.orders.cancel(u, id, b.reason); }
  @Post('orders/:id/reorder') @RequirePermissions('order.create')
  reorder(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.orders.reorder(u, id); }
  @Post('orders/:id/shipments') @RequirePermissions('order.fulfil')
  createShipment(@Param('id', ParseUUIDPipe) id: string, @Body() b: ShipmentDto, @CurrentUser() u: AuthUser) { return this.fulfil.create(u.id, id, b); }
  @Post('orders/:id/invoices') @RequirePermissions('invoice.manage')
  manualInvoice(@Param('id', ParseUUIDPipe) id: string, @Body() b: ManualInvoiceDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run((tx) => this.billing.createInvoice(tx, id, new Map(b.items.map((i) => [i.salesOrderItemId, d(i.baseQuantity)])), u.id));
  }

  // ---------------- shipments
  @Get('shipments') @RequirePermissions('shipment.view')
  async shipments(@Query() q: PageQuery & { status?: ShipmentStatus; driverId?: string; date?: string }) {
    const where: Prisma.ShipmentWhereInput = { status: q.status, driverId: q.driverId, ...(q.date ? { scheduledDate: { gte: new Date(q.date), lt: new Date(new Date(q.date).getTime() + 86_400_000) } } : {}) };
    const [data, total] = await Promise.all([this.prisma.shipment.findMany({ where, ...pageArgs(q), orderBy: { createdAt: 'desc' }, include: { salesOrder: { select: { number: true, customer: { select: { companyName: true } } } }, driver: { include: { user: { select: { firstName: true, lastName: true } } } } } }), this.prisma.shipment.count({ where })]);
    return paged(data, total, q);
  }
  @Get('shipments/:id') @RequirePermissions('shipment.view')
  shipment(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.shipment.findUniqueOrThrow({ where: { id }, include: { items: { include: { salesOrderItem: true } }, salesOrder: { include: { customer: true } }, driver: { include: { user: true } }, proofOfDelivery: true } }); }
  @Get('shipments/:id/picking-list') @RequirePermissions('order.fulfil')
  pickingList(@Param('id', ParseUUIDPipe) id: string) { return this.fulfil.pickingList(id); }
  @Get('shipments/:id/picking-list.pdf') @RequirePermissions('order.fulfil')
  async pickingPdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { res.type('pdf').send(await this.pdf.pickingList(await this.fulfil.pickingList(id))); }
  @Get('shipments/:id/packing-slip.pdf') @RequirePermissions('shipment.view')
  async packingSlip(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { res.type('pdf').send(await this.pdf.packingSlip(id)); }
  @Post('shipments/:id/pick') @RequirePermissions('order.fulfil')
  pick(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.fulfil.startPicking(u.id, id); }
  @Post('shipments/:id/pack') @RequirePermissions('order.fulfil')
  pack(@Param('id', ParseUUIDPipe) id: string, @Body() b: PackDto, @CurrentUser() u: AuthUser) { return this.fulfil.pack(u.id, id, b); }
  @Post('shipments/:id/dispatch') @RequirePermissions('shipment.manage')
  dispatch(@Param('id', ParseUUIDPipe) id: string, @Body() b: DispatchDto, @CurrentUser() u: AuthUser) { return this.fulfil.dispatch(u.id, id, b); }
  @Post('shipments/:id/deliver') @RequirePermissions('shipment.deliver')
  deliver(@Param('id', ParseUUIDPipe) id: string, @Body() b: DeliverDto, @CurrentUser() u: AuthUser) { return this.fulfil.deliver(u.id, id, b); }
  @Post('shipments/:id/cancel') @RequirePermissions('shipment.manage')
  cancelShipment(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.fulfil.cancel(u.id, id); }

  // ---------------- invoices
  @Get('invoices') @RequirePermissions('invoice.view')
  async invoices(@Query() q: PageQuery & { status?: InvoiceStatus; customerId?: string; overdue?: string }) {
    const where: Prisma.SalesInvoiceWhereInput = { status: q.status, customerId: q.customerId, ...(q.overdue === 'true' ? { balanceDue: { gt: 0 }, dueDate: { lt: new Date() }, status: { notIn: ['VOID', 'PAID'] } } : {}), ...(q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { customer: { companyName: { contains: q.search, mode: 'insensitive' } } }] } : {}) };
    const [data, total] = await Promise.all([this.prisma.salesInvoice.findMany({ where, ...pageArgs(q), orderBy: { invoiceDate: 'desc' }, include: { customer: { select: { companyName: true } } } }), this.prisma.salesInvoice.count({ where })]);
    return paged(data, total, q);
  }
  @Get('invoices/:id') @RequirePermissions('invoice.view')
  invoice(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.salesInvoice.findUniqueOrThrow({ where: { id }, include: { items: true, customer: true, salesOrder: { select: { number: true, customerPo: true } }, allocations: { include: { payment: true } }, creditApplications: { include: { creditNote: true } } } }); }
  @Get('invoices/:id/pdf') @RequirePermissions('invoice.view')
  async invoicePdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { res.type('pdf').setHeader('Content-Disposition', `inline; filename="invoice-${id}.pdf"`).send(await this.pdf.invoice(id)); }
  @Post('invoices/:id/void') @RequirePermissions('invoice.manage')
  voidInvoice(@Param('id', ParseUUIDPipe) id: string, @Body() b: ReasonDto, @CurrentUser() u: AuthUser) { return this.billing.voidInvoice(u.id, id, b.reason); }

  // ---------------- returns
  @Get('returns') @RequirePermissions('return.view')
  returnsList(@Query('status') status?: any) { return this.prisma.salesReturn.findMany({ where: { status }, orderBy: { createdAt: 'desc' }, take: 200, include: { customer: { select: { companyName: true } }, salesOrder: { select: { number: true } }, creditNote: true } }); }
  @Get('returns/:id') @RequirePermissions('return.view')
  returnGet(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.salesReturn.findUniqueOrThrow({ where: { id }, include: { items: { include: { salesOrderItem: true } }, customer: true, salesOrder: true, creditNote: true } }); }
  @Post('returns') @RequirePermissions('return.manage')
  requestReturn(@Body() b: ReturnDto, @CurrentUser() u: AuthUser) { return this.returns.request(u, b); }
  @Post('returns/:id/authorize') @RequirePermissions('return.approve')
  authorize(@Param('id', ParseUUIDPipe) id: string, @Body() b: AuthorizeDto, @CurrentUser() u: AuthUser) { return this.returns.authorize(u.id, id, b); }
  @Post('returns/:id/inspect') @RequirePermissions('return.manage')
  inspect(@Param('id', ParseUUIDPipe) id: string, @Body() b: InspectDto, @CurrentUser() u: AuthUser) { return this.returns.inspect(u.id, id, b); }
  @Post('returns/:id/complete') @RequirePermissions('return.approve')
  complete(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.returns.complete(u, id); }
}
