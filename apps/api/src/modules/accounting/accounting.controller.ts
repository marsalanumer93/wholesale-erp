import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { AccountType, PaymentMethod } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { PostingService } from './posting.service';
import { LedgerReportsService } from './ledger-reports.service';
import { d, money } from '../../common/money';
import { BusinessRuleError } from '../../common/errors';
import { startOfDay } from '../../common/dates';

class AccountDto { @IsString() code: string; @IsString() name: string; @IsEnum(AccountType) type: AccountType; @IsOptional() @IsString() subtype?: string; @IsOptional() @IsUUID() parentId?: string }
class JLineDto { @IsUUID() accountId: string; @IsOptional() @IsDecimalLike() debit?: number | string; @IsOptional() @IsDecimalLike() credit?: number | string; @IsOptional() @IsString() description?: string; @IsOptional() @IsUUID() customerId?: string; @IsOptional() @IsUUID() supplierId?: string }
class JournalDto { @IsOptional() @IsDateString() date?: string; @IsString() memo: string; @IsArray() @ValidateNested({ each: true }) @Type(() => JLineDto) lines: JLineDto[] }
class ExpenseDto {
  @IsDateString() expenseDate: string; @IsString() description: string; @IsDecimalLike() amount: number | string; @IsOptional() @IsDecimalLike() taxAmount?: number | string; @IsUUID() accountId: string;
  @IsOptional() @IsUUID() categoryId?: string; @IsOptional() @IsUUID() paidFromAccountId?: string; @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsBoolean() isFreight?: boolean; @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod; @IsOptional() @IsString() reference?: string; @IsOptional() @IsUUID() receiptFileId?: string;
}
class RangeQuery { @IsOptional() @IsDateString() from?: string; @IsOptional() @IsDateString() to?: string }
const range = (q: RangeQuery) => {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  return { from: startOfDay(from), to: new Date(startOfDay(to).getTime() + 86_399_999) };
};

@ApiTags('Accounting') @ApiBearerAuth()
@Controller('accounting')
export class AccountingController {
  constructor(private readonly prisma: PrismaService, private readonly posting: PostingService, private readonly reports: LedgerReportsService, private readonly seq: SequenceService, private readonly audit: AuditService) {}

  @Get('accounts') @RequirePermissions('accounting.view')
  accounts() { return this.prisma.financialAccount.findMany({ orderBy: { code: 'asc' } }); }
  @Post('accounts') @RequirePermissions('accounting.manage')
  createAccount(@Body() b: AccountDto) { return this.prisma.financialAccount.create({ data: b }); }

  @Get('journals') @RequirePermissions('accounting.view')
  async journals(@Query() q: PageQuery & RangeQuery & { sourceType?: string }) {
    const where = this.reports.manualWhere({ sourceType: q.sourceType, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined });
    const [data, total] = await Promise.all([this.prisma.journalEntry.findMany({ where, ...pageArgs(q), orderBy: { postedAt: 'desc' }, include: { lines: { include: { account: { select: { code: true, name: true } } } } } }), this.prisma.journalEntry.count({ where })]);
    return paged(data, total, q);
  }
  @Post('journals') @RequirePermissions('accounting.manage')
  manual(@Body() b: JournalDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const je = await this.posting.post(tx, { date: b.date ? new Date(b.date) : undefined, memo: b.memo, sourceType: 'MANUAL', userId: u.id, lines: b.lines.map((l) => ({ account: { id: l.accountId }, debit: l.debit, credit: l.credit, description: l.description, customerId: l.customerId, supplierId: l.supplierId })) });
      await this.audit.log(tx, { userId: u.id, action: 'journal.manual', entityType: 'JournalEntry', entityId: je?.id, after: b });
      return je;
    });
  }
  @Post('journals/:id/reverse') @RequirePermissions('accounting.manage')
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body('memo') memo: string, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const je = await tx.journalEntry.findUniqueOrThrow({ where: { id } });
      if (je.sourceType !== 'MANUAL') throw new BusinessRuleError('SYSTEM_JOURNAL', 'System journals are reversed by voiding their source document');
      return this.posting.reverse(tx, id, memo || `Reversal of ${je.number}`, u.id);
    });
  }

  // expenses
  @Get('expenses') @RequirePermissions('expense.manage')
  expenses(@Query() q: RangeQuery) { const r = range(q); return this.prisma.expense.findMany({ where: { expenseDate: { gte: r.from, lte: r.to } }, orderBy: { expenseDate: 'desc' }, include: { account: true, category: true, supplier: { select: { name: true } } } }); }
  @Get('expense-categories') @RequirePermissions('expense.manage')
  expenseCategories() { return this.prisma.expenseCategory.findMany({ orderBy: { name: 'asc' } }); }
  @Post('expenses') @RequirePermissions('expense.manage')
  createExpense(@Body() b: ExpenseDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const amount = money(d(b.amount)), tax = money(d(b.taxAmount));
      const e = await tx.expense.create({ data: { ...b, number: await this.seq.next(tx, 'EXPENSE'), expenseDate: new Date(b.expenseDate), amount, taxAmount: tax, status: b.paidFromAccountId ? 'PAID' : 'APPROVED', createdById: u.id, approvedById: u.id } });
      const je = await this.posting.post(tx, {
        date: new Date(b.expenseDate), memo: `Expense ${e.number}: ${b.description}`, sourceType: 'EXPENSE', sourceId: e.id, userId: u.id,
        lines: [
          { account: { id: b.accountId }, debit: amount.plus(tax), supplierId: b.supplierId },
          b.paidFromAccountId ? { account: { id: b.paidFromAccountId }, credit: amount.plus(tax) } : { account: 'AP', credit: amount.plus(tax), supplierId: b.supplierId },
        ],
      });
      if (!b.paidFromAccountId && b.supplierId) await tx.supplier.update({ where: { id: b.supplierId }, data: { apBalance: { increment: amount.plus(tax) } } });
      await this.audit.log(tx, { userId: u.id, action: 'expense.create', entityType: 'Expense', entityId: e.id, after: e });
      return tx.expense.update({ where: { id: e.id }, data: { journalEntryId: je?.id } });
    });
  }

  // financial statements
  @Get('reports/trial-balance') @RequirePermissions('reports.financial')
  tb(@Query('asOf') asOf?: string) { return this.reports.trialBalance(asOf ? new Date(asOf) : new Date()); }
  @Get('reports/profit-and-loss') @RequirePermissions('reports.financial')
  pnl(@Query() q: RangeQuery) { return this.reports.profitAndLoss(range(q)); }
  @Get('reports/balance-sheet') @RequirePermissions('reports.financial')
  bs(@Query('asOf') asOf?: string) { return this.reports.balanceSheet(asOf ? new Date(asOf) : new Date()); }
  @Get('reports/ar-aging') @RequirePermissions('reports.financial')
  ar() { return this.reports.arAging(); }
  @Get('reports/ap-aging') @RequirePermissions('reports.financial')
  ap() { return this.reports.apAging(); }
  @Get('reports/tax-summary') @RequirePermissions('reports.financial')
  tax(@Query() q: RangeQuery) { return this.reports.taxSummary(range(q)); }
  @Get('reports/general-ledger/:code') @RequirePermissions('reports.financial')
  gl(@Param('code') code: string, @Query() q: RangeQuery) { return this.reports.generalLedger(code, range(q)); }
}
