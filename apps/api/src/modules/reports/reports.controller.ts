import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ReportKey, ReportsService } from './reports.service';
import { AuthUser, CurrentUser } from '../../common/auth/decorators';
import { forbidden } from '../../common/errors';
import { startOfDay } from '../../common/dates';

const PERM: Record<ReportKey, string> = {
  'sales-by-day': 'reports.sales', 'sales-by-product': 'reports.sales', 'sales-by-customer': 'reports.sales', 'gross-profit': 'reports.financial',
  inventory: 'reports.inventory', 'stock-movements': 'reports.inventory', 'low-stock': 'reports.inventory', purchases: 'reports.purchasing',
  'purchases-by-supplier': 'reports.purchasing', 'ar-aging': 'reports.financial', 'ap-aging': 'reports.financial', expenses: 'reports.financial',
  returns: 'reports.sales', 'tax-summary': 'reports.financial',
};

@ApiTags('Reports') @ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  private range(from?: string, to?: string) {
    const t = to ? new Date(to) : new Date();
    const f = from ? new Date(from) : new Date(t.getTime() - 30 * 86_400_000);
    return { from: startOfDay(f), to: new Date(startOfDay(t).getTime() + 86_399_999) };
  }
  private check(u: AuthUser, key: ReportKey, exporting = false) {
    if (!PERM[key] || !u.permissions.has(PERM[key])) throw forbidden('Not allowed to view this report');
    if (exporting && !u.permissions.has('reports.export')) throw forbidden('Not allowed to export reports');
  }

  @Get() list() { return Object.keys(PERM); }

  @Get(':key')
  run(@Param('key') key: ReportKey, @Query('from') from: string, @Query('to') to: string, @CurrentUser() u: AuthUser) {
    this.check(u, key); return this.svc.run(key, this.range(from, to));
  }
  @Get(':key/export.xlsx')
  async xlsx(@Param('key') key: ReportKey, @Query('from') from: string, @Query('to') to: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    this.check(u, key, true);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').setHeader('Content-Disposition', `attachment; filename="${key}.xlsx"`).send(await this.svc.toXlsx(key, this.range(from, to)));
  }
  @Get(':key/export.pdf')
  async pdf(@Param('key') key: ReportKey, @Query('from') from: string, @Query('to') to: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    this.check(u, key, true);
    res.type('pdf').setHeader('Content-Disposition', `attachment; filename="${key}.pdf"`).send(await this.svc.toPdf(key, this.range(from, to)));
  }
}
