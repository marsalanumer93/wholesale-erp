import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

export interface MailMessage { to: string | string[]; subject: string; html: string; text?: string; attachments?: { filename: string; content: Buffer }[] }

/** SMTP transport (works with SES, Postmark, SendGrid, Mailpit). Sends are queued via NotificationsQueue. */
@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);
  private transporter: Transporter;
  constructor(private readonly config: ConfigService) {
    this.transporter = nodemailer.createTransport({
      host: config.get('SMTP_HOST', 'localhost'), port: Number(config.get('SMTP_PORT', 1025)),
      secure: Number(config.get('SMTP_PORT', 1025)) === 465,
      auth: config.get('SMTP_USER') ? { user: config.get('SMTP_USER'), pass: config.get('SMTP_PASS') } : undefined,
    });
  }
  async send(m: MailMessage) {
    if (this.config.get('NODE_ENV') === 'test') return;
    try {
      await this.transporter.sendMail({ from: this.config.get('MAIL_FROM', 'no-reply@example.com'), ...m });
    } catch (e) {
      this.log.error(`Email to ${m.to} failed: ${(e as Error).message}`);
      throw e;
    }
  }
}

export const templates = {
  layout: (title: string, body: string) => `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#f4f5f7;padding:24px">
    <div style="max-width:560px;margin:auto;background:#fff;border-radius:8px;padding:24px"><h2 style="margin-top:0">${title}</h2>${body}</div></body></html>`,
  passwordReset: (link: string) => templates.layout('Reset your password', `<p>Click below to choose a new password. The link expires in 1 hour.</p><p><a href="${link}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`),
  accountPending: (company: string) => templates.layout('Application received', `<p>Thanks for registering <b>${company}</b>. Our team will review your business account and email you once approved.</p>`),
  accountApproved: (company: string, link: string) => templates.layout('Your account is approved', `<p><b>${company}</b> can now see wholesale pricing and order online.</p><p><a href="${link}">Sign in</a></p>`),
  orderConfirmation: (num: string, total: string) => templates.layout(`Order ${num} confirmed`, `<p>We received your order <b>${num}</b> totalling <b>$${total}</b>.</p>`),
  invoice: (num: string, total: string, due: string) => templates.layout(`Invoice ${num}`, `<p>Invoice <b>${num}</b> for <b>$${total}</b> is due on <b>${due}</b>. The PDF is attached.</p>`),
  shipment: (num: string, tracking?: string | null) => templates.layout(`Shipment ${num} dispatched`, `<p>Your order is on its way.${tracking ? ` Tracking: <b>${tracking}</b>` : ''}</p>`),
  lowStock: (rows: { sku: string; name: string; available: string }[]) => templates.layout('Low stock alert', `<table>${rows.map((r) => `<tr><td>${r.sku}</td><td>${r.name}</td><td>${r.available}</td></tr>`).join('')}</table>`),
};
