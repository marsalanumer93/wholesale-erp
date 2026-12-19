import { Injectable } from '@nestjs/common';
import { JournalEntry } from '@prisma/client';
import { Tx } from '../../common/prisma.service';
import { d, DecInput, money, sum, ZERO } from '../../common/money';
import { BusinessRuleError } from '../../common/errors';
import { SequenceService } from '../../common/sequence.service';
import { SystemAccount } from './accounts';

export interface PostingLine {
  account: SystemAccount | { id: string };
  debit?: DecInput;
  credit?: DecInput;
  description?: string;
  customerId?: string | null;
  supplierId?: string | null;
  variantId?: string | null;
  taxRateId?: string | null;
}

export interface PostingRequest {
  date?: Date;
  memo: string;
  sourceType: string;
  sourceId?: string | null;
  userId?: string | null;
  lines: PostingLine[];
}

/**
 * Double-entry posting engine. Every financial event in the system goes through
 * `post()`. Amounts are rounded to cents per line, negative amounts flip sides,
 * zero lines are dropped, and the entry must balance exactly — enforced here
 * AND by a deferred constraint trigger in the database.
 *
 * Designed for a future QuickBooks sync: entries carry sourceType/sourceId and
 * an `externalRef` column, and accounts carry `externalRef` for mapping.
 */
@Injectable()
export class PostingService {
  private accountIds = new Map<string, string>();
  constructor(private readonly seq: SequenceService) {}

  async accountId(tx: Tx, key: SystemAccount): Promise<string> {
    const cached = this.accountIds.get(key);
    if (cached) return cached;
    const a = await tx.financialAccount.findUnique({ where: { systemKey: key } });
    if (!a) throw new BusinessRuleError('ACCOUNT_MISSING', `System account ${key} is not configured (run the seed)`);
    this.accountIds.set(key, a.id);
    return a.id;
  }

  async post(tx: Tx, req: PostingRequest): Promise<JournalEntry | null> {
    const lines: { accountId: string; debit: ReturnType<typeof d>; credit: ReturnType<typeof d>; l: PostingLine }[] = [];
    for (const l of req.lines) {
      let net = money(d(l.debit).minus(d(l.credit)));
      if (net.isZero()) continue;
      const accountId = typeof l.account === 'string' ? await this.accountId(tx, l.account) : l.account.id;
      lines.push({ accountId, debit: net.isPositive() ? net : ZERO, credit: net.isNegative() ? net.neg() : ZERO, l });
    }
    if (lines.length === 0) return null; // nothing financial happened (e.g. zero-cost items)
    const dr = sum(lines.map((x) => x.debit));
    const cr = sum(lines.map((x) => x.credit));
    if (!dr.equals(cr)) {
      throw new BusinessRuleError('UNBALANCED_JOURNAL', `Journal for ${req.sourceType} does not balance (Dr ${dr} / Cr ${cr})`);
    }
    const number = await this.seq.next(tx, 'JOURNAL');
    return tx.journalEntry.create({
      data: {
        number, entryDate: req.date ?? new Date(), memo: req.memo, sourceType: req.sourceType, sourceId: req.sourceId ?? null,
        totalDebit: dr, totalCredit: cr, postedById: req.userId ?? null,
        lines: {
          create: lines.map((x) => ({
            accountId: x.accountId, debit: x.debit, credit: x.credit, description: x.l.description,
            customerId: x.l.customerId ?? null, supplierId: x.l.supplierId ?? null, variantId: x.l.variantId ?? null, taxRateId: x.l.taxRateId ?? null,
          })),
        },
      },
    });
  }

  /** Reverse a posted entry with a mirror entry (never edit/delete). */
  async reverse(tx: Tx, entryId: string, memo: string, userId?: string | null): Promise<JournalEntry> {
    const je = await tx.journalEntry.findUniqueOrThrow({ where: { id: entryId }, include: { lines: true } });
    if (je.status === 'REVERSED') throw new BusinessRuleError('ALREADY_REVERSED', `Journal ${je.number} already reversed`);
    const number = await this.seq.next(tx, 'JOURNAL');
    const rev = await tx.journalEntry.create({
      data: {
        number, entryDate: new Date(), memo, sourceType: je.sourceType, sourceId: je.sourceId, reversalOfId: je.id,
        totalDebit: je.totalCredit, totalCredit: je.totalDebit, postedById: userId ?? null,
        lines: { create: je.lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit, description: `Reversal: ${l.description ?? ''}`, customerId: l.customerId, supplierId: l.supplierId, variantId: l.variantId })) },
      },
    });
    await tx.journalEntry.update({ where: { id: je.id }, data: { status: 'REVERSED' } });
    return rev;
  }
}
