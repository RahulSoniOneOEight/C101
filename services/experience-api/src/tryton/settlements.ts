import type { OutboxEntry } from "./outbox.js";
import { codDuesPosting, codReceiptPosting } from "./posting-maps.js";

export interface CodReceiptForPosting {
  id?: string;
  amount_minor: number;
  received_at?: string;
}

export interface CodStatementForPosting {
  seller_id: string;
  period: string;
  amount_due_minor: number;
  commission_minor: number;
  gst_on_commission_minor: number;
  tcs_minor: number;
  cod_fee_minor: number;
  adjustments_minor: number;
  period_closed?: boolean;
  receipts?: CodReceiptForPosting[];
}

export interface EnqueueOptions {
  company: string;
  date: string;
}

export interface SettlementEnqueueResult {
  references: string[];
  entries: OutboxEntry[];
}

interface Enqueueable {
  enqueue(posting: ReturnType<typeof codDuesPosting>): Promise<OutboxEntry>;
}

/**
 * Convert COD settlement statement rows and their receipts into outbox postings.
 * Only the current period's dues and recorded receipts are posted; carry-forward is
 * already represented by prior-period dues in Tryton.
 */
export async function enqueueCodSettlements(
  outbox: Enqueueable,
  statements: CodStatementForPosting[],
  options: EnqueueOptions,
): Promise<SettlementEnqueueResult> {
  const references: string[] = [];
  const entries: OutboxEntry[] = [];

  for (const statement of statements) {
    if (statement.period_closed) {
      throw new Error(`COD period ${statement.period} is closed for seller ${statement.seller_id}`);
    }
    if (statement.amount_due_minor > 0) {
      const posting = codDuesPosting({
        company: options.company,
        period: statement.period,
        date: options.date,
        sellerId: statement.seller_id,
        commissionMinor: statement.commission_minor,
        gstOnCommissionMinor: statement.gst_on_commission_minor,
        tcsMinor: statement.tcs_minor,
        codFeeMinor: statement.cod_fee_minor,
        adjustmentsMinor: statement.adjustments_minor,
        amountDueMinor: statement.amount_due_minor,
      });
      references.push(posting.reference);
      entries.push(await outbox.enqueue(posting));
    }

    const receipts = statement.receipts ?? [];
    for (const [index, receipt] of receipts.entries()) {
      if (receipt.amount_minor <= 0) continue;
      const posting = codReceiptPosting({
        company: options.company,
        period: statement.period,
        date: receipt.received_at
          ? receipt.received_at.slice(0, 10)
          : options.date,
        sellerId: statement.seller_id,
        amountMinor: receipt.amount_minor,
        receiptId: receipt.id ?? String(index + 1),
      });
      references.push(posting.reference);
      entries.push(await outbox.enqueue(posting));
    }
  }

  return { references, entries };
}
