import type { JournalPosting, PostingLine } from "./posting.js";

export interface CodDuesInput {
  company: string;
  period: string;
  date: string;
  sellerId: string;
  currency?: string;
  commissionMinor: number;
  gstOnCommissionMinor: number;
  tcsMinor: number;
  codFeeMinor: number;
  adjustmentsMinor: number;
  amountDueMinor: number;
}

export interface CodReceiptInput {
  company: string;
  period: string;
  date: string;
  sellerId: string;
  currency?: string;
  amountMinor: number;
  receiptId?: string;
}

const line = (
  account: string,
  debit: number,
  credit: number,
  party?: string,
): PostingLine => ({
  account,
  ...(party ? { party } : {}),
  debit,
  credit,
});

/**
 * COD seller dues: the seller owes commission, GST on commission, TCS and any fee.
 * BazarBee does not receive the goods cash, so there is no bank line.
 */
export function codDuesPosting(input: CodDuesInput): JournalPosting {
  const party = `SELLER-${input.sellerId}`;
  const lines: PostingLine[] = [
    line("1200", input.amountDueMinor, 0, party),
  ];
  if (input.commissionMinor) lines.push(line("4000", 0, input.commissionMinor));
  if (input.gstOnCommissionMinor) lines.push(line("2200", 0, input.gstOnCommissionMinor));
  if (input.tcsMinor) lines.push(line("2210", 0, input.tcsMinor));
  if (input.codFeeMinor) lines.push(line("4020", 0, input.codFeeMinor));
  if (input.adjustmentsMinor > 0) {
    lines.push(line("4100", 0, input.adjustmentsMinor));
  } else if (input.adjustmentsMinor < 0) {
    lines.push(line("4100", Math.abs(input.adjustmentsMinor), 0));
  }

  const expected = input.commissionMinor + input.gstOnCommissionMinor
    + input.tcsMinor + input.codFeeMinor + input.adjustmentsMinor;
  if (expected !== input.amountDueMinor) {
    throw new Error(
      `COD dues do not balance: components ${expected} vs amount due ${input.amountDueMinor}`,
    );
  }

  return {
    company: input.company,
    journal: "COD-DUES",
    date: input.date,
    description: `COD dues ${input.period} · seller ${input.sellerId}`,
    reference: `COD-DUES:${input.period}:${input.sellerId}`,
    amountUnit: "minor",
    lines,
  };
}

/** Receipt of seller dues into the COD/UPI clearing account. */
export function codReceiptPosting(input: CodReceiptInput): JournalPosting {
  if (input.amountMinor <= 0) throw new Error("Receipt amount must be positive");
  return {
    company: input.company,
    journal: "COD-RCPT",
    date: input.date,
    description: `COD receipt ${input.period} · seller ${input.sellerId}`,
    reference: `COD-RCPT:${input.period}:${input.sellerId}:${input.receiptId ?? input.amountMinor}`,
    amountUnit: "minor",
    lines: [
      line("1120", input.amountMinor, 0),
      line("1200", 0, input.amountMinor, `SELLER-${input.sellerId}`),
    ],
  };
}
