import { PaymentTermsType } from '@prisma/client';

export const TERM_DAYS: Record<PaymentTermsType, number> = {
  PREPAID: 0, DUE_ON_RECEIPT: 0, NET_15: 15, NET_30: 30, NET_45: 45, NET_60: 60,
};
export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);
export const dueDateFor = (terms: PaymentTermsType, from = new Date()) => addDays(from, TERM_DAYS[terms]);
export const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
