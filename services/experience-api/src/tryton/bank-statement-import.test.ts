import { describe, expect, test } from "bun:test";

import {
  parseCsvBankStatement,
  parseMt940BankStatement,
  parseStatementAmount,
  parseStatementDate,
} from "./bank-statement-import";

describe("bank statement import parsers", () => {
  test("parses Indian CSV debit/credit columns with a quoted description", () => {
    const parsed = parseCsvBankStatement(
      [
        "Date,Narration,Withdrawal,Deposit,Reference",
        '09/12/2026,"Supplier payment, BBT-000008",100.00,,BBT-000008',
        "10/12/2026,Customer receipt,,50.00,RCPT-1",
      ].join("\n"),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0]).toMatchObject({
      date: "2026-12-09",
      description: "Supplier payment, BBT-000008",
      amountMinor: -10000n,
      reference: "BBT-000008",
    });
    expect(parsed.lines[1]).toMatchObject({
      date: "2026-12-10",
      description: "Customer receipt",
      amountMinor: 5000n,
    });
  });

  test("parses a signed amount with a Dr suffix and parentheses", () => {
    expect(parseStatementAmount("1,234.50 Dr")).toBe(-123450n);
    expect(parseStatementAmount("(25.00)")).toBe(-2500n);
    expect(parseStatementAmount("₹ 50.00 Cr")).toBe(5000n);
  });

  test("parses MT940 debit and credit fields with :86: descriptions", () => {
    const parsed = parseMt940BankStatement(
      [
        ":20:QC-IMPORT",
        ":25:123456789",
        ":28C:1",
        ":60F:C261209INR0,00",
        ":61:261209D100,00NTRFBBT-000008",
        ":86:Supplier payment",
        ":61:261210C50,00NTRFRCPT-1",
        ":86:Customer receipt",
        ":62F:C261210INR50,00",
      ].join("\n"),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0]).toMatchObject({
      date: "2026-12-09",
      description: "Supplier payment",
      amountMinor: -10000n,
    });
    expect(parsed.lines[1]).toMatchObject({
      date: "2026-12-10",
      description: "Customer receipt",
      amountMinor: 5000n,
    });
  });

  test("rejects malformed CSV rows and ambiguous dates", () => {
    const parsed = parseCsvBankStatement(
      ["Date,Description,Amount", "not-a-date,Bad row,10.00"].join("\n"),
    );
    expect(parsed.lines).toHaveLength(0);
    expect(parsed.errors[0]).toContain("invalid date");
    expect(parseStatementDate("31/02/2026")).toBe("");
  });

  test("rejects an MT940 field with an invalid amount", () => {
    const parsed = parseMt940BankStatement(
      [":60F:C261209INR0,00", ":61:261209DabcNTRF"].join("\n"),
    );
    expect(parsed.lines).toHaveLength(0);
    expect(parsed.errors[0]).toContain("invalid");
  });
});
