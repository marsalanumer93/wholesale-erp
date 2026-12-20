import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, ValidateNested, IsDateString } from 'class-validator';
import { AddressType, CustomerStatus, PaymentTermsType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, can, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { d } from '../../common/money';
import { notFound } from '../../common/errors';
import { CreditService } from './credit.service';
import { OrdersService } from '../sales/orders.service';
import { BillingService } from '../sales/billing.service';
import { NotificationsService } from '../notifications/notifications.service';
import { templates } from '../notifications/mail.service';
import { ConfigService } from '@nestjs/config';

class AddressDto {
  @IsEnum(AddressType) type: AddressType; @IsOptional() @IsString() label?: string; @IsOptional() @IsString() attention?: string; @IsString() line1: string; @IsOptional() @IsString() line2?: string;
  @IsString() city: string; @IsString() state: string; @IsString() postalCode: string; @IsOptional() @IsString() country?: string; @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean; @IsOptional() @IsString() deliveryNotes?: string;
}
class ContactDto { @IsString() name: string; @IsOptional() @IsString() title?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() phone?: string; @IsOptional() @IsBoolean() isPrimary?: boolean; @IsOptional() @IsBoolean() receivesInvoices?: boolean }
class CustomerDto {
  @IsString() companyName: string; @IsOptional() @IsString() legalName?: string; @IsEmail() email: string; @IsOptional() @IsString() phone?: string; @IsOptional() @IsString() website?: string;
  @IsOptional() @IsString() taxId?: string; @IsOptional() @IsString() resaleCertificate?: string; @IsOptional() @IsBoolean() taxExempt?: boolean; @IsOptional() @IsUUID() taxRateId?: string;
  @IsOptional() @IsUUID() groupId?: string; @IsOptional() @IsUUID() salesRepId?: string; @IsOptional() @IsEnum(PaymentTermsType) paymentTerms?: PaymentTermsType;
  @IsOptional() @IsDecimalLike() discountPercent?: number | string; @IsOptional() @IsDecimalLike() creditLimit?: number | string; @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AddressDto) addresses?: AddressDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[];
}
class CustomerUpdateDto extends PartialType(OmitType(CustomerDto, ['addresses', 'contacts'] as const)) {}
class CreditDto { @IsOptional() @IsDecimalLike() creditLimit?: number | string; @IsOptional() @IsEnum(PaymentTermsType) paymentTerms?: PaymentTermsType; @IsOptional() @IsBoolean() creditHold?: boolean; @IsOptional() @IsString() holdReason?: string }
class CustomerQuery extends PageQuery { @IsOptional() @IsEnum(CustomerStatus) status?: CustomerStatus; @IsOptional() @IsUUID() groupId?: string }
class ApproveDto extends CreditDto { @IsBoolean() approve: boolean; @IsOptional() @IsString() reason?: string }
class StatementQuery { @IsOptional() @IsDateString() from?: string; @IsOptional() @IsDateString() to?: string }
class DocumentDto { @IsUUID() fileId: string; @IsString() docType: string; @IsOptional() @IsDateString() expiresAt?: string }

