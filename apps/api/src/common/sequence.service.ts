import { Injectable } from '@nestjs/common';
import { Tx } from './prisma.service';

export const SEQUENCES = {
  SALES_ORDER: 'SO-',
  PURCHASE_ORDER: 'PO-',
  GOODS_RECEIPT: 'GRN-',
  SHIPMENT: 'SHP-',
  INVOICE: 'INV-',
  PAYMENT: 'PAY-',
  SUPPLIER_INVOICE: 'BILL-',
  SUPPLIER_PAYMENT: 'SPAY-',
  PURCHASE_RETURN: 'PRT-',
  CREDIT_NOTE: 'CN-',
  REFUND: 'RF-',
  SALES_RETURN: 'RMA-',
  STOCK_ADJUSTMENT: 'ADJ-',
  STOCK_COUNT: 'CNT-',
  JOURNAL: 'JE-',
  EXPENSE: 'EXP-',
  CUSTOMER: 'C',
  SUPPLIER: 'S',
} as const;
export type SequenceKey = keyof typeof SEQUENCES;

/**
 * Gap-free document numbers. The UPSERT…RETURNING takes a row lock on the
 * sequence row, so concurrent transactions serialize on it and a rollback
 * gives the number back.
 */
@Injectable()
export class SequenceService {
  async next(tx: Tx, key: SequenceKey): Promise<string> {
    const prefix = SEQUENCES[key];
    const rows = await tx.$queryRaw<{ value: number; padding: number; prefix: string }[]>`
      INSERT INTO document_sequences (key, prefix, "nextValue", padding, "updatedAt")
      VALUES (${key}, ${prefix}, 2, 6, now())
      ON CONFLICT (key) DO UPDATE SET "nextValue" = document_sequences."nextValue" + 1, "updatedAt" = now()
      RETURNING "nextValue" - 1 AS value, padding, prefix`;
    const r = rows[0];
    return `${r.prefix}${String(r.value).padStart(r.padding, '0')}`;
  }
}
