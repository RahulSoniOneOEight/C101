import { describe, expect, test } from "bun:test";
import { codDuesPosting, codReceiptPosting } from "./posting-maps";

const dues = {
  company: "BazarBee India",
  period: "2026-12",
  date: "2026-12-09",
  sellerId: "sel_1",
  commissionMinor: 11970,
  gstOnCommissionMinor: 2155,
  tcsMinor: 1691,
  codFeeMinor: 0,
  adjustmentsMinor: 0,
  amountDueMinor: 15816,
};

describe("COD posting maps", () => {
  test("builds a balanced seller dues posting", () => {
    const posting = codDuesPosting(dues);
    expect(posting.reference).toBe("COD-DUES:2026-12:sel_1");
    expect(posting.lines[0]).toMatchObject({ account: "1200", debit: 15816, party: "SELLER-sel_1" });
    expect(posting.lines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0)).toBe(15816);
    expect(posting.lines.reduce((sum, line) => sum + Number(line.credit ?? 0), 0)).toBe(15816);
  });

  test("rejects a dues statement whose components do not match the amount due", () => {
    expect(() => codDuesPosting({ ...dues, amountDueMinor: 1 })).toThrow("do not balance");
  });

  test("posts a negative adjustment on the debit side", () => {
    const posting = codDuesPosting({ ...dues, adjustmentsMinor: -100, amountDueMinor: 15716 });
    const adjustment = posting.lines.find(line => line.account === "4100");
    expect(adjustment).toMatchObject({ debit: 100, credit: 0 });
  });

  test("builds a receipt into the COD clearing account", () => {
    const posting = codReceiptPosting({
      company: "BazarBee India", period: "2026-12", date: "2026-12-09",
      sellerId: "sel_1", amountMinor: 5816,
    });
    expect(posting.reference).toBe("COD-RCPT:2026-12:sel_1:5816");
    expect(posting.lines).toEqual([
      { account: "1120", debit: 5816, credit: 0 },
      { account: "1200", debit: 0, credit: 5816, party: "SELLER-sel_1" },
    ]);
  });
});
