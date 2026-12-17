import { describe, expect, test } from "bun:test";
import {
  buildAccountLedger,
  buildVoucherDetail,
  type LedgerLineInput,
} from "./ledger.js";

function line(overrides: Partial<LedgerLineInput>): LedgerLineInput {
  return {
    lineId: 1,
    moveId: 10,
    moveNumber: "BBI-000010",
    date: "2026-12-05",
    journalCode: "MISC",
    journalName: "Miscellaneous",
    accountCode: "5040",
    partyCode: null,
    partyName: null,
    description: "Rounding",
    reference: "manual:ref",
    debitMinor: 0,
    creditMinor: 0,
    ...overrides,
  };
}

describe("account ledger builder", () => {
  const lines: LedgerLineInput[] = [
    line({ lineId: 2, moveId: 12, moveNumber: "BBI-000012", date: "2026-12-10", creditMinor: 250 }),
    line({ lineId: 1, moveId: 10, moveNumber: "BBI-000010", date: "2026-12-05", debitMinor: 1000 }),
    line({ lineId: 3, moveId: 13, moveNumber: "BBI-000013", date: "2026-11-30", debitMinor: 999 }),
    line({ lineId: 4, moveId: 14, moveNumber: "BBI-000014", date: "2027-01-02", debitMinor: 500 }),
  ];

  test("filters to the range, sorts and computes running balance", () => {
    const ledger = buildAccountLedger({
      accountCode: "5040",
      accountName: "Rounding Differences",
      company: "BazarBee India",
      from: "2026-12-01",
      to: "2026-12-31",
      openingMinor: 400,
      lines,
    });
    expect(ledger.account).toEqual({ code: "5040", name: "Rounding Differences" });
    expect(ledger.openingMinor).toBe(400);
    expect(ledger.lines.map((row) => row.moveNumber)).toEqual(["BBI-000010", "BBI-000012"]);
    expect(ledger.lines.map((row) => row.runningMinor)).toEqual([1400, 1150]);
    expect(ledger.totals).toEqual({
      debitMinor: 1000,
      creditMinor: 250,
      closingMinor: 1150,
      count: 2,
    });
  });

  test("handles an empty period and credit-only movements", () => {
    const empty = buildAccountLedger({
      accountCode: "1110",
      accountName: "Cash - Office",
      company: "BazarBee India",
      from: "2026-10-01",
      to: "2026-10-31",
      openingMinor: 5000,
      lines,
    });
    expect(empty.lines).toEqual([]);
    expect(empty.totals).toEqual({ debitMinor: 0, creditMinor: 0, closingMinor: 5000, count: 0 });

    const creditOnly = buildAccountLedger({
      accountCode: "1110",
      accountName: "Cash - Office",
      company: "BazarBee India",
      from: "2026-12-01",
      to: "2026-12-31",
      openingMinor: 100,
      lines: [line({ accountCode: "1110", creditMinor: 100 })],
    });
    expect(creditOnly.lines[0].runningMinor).toBe(0);
    expect(creditOnly.totals.closingMinor).toBe(0);
  });
});

describe("voucher detail builder", () => {
  test("sorts lines by id, totals both sides and checks balance", () => {
    const voucher = buildVoucherDetail({
      moveId: 1,
      number: "BBI-000001",
      date: "2026-12-18",
      state: "posted",
      journalCode: "MISC",
      journalName: "Miscellaneous",
      description: "Bank charges",
      reference: "manual:2026-12-18:qc-posting-1",
      lines: [
        { lineId: 2, accountCode: "1110", accountName: "Cash - Office", partyCode: null, partyName: null, description: null, debitMinor: 0, creditMinor: 100 },
        { lineId: 1, accountCode: "5040", accountName: "Rounding Differences", partyCode: null, partyName: null, description: "Rounding", debitMinor: 100, creditMinor: 0 },
      ],
    });
    expect(voucher.lines.map((row) => row.lineId)).toEqual([1, 2]);
    expect(voucher.lines[0].accountCode).toBe("5040");
    expect(voucher.totals).toEqual({ debitMinor: 100, creditMinor: 100, balanced: true });
    expect(voucher.reference).toBe("manual:2026-12-18:qc-posting-1");
  });

  test("flags an unbalanced voucher", () => {
    const voucher = buildVoucherDetail({
      moveId: 2,
      number: null,
      date: "2026-12-18",
      state: "draft",
      journalCode: "MISC",
      journalName: "Miscellaneous",
      description: null,
      reference: null,
      lines: [
        { lineId: 1, accountCode: "5040", accountName: "Rounding", partyCode: null, partyName: null, description: null, debitMinor: 100, creditMinor: 0 },
        { lineId: 2, accountCode: "1110", accountName: "Cash", partyCode: "SUP-001", partyName: "Default Supplier", description: null, debitMinor: 0, creditMinor: 90 },
      ],
    });
    expect(voucher.totals).toEqual({ debitMinor: 100, creditMinor: 90, balanced: false });
    expect(voucher.lines[1].partyName).toBe("Default Supplier");
  });
});
