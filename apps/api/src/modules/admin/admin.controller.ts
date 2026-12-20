import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { FreightAllocationMethod, PaymentTermsType, UserStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { PermissionCache } from '../../common/auth/permission-cache.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { AuthService, validatePassword } from '../auth/auth.service';
import { BusinessRuleError } from '../../common/errors';
import { d } from '../../common/money';

class EmployeeDto {
  @IsEmail() email: string; @IsString() firstName: string; @IsString() lastName: string; @IsOptional() @IsString() phone?: string;
  @IsString() @MinLength(10) password: string; @IsArray() roles: string[]; @IsString() employeeCode: string; @IsOptional() @IsString() jobTitle?: string;
  @IsOptional() @IsString() department?: string; @IsOptional() @IsBoolean() isDriver?: boolean; @IsOptional() @IsDecimalLike() poApprovalLimit?: number | string; @IsOptional() @IsDecimalLike() priceOverrideMaxPct?: number | string;
}
class UserUpdateDto { @IsOptional() @IsEnum(UserStatus) status?: UserStatus; @IsOptional() @IsArray() roles?: string[]; @IsOptional() @IsString() jobTitle?: string; @IsOptional() @IsBoolean() isDriver?: boolean; @IsOptional() @IsDecimalLike() poApprovalLimit?: number | string | null; @IsOptional() @IsDecimalLike() priceOverrideMaxPct?: number | string | null }
class TaxDto { @IsString() name: string; @IsString() code: string; @IsDecimalLike() rate: number | string; @IsOptional() @IsString() jurisdiction?: string; @IsOptional() @IsBoolean() isDefault?: boolean }
class SettingsDto {
  @IsOptional() @IsString() companyName?: string; @IsOptional() @IsString() legalName?: string; @IsOptional() @IsString() taxId?: string; @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string; @IsOptional() @IsString() addressLine1?: string; @IsOptional() @IsString() addressLine2?: string; @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() state?: string; @IsOptional() @IsString() postalCode?: string; @IsOptional() @IsString() timezone?: string; @IsOptional() @IsUUID() defaultWarehouseId?: string;
  @IsOptional() @IsEnum(PaymentTermsType) defaultPaymentTerms?: PaymentTermsType; @IsOptional() @IsDecimalLike() defaultCreditLimit?: number | string;
  @IsOptional() @IsBoolean() hidePricesFromGuests?: boolean; @IsOptional() @IsBoolean() requireCustomerApproval?: boolean;
  @IsOptional() @IsDecimalLike() requireOrderApprovalAbove?: number | string | null; @IsOptional() @IsDecimalLike() requirePoApprovalAbove?: number | string | null;
  @IsOptional() @IsBoolean() allowBackorders?: boolean; @IsOptional() @IsBoolean() capitalizeInboundFreight?: boolean; @IsOptional() @IsEnum(FreightAllocationMethod) freightAllocationMethod?: FreightAllocationMethod;
  @IsOptional() @IsArray() @IsEmail({}, { each: true }) lowStockEmailRecipients?: string[]; @IsOptional() @IsString() invoiceFooter?: string; @IsOptional() @IsString() logoKey?: string;
}
class RoleDto { @IsString() key: string; @IsString() name: string; @IsOptional() @IsString() description?: string; @IsArray() permissions: string[] }

@ApiTags('Administration') @ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly perms: PermissionCache, private readonly auth: AuthService) {}

  /** A caller can only hand out permissions they hold themselves (Super Admin excepted). */
  private async assertCanGrant(tx: { role: any }, u: AuthUser, roleKeys: string[]) {
    if (u.roles.includes('SUPER_ADMIN')) return;
    if (roleKeys.includes('SUPER_ADMIN')) throw new BusinessRuleError('ROLE_ESCALATION', 'Only a Super Admin can grant Super Admin');
    const roles = await tx.role.findMany({ where: { key: { in: roleKeys } }, include: { permissions: { include: { permission: true } } } });
    const missing = roles.flatMap((r: any) => r.permissions.map((p: any) => p.permission.key)).filter((k: string) => !u.permissions.has(k));
    if (missing.length) throw new BusinessRuleError('ROLE_ESCALATION', `You cannot grant permissions you do not hold: ${[...new Set(missing)].slice(0, 5).join(', ')}`);
  }

  @Get('users') @RequirePermissions('user.manage')
  async users(@Query() q: PageQuery & { type?: 'EMPLOYEE' | 'CUSTOMER' }) {
    const where = { deletedAt: null, type: q.type ?? 'EMPLOYEE', ...(q.search ? { OR: [{ email: { contains: q.search, mode: 'insensitive' as const } }, { lastName: { contains: q.search, mode: 'insensitive' as const } }] } : {}) };
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({ where, ...pageArgs(q), orderBy: { lastName: 'asc' }, select: { id: true, email: true, firstName: true, lastName: true, status: true, type: true, lastLoginAt: true, employee: true, roles: { include: { role: { select: { key: true, name: true } } } }, customer: { select: { companyName: true } } } }),
      this.prisma.user.count({ where }),
    ]);
    return paged(data, total, q);
  }

  @Post('employees') @RequirePermissions('user.manage')
  async createEmployee(@Body() b: EmployeeDto, @CurrentUser() u: AuthUser) {
    validatePassword(b.password);
    await this.assertCanGrant(this.prisma, u, b.roles);
    const roles = await this.prisma.role.findMany({ where: { key: { in: b.roles }, NOT: { key: 'CUSTOMER' } } });
    return this.prisma.run(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: b.email.toLowerCase(), passwordHash: await this.auth.hash(b.password), firstName: b.firstName, lastName: b.lastName, phone: b.phone, type: 'EMPLOYEE',
          roles: { create: roles.map((r) => ({ roleId: r.id, assignedBy: u.id })) },
          employee: { create: { employeeCode: b.employeeCode, jobTitle: b.jobTitle, department: b.department, isDriver: !!b.isDriver, poApprovalLimit: b.poApprovalLimit !== undefined ? d(b.poApprovalLimit) : null, priceOverrideMaxPct: b.priceOverrideMaxPct !== undefined ? d(b.priceOverrideMaxPct) : null } },
        },
        include: { employee: true },
      });
      await this.audit.log(tx, { userId: u.id, action: 'user.create', entityType: 'User', entityId: user.id, after: { email: user.email, roles: b.roles } });
      return { ...user, passwordHash: undefined };
    });
  }

  @Patch('users/:id') @RequirePermissions('user.manage')
  async updateUser(@Param('id', ParseUUIDPipe) id: string, @Body() b: UserUpdateDto, @CurrentUser() u: AuthUser) {
    if (id === u.id && (b.status && b.status !== 'ACTIVE')) throw new BusinessRuleError('SELF_LOCKOUT', 'You cannot disable your own account');
    const r = await this.prisma.run(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id }, include: { roles: { include: { role: true } }, employee: true } });
      const isSuper = u.roles.includes('SUPER_ADMIN');
      if (!isSuper && before.roles.some((x) => x.role.key === 'SUPER_ADMIN')) throw new BusinessRuleError('ROLE_ESCALATION', 'Only a Super Admin can change a Super Admin account');
      if (b.roles) {
        if (before.type === 'CUSTOMER' && b.roles.some((k) => k !== 'CUSTOMER')) throw new BusinessRuleError('INVALID_ROLE', 'Customer logins can only hold the Customer role');
        if (before.type === 'EMPLOYEE' && b.roles.includes('CUSTOMER')) throw new BusinessRuleError('INVALID_ROLE', 'Employees cannot hold the Customer role');
        await this.assertCanGrant(tx, u, b.roles);
      }
      if (b.status) await tx.user.update({ where: { id }, data: { status: b.status } });
      if (b.status && b.status !== 'ACTIVE') await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (b.roles) {
        const roles = await tx.role.findMany({ where: { key: { in: b.roles } } });
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, assignedBy: u.id })) });
      }
      if (before.employee) await tx.employee.update({ where: { id: before.employee.id }, data: { jobTitle: b.jobTitle, isDriver: b.isDriver, poApprovalLimit: b.poApprovalLimit === undefined ? undefined : b.poApprovalLimit === null ? null : d(b.poApprovalLimit), priceOverrideMaxPct: b.priceOverrideMaxPct === undefined ? undefined : b.priceOverrideMaxPct === null ? null : d(b.priceOverrideMaxPct) } });
      await this.audit.log(tx, { userId: u.id, action: 'user.update', entityType: 'User', entityId: id, before: { status: before.status, roles: before.roles.map((x) => x.role.key) }, after: b });
      return { ok: true };
    });
    this.perms.invalidate(id);
    return r;
  }

  @Get('drivers') @RequirePermissions('shipment.view')
  drivers() { return this.prisma.employee.findMany({ where: { isDriver: true, deletedAt: null, user: { status: 'ACTIVE' } }, include: { user: { select: { firstName: true, lastName: true, phone: true } } } }); }

  @Get('roles') @RequirePermissions('role.manage')
  roles() { return this.prisma.role.findMany({ include: { permissions: { include: { permission: true } }, _count: { select: { users: true } } }, orderBy: { name: 'asc' } }); }
  @Get('permissions') @RequirePermissions('role.manage')
  permissions() { return this.prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] }); }
  @Post('roles') @RequirePermissions('role.manage')
  async upsertRole(@Body() b: RoleDto, @CurrentUser() u: AuthUser) {
    const perms = await this.prisma.permission.findMany({ where: { key: { in: b.permissions } } });
    const r = await this.prisma.run(async (tx) => {
      const existing = await tx.role.findUnique({ where: { key: b.key } });
      if (existing?.key === 'SUPER_ADMIN' || b.key === 'SUPER_ADMIN') throw new BusinessRuleError('SYSTEM_ROLE', 'Super Admin permissions are fixed');
      if (!u.roles.includes('SUPER_ADMIN')) {
        const missing = b.permissions.filter((k) => !u.permissions.has(k));
        if (missing.length) throw new BusinessRuleError('ROLE_ESCALATION', `You cannot grant permissions you do not hold: ${missing.slice(0, 5).join(', ')}`);
      }
      const role = await tx.role.upsert({ where: { key: b.key }, create: { key: b.key, name: b.name, description: b.description }, update: { name: b.name, description: b.description } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      await this.audit.log(tx, { userId: u.id, action: existing ? 'role.update' : 'role.create', entityType: 'Role', entityId: role.id, after: b });
      return role;
    });
    this.perms.invalidate();
    return r;
  }

  @Get('audit-logs') @RequirePermissions('audit.view')
  async auditLogs(@Query() q: PageQuery & { entityType?: string; entityId?: string; userId?: string; action?: string }) {
    const where = { entityType: q.entityType, entityId: q.entityId, userId: q.userId, action: q.action ? { startsWith: q.action } : undefined };
    const [data, total] = await Promise.all([this.prisma.auditLog.findMany({ where, ...pageArgs(q), orderBy: { createdAt: 'desc' }, include: { user: { select: { email: true, firstName: true, lastName: true } } } }), this.prisma.auditLog.count({ where })]);
    return paged(data, total, q);
  }
  @Get('login-history') @RequirePermissions('audit.view')
  logins(@Query() q: PageQuery & { userId?: string }) { return this.prisma.loginHistory.findMany({ where: { userId: q.userId }, ...pageArgs(q), orderBy: { createdAt: 'desc' } }); }

  @Get('settings') @RequirePermissions('settings.manage')
  settings() { return this.prisma.companySettings.findFirst(); }
  @Patch('settings') @RequirePermissions('settings.manage')
  async updateSettings(@Body() b: SettingsDto, @CurrentUser() u: AuthUser) {
    const allowed = ['companyName', 'legalName', 'taxId', 'email', 'phone', 'addressLine1', 'addressLine2', 'city', 'state', 'postalCode', 'timezone', 'defaultWarehouseId', 'defaultPaymentTerms', 'defaultCreditLimit', 'hidePricesFromGuests', 'requireCustomerApproval', 'requireOrderApprovalAbove', 'requirePoApprovalAbove', 'allowBackorders', 'capitalizeInboundFreight', 'freightAllocationMethod', 'lowStockEmailRecipients', 'invoiceFooter', 'logoKey'];
    const data = Object.fromEntries(Object.entries(b).filter(([k]) => allowed.includes(k)));
    const s = await this.prisma.companySettings.findFirstOrThrow();
    const r = await this.prisma.companySettings.update({ where: { id: s.id }, data });
    await this.audit.log(this.prisma, { userId: u.id, action: 'settings.update', entityType: 'CompanySettings', entityId: s.id, before: s, after: r });
    return r;
  }
  @Get('tax-rates') @RequirePermissions('settings.manage')
  taxRates() { return this.prisma.taxRate.findMany({ orderBy: { name: 'asc' } }); }
  @Post('tax-rates') @RequirePermissions('settings.manage')
  createTax(@Body() b: TaxDto) {
    return this.prisma.run(async (tx) => {
      if (b.isDefault) await tx.taxRate.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      return tx.taxRate.create({ data: { ...b, rate: d(b.rate) } });
    });
  }

  // notifications for the current user
  @Get('notifications')
  notifications(@CurrentUser() u: AuthUser) { return this.prisma.notification.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 }); }
  @Post('notifications/read')
  readAll(@CurrentUser() u: AuthUser) { return this.prisma.notification.updateMany({ where: { userId: u.id, readAt: null }, data: { readAt: new Date() } }); }
}
