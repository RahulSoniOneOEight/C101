import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR,
  parseReceiptApprovalThreshold,
  receiptRequiresApproval,
} from "./cod-approvals.js";

describe("COD receipt approval threshold", () => {
  test("parses env values and falls back safely", () => {
    expect(parseReceiptApprovalThreshold(undefined)).toBe(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR);
    expect(parseReceiptApprovalThreshold("")).toBe(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR);
    expect(parseReceiptApprovalThreshold("0")).toBe(0);
    expect(parseReceiptApprovalThreshold("250000")).toBe(250000);
    expect(parseReceiptApprovalThreshold("abc")).toBe(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR);
    expect(parseReceiptApprovalThreshold("-5")).toBe(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR);
    expect(parseReceiptApprovalThreshold("1.5")).toBe(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR);
  });

  test("requires approval at or above threshold and for all receipts when threshold is 0", () => {
    expect(receiptRequiresApproval(4_999_999, 5_000_000)).toBe(false);
    expect(receiptRequiresApproval(5_000_000, 5_000_000)).toBe(true);
    expect(receiptRequiresApproval(5_000_001, 5_000_000)).toBe(true);
    expect(receiptRequiresApproval(1, 0)).toBe(true);
    expect(receiptRequiresApproval(0, 5_000_000)).toBe(false);
    expect(receiptRequiresApproval(-100, 5_000_000)).toBe(false);
    // Invalid threshold falls back to the default guard.
    expect(receiptRequiresApproval(DEFAULT_RECEIPT_APPROVAL_THRESHOLD_MINOR, -1)).toBe(true);
  });
});
