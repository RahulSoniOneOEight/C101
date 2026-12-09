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

export interface PrepaidSaleInput {
  company: string;
  date: string;
  sourceId: string;
  sellerId: string;
  /** Amount collected from the buyer, including any tax and shipping. */
  grossMinor: number;
  /** Net amount owed to the seller. */
  sellerPayableMinor: number;
  commissionMinor: number;
  gstOnCommissionMinor: number;
  tcsMinor: number;
  feeMinor?: number;
}

/** Prepaid marketplace sale: gateway clearing against seller payable and deductions. */
export function prepaidSalePosting(input: PrepaidSaleInput): JournalPosting {
  const party = `SELLER-${input.sellerId}`;
  const fee = input.feeMinor ?? 0;
  const credits =
    input.sellerPayableMinor +
    input.commissionMinor +
    input.gstOnCommissionMinor +
    input.tcsMinor +
    fee;
  if (input.grossMinor <= 0) throw new Error("Prepaid gross amount must be positive");
  if (credits !== input.grossMinor) {
    throw new Error(
      `Prepaid sale does not balance: components ${credits} vs gross ${input.grossMinor}`,
    );
  }
  const lines: PostingLine[] = [
    line("1120", input.grossMinor, 0),
  ];
  if (input.sellerPayableMinor) {
    lines.push(line("2100", 0, input.sellerPayableMinor, party));
  }
  if (input.commissionMinor) lines.push(line("4000", 0, input.commissionMinor));
  if (input.gstOnCommissionMinor) lines.push(line("2200", 0, input.gstOnCommissionMinor));
  if (input.tcsMinor) lines.push(line("2210", 0, input.tcsMinor));
  if (fee) lines.push(line("4020", 0, fee));

  return {
    company: input.company,
    journal: "PREPAID",
    date: input.date,
    description: `Prepaid sale ${input.sourceId} · seller ${input.sellerId}`,
    reference: `PREPAID:${input.sourceId}`,
    amountUnit: "minor",
    lines,
  };
}

export interface SellerPayoutInput {
  company: string;
  date: string;
  payoutId: string;
  sellerId: string;
  amountMinor: number;
}

/** Seller payout recorded against the bank; execution is outside Tryton. */
export function sellerPayoutPosting(input: SellerPayoutInput): JournalPosting {
  if (input.amountMinor <= 0) throw new Error("Payout amount must be positive");
  return {
    company: input.company,
    journal: "PAYOUT",
    date: input.date,
    description: `Seller payout ${input.payoutId} · seller ${input.sellerId}`,
    reference: `PAYOUT:${input.payoutId}`,
    amountUnit: "minor",
    lines: [
      line("2100", input.amountMinor, 0, `SELLER-${input.sellerId}`),
      line("1120", 0, input.amountMinor),
    ],
  };
}

export interface RefundPostingInput {
  company: string;
  date: string;
  refundId: string;
  sellerId: string;
  grossMinor: number;
  sellerPayableMinor: number;
  commissionMinor: number;
  gstOnCommissionMinor: number;
  tcsMinor: number;
  feeMinor?: number;
  /** Clearing for gateway refunds, bank for COD bank transfers. */
  settlement?: "clearing" | "bank";
}

/** Buyer refund/credit note: reverse seller payable and marketplace deductions. */
export function refundPosting(input: RefundPostingInput): JournalPosting {
  const party = `SELLER-${input.sellerId}`;
  const fee = input.feeMinor ?? 0;
  const debits =
    input.sellerPayableMinor +
    input.commissionMinor +
    input.gstOnCommissionMinor +
    input.tcsMinor +
    fee;
  if (input.grossMinor <= 0) throw new Error("Refund gross amount must be positive");
  if (debits !== input.grossMinor) {
    throw new Error(
      `Refund does not balance: components ${debits} vs gross ${input.grossMinor}`,
    );
  }
  const lines: PostingLine[] = [];
  if (input.sellerPayableMinor) {
    lines.push(line("2100", input.sellerPayableMinor, 0, party));
  }
  if (input.commissionMinor) lines.push(line("4000", input.commissionMinor, 0));
  if (input.gstOnCommissionMinor) lines.push(line("2200", input.gstOnCommissionMinor, 0));
  if (input.tcsMinor) lines.push(line("2210", input.tcsMinor, 0));
  if (fee) lines.push(line("4020", fee, 0));
  lines.push(line(input.settlement === "bank" ? "1320" : "1120", 0, input.grossMinor));

  return {
    company: input.company,
    journal: "REFUND",
    date: input.date,
    description: `Refund ${input.refundId} · seller ${input.sellerId}`,
    reference: `REFUND:${input.refundId}`,
    amountUnit: "minor",
    lines,
  };
}

export interface AdjustmentPostingInput {
  company: string;
  date: string;
  adjustmentId: string;
  sellerId: string;
  /** Positive charges the seller; negative waives/credits the seller. */
  amountMinor: number;
  ledger?: "receivable" | "payable";
}

/** Finance adjustment against the seller's receivable or payable. */
export function adjustmentPosting(input: AdjustmentPostingInput): JournalPosting {
  if (input.amountMinor === 0) throw new Error("Adjustment amount cannot be zero");
  const party = `SELLER-${input.sellerId}`;
  const account = input.ledger === "payable" ? "2100" : "1200";
  const amount = Math.abs(input.amountMinor);
  const lines: PostingLine[] =
    input.amountMinor > 0
      ? [line(account, amount, 0, party), line("4100", 0, amount)]
      : [line("4100", amount, 0), line(account, 0, amount, party)];

  return {
    company: input.company,
    journal: "ADJ",
    date: input.date,
    description: `Seller adjustment ${input.adjustmentId} · seller ${input.sellerId}`,
    reference: `ADJ:${input.adjustmentId}`,
    amountUnit: "minor",
    lines,
  };
}