@ApiTags('Customers') @ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly prisma: PrismaService, private readonly seq: SequenceService, private readonly audit: AuditService,
    private readonly credit: CreditService, private readonly orders: OrdersService, private readonly billing: BillingService,
    private readonly notify: NotificationsService, private readonly config: ConfigService,
  ) {}

  @Get() @RequirePermissions('customer.view')
  async list(@Query() q: CustomerQuery, @CurrentUser() u: AuthUser) {
    const where: Prisma.CustomerWhereInput = {
      deletedAt: null, status: q.status, groupId: q.groupId,
      ...(u.roles.includes('SALES_REP') && !can(u, 'customer.view_all') ? { salesRepId: u.employeeId } : {}),
      ...(q.search ? { OR: [{ companyName: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.customer.findMany({ where, ...pageArgs(q), orderBy: { companyName: 'asc' }, include: { group: true, creditAccount: true, salesRep: { include: { user: { select: { firstName: true, lastName: true } } } } } }),
      this.prisma.customer.count({ where }),
    ]);
    return paged(data, total, q);
  }

  @Get(':id') @RequirePermissions('customer.view')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, id);
    const c = await this.prisma.customer.findFirst({
      where: { id, deletedAt: null },
      include: { group: true, taxRate: true, addresses: { where: { deletedAt: null } }, contacts: true, documents: { include: { file: true } }, creditAccount: true, users: { select: { id: true, email: true, firstName: true, lastName: true, status: true, lastLoginAt: true } } },
    });
    if (!c) throw notFound('Customer', id);
    return { ...c, credit: await this.credit.position(id) };
  }

  @Post() @RequirePermissions('customer.manage')
  async create(@Body() b: CustomerDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const settings = await tx.companySettings.findFirst();
      const limit = b.creditLimit !== undefined && can(u, 'customer.credit') ? d(b.creditLimit) : d(settings?.defaultCreditLimit);
      const c = await tx.customer.create({
        data: {
          code: await this.seq.next(tx, 'CUSTOMER'), companyName: b.companyName, legalName: b.legalName, email: b.email.toLowerCase(), phone: b.phone, website: b.website,
          taxId: b.taxId, resaleCertificate: b.resaleCertificate, taxExempt: !!b.taxExempt, taxRateId: b.taxRateId, groupId: b.groupId,
          salesRepId: b.salesRepId ?? (u.roles.includes('SALES_REP') ? u.employeeId : null),
          paymentTerms: can(u, 'customer.credit') ? b.paymentTerms ?? settings?.defaultPaymentTerms ?? 'NET_30' : 'PREPAID',
          discountPercent: d(b.discountPercent ?? 0), notes: b.notes, status: 'ACTIVE', approvedAt: new Date(), approvedById: u.id,
          creditAccount: { create: { creditLimit: limit } },
          addresses: b.addresses ? { create: b.addresses.map((a) => ({ ...a, country: a.country ?? 'US' })) } : undefined,
          contacts: b.contacts ? { create: b.contacts } : undefined,
        },
        include: { addresses: true, contacts: true, creditAccount: true },
      });
      await this.audit.log(tx, { userId: u.id, action: 'customer.create', entityType: 'Customer', entityId: c.id, after: c });
      return c;
    });
  }

  @Patch(':id') @RequirePermissions('customer.manage')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() b: CustomerUpdateDto, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, id);
    const { creditLimit, paymentTerms, ...rest } = b;
    return this.prisma.run(async (tx) => {
      const before = await tx.customer.findUniqueOrThrow({ where: { id } });
      const c = await tx.customer.update({ where: { id }, data: { ...rest, email: rest.email?.toLowerCase(), discountPercent: rest.discountPercent !== undefined ? d(rest.discountPercent) : undefined, paymentTerms: can(u, 'customer.credit') ? paymentTerms : undefined } });
      if (creditLimit !== undefined && can(u, 'customer.credit')) await tx.customerCreditAccount.upsert({ where: { customerId: id }, create: { customerId: id, creditLimit: d(creditLimit) }, update: { creditLimit: d(creditLimit) } });
      await this.audit.log(tx, { userId: u.id, action: 'customer.update', entityType: 'Customer', entityId: id, before, after: c });
      return c;
    });
  }

  @Post(':id/approve') @RequirePermissions('customer.approve')
  async approve(@Param('id', ParseUUIDPipe) id: string, @Body() b: ApproveDto, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.run(async (tx) => {
      const c = await tx.customer.update({ where: { id }, data: { status: b.approve ? 'ACTIVE' : 'REJECTED', approvedAt: new Date(), approvedById: u.id, paymentTerms: b.paymentTerms } });
      if (b.creditLimit !== undefined) await tx.customerCreditAccount.upsert({ where: { customerId: id }, create: { customerId: id, creditLimit: d(b.creditLimit) }, update: { creditLimit: d(b.creditLimit) } });
      await this.audit.log(tx, { userId: u.id, action: b.approve ? 'customer.approve' : 'customer.reject', entityType: 'Customer', entityId: id, metadata: { ...b } });
      return c;
    });
    if (b.approve) await this.notify.email({ to: c.email, subject: 'Your wholesale account is approved', html: templates.accountApproved(c.companyName, `${this.config.get('APP_URL')}/login`) });
    return c;
  }

  @Patch(':id/credit') @RequirePermissions('customer.credit')
  async setCredit(@Param('id', ParseUUIDPipe) id: string, @Body() b: CreditDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const before = await tx.customerCreditAccount.findUnique({ where: { customerId: id } });
      const a = await tx.customerCreditAccount.upsert({
        where: { customerId: id },
        create: { customerId: id, creditLimit: d(b.creditLimit ?? 0), creditHold: !!b.creditHold, holdReason: b.holdReason },
        update: { creditLimit: b.creditLimit !== undefined ? d(b.creditLimit) : undefined, creditHold: b.creditHold, holdReason: b.holdReason, lastReviewedAt: new Date() },
      });
      if (b.paymentTerms) await tx.customer.update({ where: { id }, data: { paymentTerms: b.paymentTerms } });
      await this.audit.log(tx, { userId: u.id, action: 'customer.credit_update', entityType: 'Customer', entityId: id, before, after: { ...a, paymentTerms: b.paymentTerms } });
      return a;
    });
  }

  @Get(':id/credit') @RequirePermissions('customer.view')
  async creditPosition(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.orders.assertAccess(u, id); return this.credit.position(id); }

  @Post(':id/addresses') @RequirePermissions('customer.manage')
  async addAddress(@Param('id', ParseUUIDPipe) id: string, @Body() b: AddressDto, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, id);
    if (b.isDefault) await this.prisma.customerAddress.updateMany({ where: { customerId: id, type: b.type }, data: { isDefault: false } });
    return this.prisma.customerAddress.create({ data: { ...b, customerId: id, country: b.country ?? 'US' } });
  }
  @Post(':id/contacts') @RequirePermissions('customer.manage')
  addContact(@Param('id', ParseUUIDPipe) id: string, @Body() b: ContactDto) { return this.prisma.customerContact.create({ data: { ...b, customerId: id } }); }
  @Post(':id/documents') @RequirePermissions('customer.manage')
  addDocument(@Param('id', ParseUUIDPipe) id: string, @Body() b: DocumentDto) { return this.prisma.customerDocument.create({ data: { customerId: id, fileId: b.fileId, docType: b.docType, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null } }); }

  @Get(':id/orders') @RequirePermissions('order.view')
  async orderHistory(@Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery, @CurrentUser() u: AuthUser) {
    const r = await this.orders.list(u, { customerId: id, ...pageArgs(q) });
    return paged(r.data, r.total, q);
  }
  @Get(':id/invoices') @RequirePermissions('invoice.view')
  async invoices(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, id);
    return this.prisma.salesInvoice.findMany({ where: { customerId: id }, orderBy: { invoiceDate: 'desc' } });
  }
  @Get(':id/statement') @RequirePermissions('invoice.view')
  async statement(@Param('id', ParseUUIDPipe) id: string, @Query() q: StatementQuery, @CurrentUser() u: AuthUser) {
    await this.orders.assertAccess(u, id);
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 90 * 86_400_000);
    return this.billing.statement(id, from, to);
  }
}
