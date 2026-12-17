import { describe, expect, test } from "bun:test";
import {
  buildPartyStatement,
  classifyReference,
  type PartyStatementLineInput,
} from "./party-statement.js";

function line(overrides: Partial<PartyStatementLineInput>): PartyStatementLineInput {
  return {
    lineId: 1,
    moveId: 10,
    moveNumber: "BBI-000010",
    date: "2026-12-05",
    journalCode: "ADJ",
    journalName: "Finance adjustment",
    accountCode: "2000",
    accountName: "Trade Payables - Goods",
    documentType: "journal",
    reference: "CN:2026-12-05:SUP-001:abcd1234",
    description: "Purchase return",
    debitMinor: 0,
    creditMinor: 0,
    maturityDate: null,
    ...overrides,
  };
}

describe("party statement builder", () => {
  test("filters to the range, sorts and computes running balance", () => {
    const statement = buildPartyStatement({
      party: { code: "SUP-001", name: "Default Supplier" },
      company: "BazarBee Trading",
      from: "2026-12-01",
      to: "2026-12-31",
      openingMinor: -50000,
      lines: [
        line({ lineId: 3, moveId: 12, moveNumber: "BBI-000012", date: "2026-12-15", creditMinor: 118000 }),
        line({ lineId: 1, moveId: 11, moveNumber: "BBI-000011", date: "2026-12-05", debitMinor: 118000 }),
        line({ lineId: 2, moveId: 9, moveNumber: "BBI-000009", date: "2026-11-30", debitMinor: 999 }),
        line({ lineId: 4, moveId: 13, moveNumber: "BBI-000013", date: "2027-01-02", debitMinor: 500 }),
      ],
    });
    expect(statement.party.code).toBe("SUP-001");
    expect(statement.balanceConvention).toBe("debit_positive");
    expect(statement.openingMinor).toBe(-50000);
    expect(statement.lines.map((row) => row.moveNumber)).toEqual(["BBI-000011", "BBI-000012"]);
    expect(statement.lines.map((row) => row.runningMinor)).toEqual([68000, -50000]);
    expect(statement.totals).toEqual({
      debitMinor: 118000,
      creditMinor: 118000,
      closingMinor: -50000,
      count: 2,
    });
  });

  test("handles an empty period", () => {
    const statement = buildPartyStatement({
      party: { code: "SUP-001", name: null },
      company: "BazarBee Trading",
      from: "2026-10-01",
      to: "2026-10-31",
      openingMinor: 0,
      lines: [line({})],
    });
    expect(statement.lines).toEqual([]);
    expect(statement.totals).toEqual({ debitMinor: 0, creditMinor: 0, closingMinor: 0, count: 0 });
  });

  test("classifies references into document types", () => {
    expect(classifyReference("CN:2026-12-18:SUP-001:abcd")).toBe("credit_note");
    expect(classifyReference("CRN/2026/12/1")).toBe("credit_note");
    expect(classifyReference("DN:2026-12-18:SUP-001:abcd")).toBe("debit_note");
    expect(classifyReference("DBN/2026/1")).toBe("debit_note");
    expect(classifyReference("COD-RCPT:2026-12:seller:1")).toBe("payment");
    expect(classifyReference("PAYOUT:2026-12:seller")).toBe("payment");
    expect(classifyReference("REFUND:order:1")).toBe("payment");
    expect(classifyReference("COD-DUES:2026-12:seller")).toBe("sale");
    expect(classifyReference("PREPAID:order:seller")).toBe("sale");
    expect(classifyReference("manual:2026-12-18:qc")).toBe("journal");
    expect(classifyReference("SOMETHING-ELSE")).toBe("other");
    expect(classifyReference(null)).toBe("other");
  });
});
