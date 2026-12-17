/**
 * COD maker-checker helpers.
 *
 * Settlement (dues) receipts at or above the configured threshold require a second
 * finance operator's approval before they are recorded against a seller statement.
 * A threshold of 0 requires approval for every receipt; an unset or invalid value
 * falls back to the default (INR 50,000) so the guard cannot be disabled by a typo.
 */

export const DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR = 5_000_000;

export function parseReceiptApprovalThreshold(raw: unknown): number {
  if (raw === undefined || raw === null) return DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR;
  const text = String(raw).trim();
  if (!text) return DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR;
  return parsed;
}

export function receiptRequiresApproval(amountMinor: number, thresholdMinor: number): boolean {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return false;
  const threshold = Number.isSafeInteger(thresholdMinor) && thresholdMinor >= 0
    ? thresholdMinor
    : DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR;
  if (threshold === 0) return true;
  return amountMinor >= threshold;
}
