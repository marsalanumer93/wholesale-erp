import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { PrismaService } from '../../common/prisma.service';
import { MailMessage, MailService, templates } from './mail.service';
import { d } from '../../common/money';

/**
 * Background jobs on Redis/BullMQ: email delivery with retries, plus
 * scheduled low-stock alerts and overdue-invoice marking.
 * Falls back to inline execution when Redis is unavailable (dev/test).
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationsService.name);
  private queue?: Queue;
  private worker?: Worker;
  private conn?: IORedis;

  constructor(private readonly config: ConfigService, private readonly mail: MailService, private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const url = this.config.get<string>('REDIS_URL');
    if (!url || this.config.get('NODE_ENV') === 'test') return;
    try {
      this.conn = new IORedis(url, { maxRetriesPerRequest: null, lazyConnect: true });
      await this.conn.connect();
      this.queue = new Queue('notifications', { connection: this.conn });
      this.worker = new Worker('notifications', async (job) => {
        if (job.name === 'email') return this.mail.send(job.data as MailMessage);
        if (job.name === 'low-stock-scan') return this.lowStockScan();
        if (job.name === 'overdue-scan') return this.overdueScan();
      }, { connection: this.conn.duplicate() });
      await this.queue.upsertJobScheduler('low-stock-daily', { pattern: '0 7 * * *' }, { name: 'low-stock-scan' });
      await this.queue.upsertJobScheduler('overdue-daily', { pattern: '15 0 * * *' }, { name: 'overdue-scan' });
      this.log.log('Background queue ready');
    } catch (e) {
      this.log.warn(`Redis unavailable (${(e as Error).message}); jobs run inline`);
      this.queue = undefined;
    }
  }
  async onModuleDestroy() { await this.worker?.close(); await this.queue?.close(); this.conn?.disconnect(); }

  async email(m: MailMessage) {
    if (this.queue) await this.queue.add('email', m, { attempts: 5, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000 });
    else this.mail.send(m).catch(() => undefined);
  }

  async notifyPermission(permission: string, n: { type: string; title: string; body: string; link?: string }) {
    const users = await this.prisma.user.findMany({ where: { status: 'ACTIVE', type: 'EMPLOYEE', roles: { some: { role: { permissions: { some: { permission: { key: permission } } } } } } }, select: { id: true } });
    if (users.length) await this.prisma.notification.createMany({ data: users.map((u) => ({ userId: u.id, ...n })) });
  }

  async lowStockScan() {
    const rows = await this.prisma.$queryRaw<{ sku: string; name: string; available: string }[]>`
      SELECT v.sku, p.name, (b."onHandQty" - b."reservedQty")::text AS available
      FROM inventory_balances b JOIN product_variants v ON v.id=b."variantId" JOIN products p ON p.id=v."productId"
      WHERE p.status='ACTIVE' AND v."minStockLevel" > 0 AND b."onHandQty" - b."reservedQty" <= v."minStockLevel"`;
    if (!rows.length) return;
    await this.notifyPermission('inventory.view', { type: 'LOW_STOCK', title: `${rows.length} SKU(s) at or below minimum`, body: rows.slice(0, 10).map((r) => r.sku).join(', '), link: '/admin/inventory?filter=low' });
    const s = await this.prisma.companySettings.findFirst();
    if (s?.lowStockEmailRecipients?.length) await this.email({ to: s.lowStockEmailRecipients, subject: 'Low stock alert', html: templates.lowStock(rows) });
  }

  async overdueScan() {
    const r = await this.prisma.salesInvoice.updateMany({ where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] }, dueDate: { lt: new Date() }, balanceDue: { gt: 0 } }, data: { status: 'OVERDUE' } });
    if (r.count) await this.notifyPermission('reports.financial', { type: 'INVOICE_OVERDUE', title: `${r.count} invoice(s) became overdue`, body: 'Review accounts receivable aging.', link: '/admin/reports?report=ar-aging' });
    return d(r.count);
  }
}
