import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { BusinessRuleError } from '../../common/errors';
import { PermissionCache } from '../../common/auth/permission-cache.service';
import { NotificationsService } from '../notifications/notifications.service';
import { templates } from '../notifications/mail.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export function validatePassword(pw: string) {
  if (!pw || pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw))
    throw new BusinessRuleError('WEAK_PASSWORD', 'Password must be at least 10 characters and contain letters and numbers');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly perms: PermissionCache,
    private readonly notify: NotificationsService,
  ) {}

  hash(pw: string) { return bcrypt.hash(pw, 12); }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findFirst({ where: { email: email.toLowerCase(), deletedAt: null } });
    const fail = async (reason: string) => {
      await this.prisma.loginHistory.create({ data: { userId: user?.id, email, success: false, reason, ipAddress: meta.ip, userAgent: meta.userAgent } });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    };
    if (!user) return fail('UNKNOWN_EMAIL');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.prisma.loginHistory.create({ data: { userId: user.id, email, success: false, reason: 'LOCKED', ipAddress: meta.ip } });
      throw new UnauthorizedException({ code: 'ACCOUNT_LOCKED', message: 'Too many failed attempts. Try again later.' });
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      return fail('BAD_PASSWORD');
    }
    if (user.status !== 'ACTIVE') return fail(`STATUS_${user.status}`);
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.prisma.loginHistory.create({ data: { userId: user.id, email, success: true, ipAddress: meta.ip, userAgent: meta.userAgent } });
    return this.issueTokens(user.id, user.email, randomUUID(), meta);
  }

  private async issueTokens(userId: string, email: string, family: string, meta: { ip?: string; userAgent?: string }) {
    const accessToken = await this.jwt.signAsync({ sub: userId, email, typ: 'access' }, { secret: this.config.getOrThrow('JWT_ACCESS_SECRET'), expiresIn: this.config.get('JWT_ACCESS_TTL', '15m') });
    const refreshToken = randomBytes(48).toString('base64url');
    const days = Number(this.config.get('JWT_REFRESH_TTL_DAYS', 30));
    await this.prisma.refreshToken.create({ data: { userId, tokenHash: sha(refreshToken), family, expiresAt: new Date(Date.now() + days * 86_400_000), ipAddress: meta.ip, userAgent: meta.userAgent } });
    const ctx = await this.perms.forUser(userId);
    return {
      accessToken, refreshToken,
      user: ctx && { id: ctx.id, email: ctx.email, type: ctx.type, customerId: ctx.customerId, roles: ctx.roles, permissions: [...ctx.permissions] },
    };
  }

  /** Rotating refresh tokens with reuse detection: replaying a used token revokes the whole family. */
  async refresh(token: string, meta: { ip?: string; userAgent?: string }) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha(token) }, include: { user: true } });
    if (!row) throw new UnauthorizedException({ code: 'INVALID_REFRESH', message: 'Invalid session' });
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { family: row.family, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(this.prisma, { userId: row.userId, action: 'auth.refresh_reuse', entityType: 'User', entityId: row.userId, ipAddress: meta.ip });
      throw new UnauthorizedException({ code: 'REFRESH_REUSED', message: 'Session revoked' });
    }
    if (row.expiresAt < new Date() || row.user.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'Session expired' });
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
    return this.issueTokens(row.userId, row.user.email, row.family, meta);
  }

  async logout(token: string) {
    await this.prisma.refreshToken.updateMany({ where: { tokenHash: sha(token), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async requestPasswordReset(email: string) {
    const user = await this.prisma.user.findFirst({ where: { email: email.toLowerCase(), deletedAt: null, status: 'ACTIVE' } });
    if (!user) return; // never reveal whether the email exists
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha(token), expiresAt: new Date(Date.now() + 3_600_000) } });
    const link = `${this.config.get('APP_URL')}/reset-password?token=${token}`;
    await this.notify.email({ to: user.email, subject: 'Reset your password', html: templates.passwordReset(link) });
    return this.config.get('NODE_ENV') === 'test' ? token : undefined;
  }

  async resetPassword(token: string, password: string) {
    validatePassword(password);
    const row = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha(token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) throw new BusinessRuleError('INVALID_RESET_TOKEN', 'Reset link is invalid or expired');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await this.hash(password), failedLoginCount: 0, lockedUntil: null } }),
      this.prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      this.prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
  }

  async changePassword(userId: string, current: string, next: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(current, u.passwordHash))) throw new BusinessRuleError('BAD_PASSWORD', 'Current password is incorrect');
    validatePassword(next);
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await this.hash(next) } });
  }

  /** B2B self-registration → customer in PENDING_APPROVAL (unless approval is disabled in settings). */
  async registerBusiness(input: {
    companyName: string; email: string; password: string; firstName: string; lastName: string; phone?: string; taxId?: string;
    address: { line1: string; line2?: string; city: string; state: string; postalCode: string; country?: string };
  }) {
    validatePassword(input.password);
    const email = input.email.toLowerCase();
    if (await this.prisma.user.findFirst({ where: { email } })) throw new BusinessRuleError('EMAIL_TAKEN', 'An account with this email already exists');
    const settings = await this.prisma.companySettings.findFirst();
    const autoApprove = settings ? !settings.requireCustomerApproval : false;
    const passwordHash = await this.hash(input.password);
    const role = await this.prisma.role.findUniqueOrThrow({ where: { key: 'CUSTOMER' } });
    const res = await this.prisma.run(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          code: await this.seq.next(tx, 'CUSTOMER'), companyName: input.companyName, email, phone: input.phone, taxId: input.taxId,
          status: autoApprove ? 'ACTIVE' : 'PENDING_APPROVAL', paymentTerms: 'PREPAID',
          creditAccount: { create: { creditLimit: 0 } },
          addresses: { create: [
            { type: 'BILLING', isDefault: true, ...input.address, country: input.address.country ?? 'US' },
            { type: 'SHIPPING', isDefault: true, ...input.address, country: input.address.country ?? 'US' },
          ] },
          contacts: { create: { name: `${input.firstName} ${input.lastName}`, email, phone: input.phone, isPrimary: true, receivesInvoices: true } },
        },
      });
      const user = await tx.user.create({ data: { email, passwordHash, firstName: input.firstName, lastName: input.lastName, phone: input.phone, type: 'CUSTOMER', customerId: customer.id, roles: { create: { roleId: role.id } } } });
      await this.audit.log(tx, { userId: user.id, action: 'customer.register', entityType: 'Customer', entityId: customer.id });
      return { customer, user };
    });
    await this.notify.email({ to: email, subject: 'We received your application', html: templates.accountPending(input.companyName) });
    await this.notify.notifyPermission('customer.approve', { type: 'CUSTOMER_PENDING', title: 'New business account to review', body: input.companyName, link: `/admin/customers/${res.customer.id}` });
    return { customerId: res.customer.id, status: res.customer.status };
  }
}
