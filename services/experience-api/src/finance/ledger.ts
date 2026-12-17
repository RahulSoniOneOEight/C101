/**
 * Account ledger drill-down (Phase 1.7) and voucher detail builders.
 *
 * Pure logic: the API reads posted Tryton move lines and these builders produce a
 * running-balance ledger for one account and a balanced voucher view for one move.
 */

export interface LedgerLineInput {
  lineId: number;
  moveId: number;
  moveNumber: string | null;
  date: string;
  journalCode: string;
  journalName: string;
  accountCode: string;
  partyCode: string | null;
  partyName: string | null;
  description: string | null;
  reference: string | null;
  debitMinor: number;
  creditMinor: number;
}

export interface LedgerLine extends LedgerLineInput {
  /** Running balance after this line (opening + debits - credits). */
  runningMinor: number;
}

export interface AccountLedger {
  account: { code: string; name: string };
  company: string;
  from: string;
  to: string;
  openingMinor: number;
  lines: LedgerLine[];
  totals: {
    debitMinor: number;
    creditMinor: number;
    closingMinor: number;
    count: number;
  };
}

export interface AccountLedgerInput {
  accountCode: string;
  accountName: string;
  company: string;
  from: string;
  to: string;
  openingMinor: number;
  lines: readonly LedgerLineInput[];
}

function sortLedgerLines(a: LedgerLineInput, b: LedgerLineInput): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.moveNumber ?? "").localeCompare(b.moveNumber ?? "") ||
    a.moveId - b.moveId ||
    a.lineId - b.lineId
  );
}

/**
 * Build an account ledger for [from, to]. Lines outside the range are ignored; lines are
 * sorted by date, move number and line id, and carry a debit-positive running balance.
 */
export function buildAccountLedger(input: AccountLedgerInput): AccountLedger {
  const inRange = input.lines
    .filter((line) => line.date >= input.from && line.date <= input.to)
    .slice()
    .sort(sortLedgerLines);
  let runningMinor = Math.round(input.openingMinor);
  let debitMinor = 0;
  let creditMinor = 0;
  const lines: LedgerLine[] = inRange.map((line) => {
    debitMinor += line.debitMinor;
    creditMinor += line.creditMinor;
    runningMinor += line.debitMinor - line.creditMinor;
    return { ...line, runningMinor };
  });
  return {
    account: { code: input.accountCode, name: input.accountName },
    company: input.company,
    from: input.from,
    to: input.to,
    openingMinor: Math.round(input.openingMinor),
    lines,
    totals: {
      debitMinor,
      creditMinor,
      closingMinor: Math.round(input.openingMinor) + debitMinor - creditMinor,
      count: lines.length,
    },
  };
}

export interface VoucherLineInput {
  lineId: number;
  accountCode: string;
  accountName: string;
  partyCode: string | null;
  partyName: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
}

export interface VoucherDetail {
  moveId: number;
  number: string | null;
  date: string;
  state: string;
  journalCode: string;
  journalName: string;
  description: string | null;
  reference: string | null;
  lines: VoucherLineInput[];
  totals: {
    debitMinor: number;
    creditMinor: number;
    balanced: boolean;
  };
}

export interface VoucherDetailInput {
  moveId: number;
  number: string | null;
  date: string;
  state: string;
  journalCode: string;
  journalName: string;
  description: string | null;
  reference: string | null;
  lines: readonly VoucherLineInput[];
}

/** Build a voucher view from a Tryton move and its lines (lines sorted by line id). */
export function buildVoucherDetail(input: VoucherDetailInput): VoucherDetail {
  const lines = input.lines.slice().sort((a, b) => a.lineId - b.lineId);
  const debitMinor = lines.reduce((sum, line) => sum + line.debitMinor, 0);
  const creditMinor = lines.reduce((sum, line) => sum + line.creditMinor, 0);
  return {
    moveId: input.moveId,
    number: input.number,
    date: input.date,
    state: input.state,
    journalCode: input.journalCode,
    journalName: input.journalName,
    description: input.description,
    reference: input.reference,
    lines,
    totals: { debitMinor, creditMinor, balanced: debitMinor === creditMinor },
  };
}
