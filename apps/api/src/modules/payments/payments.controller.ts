import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { PaymentMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { BillingService } from '../sales/billing.service';
import { StripeService } from './stripe.service';
import { PdfService } from '../documents/pdf.service';
import { OrdersService } from '../sales/orders.service';
import { forbidden } from '../../common/errors';

class AllocDto { @IsUUID() invoiceId: string; @IsDecimalLike() amount: number | string }
class PaymentDto {
  @IsUUID() customerId: string; @IsEnum(PaymentMethod) method: PaymentMethod; @IsDecimalLike() amount: number | string; @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsDateString() receivedAt?: string; @IsOptional() @IsUUID() salesOrderId?: string; @IsOptional() @IsBoolean() isDeposit?: boolean; @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AllocDto) allocations?: AllocDto[];
}
class AllocateDto { @IsArray() @ValidateNested({ each: true }) @Type(() => AllocDto) allocations: AllocDto[] }
class RefundDto { @IsOptional() @IsUUID() paymentId?: string; @IsOptional() @IsUUID() creditNoteId?: string; @IsDecimalLike() amount: number | string; @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod; @IsOptional() @IsString() reason?: string }
class IntentDto { @IsOptional() @IsUUID() customerId?: string; @IsOptional() @IsArray() invoiceIds?: string[]; @IsOptional() @IsUUID() salesOrderId?: string; @IsOptional() @IsDecimalLike() amount?: number | string; @IsOptional() @IsIn(['CARD', 'ACH']) method?: 'CARD' | 'ACH' }
class ApplyCreditDto { @IsUUID() invoiceId: string; @IsDecimalLike() amount: number | string }

@ApiTags('Payments') @ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(private readonly prisma: PrismaService, private readonly billing: BillingService, private readonly stripe: StripeService, private readonly pdf: PdfService, private readonly orders: OrdersService) {}

  @Get('payments') @RequirePermissions('payment.view')
  async list(@Query() q: PageQuery & { customerId?: string }) {
    const where: Prisma.PaymentWhereInput = { customerId: q.customerId, ...(q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { reference: { contains: q.search, mode: 'insensitive' } }] } : {}) };
    const [data, total] = await Promise.all([this.prisma.payment.findMany({ where, ...pageArgs(q), orderBy: { receivedAt: 'desc' }, include: { customer: { select: { companyName: true } }, allocations: { include: { invoice: { select: { number: true } } } } } }), this.prisma.payment.count({ where })]);
    return paged(data, total, q);
  }
  @Post('payments') @RequirePermissions('payment.record')
  record(@Body() b: PaymentDto, @CurrentUser() u: AuthUser) {
    if (b.method === 'CARD' || b.method === 'ONLINE_GATEWAY') throw forbidden('Card payments must go through the gateway (POST /payments/intents)');
    return this.billing.recordPayment(u.id, b);
  }
  @Post('payments/:id/allocate') @RequirePermissions('payment.record')
  allocate(@Param('id', ParseUUIDPipe) id: string, @Body() b: AllocateDto, @CurrentUser() u: AuthUser) { return this.billing.allocate(u.id, id, b.allocations); }
  @Get('payments/:id/receipt.pdf') @RequirePermissions('payment.view')
  async receipt(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { res.type('pdf').send(await this.pdf.paymentReceipt(id)); }

  /** Customers (store.account) and staff (payment.record) can start an online payment. */
  @Post('payments/intents')
  async intent(@Body() b: IntentDto, @CurrentUser() u: AuthUser) {
    const customerId = u.type === 'CUSTOMER' ? u.customerId! : b.customerId!;
    if (u.type === 'CUSTOMER' ? !u.permissions.has('store.account') : !u.permissions.has('payment.record')) throw forbidden('Not allowed');
    await this.orders.assertAccess(u, customerId);
    return this.stripe.createIntent(u.id, { ...b, customerId });
  }

  @Public() @Post('webhooks/stripe') @HttpCode(200)
  async webhook(@Req() req: any, @Headers('stripe-signature') sig: string) {
    const event = this.stripe.constructEvent(req.rawBody, sig);
    await this.stripe.handleEvent(event);
    return { received: true };
  }

  @Post('refunds') @RequirePermissions('payment.refund')
  async refund(@Body() b: RefundDto, @CurrentUser() u: AuthUser) {
    if (b.paymentId) return this.stripe.refund(u.id, b.paymentId, b.amount, b.reason);
    const cn = await this.prisma.creditNote.findUniqueOrThrow({ where: { id: b.creditNoteId! } });
    return this.prisma.run((tx) => this.billing.refundInTx(tx, u.id, { customerId: cn.customerId, creditNoteId: cn.id, amount: b.amount, method: b.method ?? 'BANK_TRANSFER', reason: b.reason }));
  }
  @Get('refunds') @RequirePermissions('payment.view')
  refunds() { return this.prisma.refund.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }); }

  @Get('credit-notes') @RequirePermissions('invoice.view')
  creditNotes(@Query('customerId') customerId?: string) { return this.prisma.creditNote.findMany({ where: { customerId }, orderBy: { issuedAt: 'desc' }, include: { customer: { select: { companyName: true } }, applications: true } }); }
  @Post('credit-notes/:id/apply') @RequirePermissions('payment.record')
  applyCredit(@Param('id', ParseUUIDPipe) id: string, @Body() b: ApplyCreditDto, @CurrentUser() u: AuthUser) { return this.billing.applyCreditNote(u.id, id, b.invoiceId, b.amount); }
}
