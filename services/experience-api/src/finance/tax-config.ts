/**
 * Finance tax configuration helpers (Phase 1.5).
 *
 * TCS under section 194-O of the Income-tax Act applies to marketplace seller payments.
 * The rate is business configuration with an effective date, not a code constant:
 * every change is a dated row in `finance_tax_config`, and the rate that applies to an
 * order is the latest row whose `effective_from` is on or before the order's date.
 */

export const TCS_CONFIG_CODE = "tcs_194o";
/** Statutory fallback when no configuration row exists (0.5% = 50 bps). */
export const DEFAULT_TCS_RATE_BPS = 50;
export const MAX_TCS_RATE_BPS = 1000;

export type TcsRateRow = {
  rateBps: number;
  effectiveFrom: string;
  reason: string | null;
  updatedBy: string | null;
  createdAt: string | null;
};

export type TcsRateInput = {
  rateBps: number;
  effectiveFrom: string;
  reason: string;
  updatedBy?: string | null;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Validate a proposed TCS rate row. Returns the problem message, or null when valid. */
export function validateTcsRateInput(input: Partial<TcsRateInput>): string | null {
  if (!Number.isInteger(input.rateBps) || (input.rateBps as number) < 0 || (input.rateBps as number) > MAX_TCS_RATE_BPS) {
    return `rate_bps must be an integer between 0 and ${MAX_TCS_RATE_BPS}.`;
  }
  if (!input.effectiveFrom || !DATE_PATTERN.test(input.effectiveFrom)) {
    return "effective_from must be a date in YYYY-MM-DD format.";
  }
  const [year, month, day] = input.effectiveFrom.split("-").map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return "effective_from is not a valid calendar date.";
  }
  if (!input.reason || !input.reason.trim()) {
    return "A reason is required for a TCS rate change.";
  }
  return null;
}

/**
 * The TCS rate in basis points that applies on `onDate` (YYYY-MM-DD): the row with the latest
 * `effectiveFrom` on or before that date, or the statutory default when none applies.
 */
export function pickTcsRateBps(
  rows: readonly Readonly<{ rateBps: number; effectiveFrom: string }>[],
  onDate: string,
): number {
  let best: { rateBps: number; effectiveFrom: string } | null = null;
  for (const row of rows) {
    if (row.effectiveFrom > onDate) continue;
    if (!best || row.effectiveFrom > best.effectiveFrom) best = row;
  }
  return best ? best.rateBps : DEFAULT_TCS_RATE_BPS;
}

/** "0.5%" from 50 bps, "0.75%" from 75 bps, trailing zeros trimmed. */
export function formatRatePercent(bps: number): string {
  const value = (bps / 100).toFixed(2).replace(/\.?0+$/, "");
  return `${value}%`;
}

/** Today's date in IST as YYYY-MM-DD (the business runs on India dates). */
export function indiaDate(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}
