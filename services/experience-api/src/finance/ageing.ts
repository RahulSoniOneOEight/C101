/**
 * AR / AP ageing report builder (Phase 1.3).
 *
 * Pure logic: Tryton posts the general ledger; an open item is a posted move line on a
 * receivable or payable account with no reconciliation link (Tryton clears `reconciliation`
 * once the line is fully matched). Amounts are returned in minor units (paise).
 */

export type AgeingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";
export const AGEING_BUCKETS: readonly AgeingBucket[] = ["current", "1-30", "31-60", "61-90", "90+"];

export type AgeingKind = "receivable" | "payable";
export type AgeingFilter = AgeingKind | "both";

export type AgeingSourceLine = {
  kind: AgeingKind;
  partyCode: string | null;
  partyName: string | null;
  accountCode: string;
  date: string;
  dueDate: string | null;
  /** Signed minor-unit balance from the party's perspective: positive = owed to us (AR) or by us (AP). */
  amountMinor: number;
};

export type PartyAgeing = {
  party: string;
  name: string | null;
  buckets: Record<AgeingBucket, number>;
  totalMinor: number;
};

export type AgeingReport = {
  asOf: string;
  kind: AgeingFilter;
  buckets: Record<AgeingBucket, number>;
  totalMinor: number;
  parties: PartyAgeing[];
};

function emptyBuckets(): Record<AgeingBucket, number> {
  return { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
}

function dayNumber(value: string): number {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/** Whole days past the due date (negative = not yet due). */
export function daysOverdue(dueDate: string, asOf: string): number {
  return dayNumber(asOf) - dayNumber(dueDate);
}

export function bucketForDaysOverdue(days: number): AgeingBucket {
  if (days <= 0) return "current";
  if (days <= 30) return "1-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

/**
 * Parse a Tryton amount into integer minor units. Tryton JSON-RPC returns Decimal values as
 * `{ __class__: "Decimal", decimal: "1234.50" }`; plain strings and numbers are accepted too.
 */
export function parseTrytonMinor(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) : 0;
  let trimmed: string;
  if (typeof value === "string") {
    trimmed = value.trim();
  } else if (value && typeof value === "object" && "decimal" in value) {
    trimmed = String((value as { decimal: unknown }).decimal).trim();
  } else {
    return 0;
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return 0;
  const negative = trimmed.startsWith("-");
  const [whole, fraction = ""] = trimmed.replace("-", "").split(".");
  const minor = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return negative ? -minor : minor;
}

/**
 * Parse a Tryton date into YYYY-MM-DD. Tryton JSON-RPC returns dates as
 * `{ __class__: "date", year, month, day }`; ISO strings are accepted too. Returns "" if unknown.
 */
export function parseTrytonDate(value: unknown): string {
  if (typeof value === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
    return match ? match[1] : "";
  }
  if (value && typeof value === "object") {
    const date = value as { year?: unknown; month?: unknown; day?: unknown };
    if (
      Number.isInteger(date.year) &&
      Number.isInteger(date.month) &&
      Number.isInteger(date.day)
    ) {
      return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    }
  }
  return "";
}

/** Net open amount for a line in minor units (only positive balances are aged). */
export function openAmountMinor(line: Pick<AgeingSourceLine, "kind" | "amountMinor">): number {
  return line.amountMinor > 0 ? Math.round(line.amountMinor) : 0;
}

/**
 * Build the ageing report as of `asOf` (YYYY-MM-DD). Lines whose due date is missing fall back to
 * the posting date. Parties with no code are grouped under "UNALLOCATED". Sorted by total desc.
 */
export function buildAgeingReport(
  lines: readonly AgeingSourceLine[],
  asOf: string,
  kind: AgeingFilter = "both",
): AgeingReport {
  const buckets = emptyBuckets();
  const byParty = new Map<string, PartyAgeing>();
  let totalMinor = 0;
  for (const line of lines) {
    if (kind !== "both" && line.kind !== kind) continue;
    const amount = openAmountMinor(line);
    if (amount <= 0) continue;
    const due = line.dueDate && line.dueDate.length >= 10 ? line.dueDate : line.date;
    const bucket = bucketForDaysOverdue(daysOverdue(due, asOf));
    const partyKey = line.partyCode?.trim() || "UNALLOCATED";
    let entry = byParty.get(partyKey);
    if (!entry) {
      entry = { party: partyKey, name: line.partyName, buckets: emptyBuckets(), totalMinor: 0 };
      byParty.set(partyKey, entry);
    }
    if (!entry.name && line.partyName) entry.name = line.partyName;
    entry.buckets[bucket] += amount;
    entry.totalMinor += amount;
    buckets[bucket] += amount;
    totalMinor += amount;
  }
  const parties = [...byParty.values()].sort(
    (a, b) => b.totalMinor - a.totalMinor || a.party.localeCompare(b.party),
  );
  return { asOf, kind, buckets, totalMinor, parties };
}
