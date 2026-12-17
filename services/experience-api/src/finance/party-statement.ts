/**
 * Party statement (Phase 1.3): all posted receivable/payable movements for one party over a
 * date range with an opening balance, per-line running balance and document classification
 * (chat/drill to the source voucher via moveId).
 */

export type PartyDocumentType =
  | "credit_note"
  | "debit_note"
  | "payment"
  | "sale"
  | "purchase"
  | "journal"
  | "other";

export interface PartyStatementLineInput {
  lineId: number;
  moveId: number;
  moveNumber: string | null;
  date: string;
  journalCode: string;
  journalName: string;
  accountCode: string;
  accountName: string;
  documentType: PartyDocumentType;
  reference: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
  maturityDate: string | null;
}

export interface PartyStatementLine extends PartyStatementLineInput {
  /** Running balance after this line (opening + debits - credits). */
  runningMinor: number;
}

export interface PartyStatement {
  party: { code: string; name: string | null };
  company: string;
  from: string;
  to: string;
  balanceConvention: "debit_positive";
  openingMinor: number;
  lines: PartyStatementLine[];
  totals: {
    debitMinor: number;
    creditMinor: number;
    closingMinor: number;
    count: number;
  };
}

export interface PartyStatementInput {
  party: { code: string; name: string | null };
  company: string;
  from: string;
  to: string;
  openingMinor: number;
  lines: readonly PartyStatementLineInput[];
}

/** Classify a Tryton move reference into a human-facing document type for the statement. */
export function classifyReference(reference: unknown): PartyDocumentType {
  const text = typeof reference === "string" ? reference.trim() : "";
  if (/^(CN|CRN)[:_/]/i.test(text)) return "credit_note";
  if (/^(DN|DBN)[:_/]/i.test(text)) return "debit_note";
  if (/^(COD-RCPT|PAYOUT|REFUND)[:_]/i.test(text)) return "payment";
  if (/^(COD-DUES|PREPAID)[:_]/i.test(text)) return "sale";
  if (/^manual[:_]/i.test(text)) return "journal";
  return "other";
}

function sortLines(a: PartyStatementLineInput, b: PartyStatementLineInput): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.moveNumber ?? "").localeCompare(b.moveNumber ?? "") ||
    a.moveId - b.moveId ||
    a.lineId - b.lineId
  );
}

/**
 * Build a party statement for [from, to]. Lines outside the range are ignored; lines are sorted
 * by date, move number and line id and carry a debit-positive running balance.
 */
export function buildPartyStatement(input: PartyStatementInput): PartyStatement {
  const inRange = input.lines
    .filter((line) => line.date >= input.from && line.date <= input.to)
    .slice()
    .sort(sortLines);
  const opening = Math.round(input.openingMinor);
  let runningMinor = opening;
  let debitMinor = 0;
  let creditMinor = 0;
  const lines: PartyStatementLine[] = inRange.map((line) => {
    debitMinor += line.debitMinor;
    creditMinor += line.creditMinor;
    runningMinor += line.debitMinor - line.creditMinor;
    return { ...line, runningMinor };
  });
  return {
    party: input.party,
    company: input.company,
    from: input.from,
    to: input.to,
    balanceConvention: "debit_positive",
    openingMinor: opening,
    lines,
    totals: {
      debitMinor,
      creditMinor,
      closingMinor: opening + debitMinor - creditMinor,
      count: lines.length,
    },
  };
}
