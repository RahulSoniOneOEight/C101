import { describe, expect, test } from "bun:test";
import {
  adjustmentPosting,
  codDuesPosting,
  codReceiptPosting,
  prepaidSalePosting,
  refundPosting,
  sellerPayoutPosting,
} from "./posting-maps";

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
    expect(posting.lines.some(line => line.account === "2220")).toBe(false);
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

  test("builds a balanced prepaid sale posting", () => {
    const posting = prepaidSalePosting({
      company: "BazarBee India",
      date: "2026-12-09",
      sourceId: "ord_1:sel_1",
      sellerId: "sel_1",
      grossMinor: 10000,
      sellerPayableMinor: 9596,
      commissionMinor: 300,
      gstOnCommissionMinor: 54,
      tcsMinor: 50,
    });
    expect(posting.journal).toBe("PREPAID");
    expect(posting.reference).toBe("PREPAID:ord_1:sel_1");
    expect(posting.lines.find(line => line.account === "2100")).toMatchObject({
      credit: 9596,
      party: "SELLER-sel_1",
    });
    expect(posting.lines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0)).toBe(10000);
    expect(posting.lines.reduce((sum, line) => sum + Number(line.credit ?? 0), 0)).toBe(10000);
    expect(posting.lines.find(line => line.account === "1120")).toMatchObject({
      debit: 10000,
    });
    expect(posting.lines.some(line => line.account === "2220")).toBe(false);
    expect(() =>
      prepaidSalePosting({
        company: "BazarBee India",
        date: "2026-12-09",
        sourceId: "ord_1:sel_1",
        sellerId: "sel_1",
        grossMinor: 10000,
        sellerPayableMinor: 1,
        commissionMinor: 300,
        gstOnCommissionMinor: 54,
        tcsMinor: 50,
      }),
    ).toThrow("does not balance");
  });

  test("builds a payout against the bank", () => {
    const posting = sellerPayoutPosting({
      company: "BazarBee India",
      date: "2026-12-09",
      payoutId: "pay_1",
      sellerId: "sel_1",
      amountMinor: 5000,
    });
    expect(posting.journal).toBe("PAYOUT");
    expect(posting.reference).toBe("PAYOUT:pay_1");
    expect(posting.lines).toEqual([
      { account: "2100", debit: 5000, credit: 0, party: "SELLER-sel_1" },
      { account: "1120", debit: 0, credit: 5000 },
    ]);
  });

  test("builds a refund that reverses deductions", () => {
    const posting = refundPosting({
      company: "BazarBee India",
      date: "2026-12-09",
      refundId: "ref_1",
      sellerId: "sel_1",
      grossMinor: 2000,
      sellerPayableMinor: 1850,
      commissionMinor: 100,
      gstOnCommissionMinor: 18,
      tcsMinor: 32,
      settlement: "bank",
    });
    expect(posting.journal).toBe("REFUND");
    expect(posting.reference).toBe("REFUND:ref_1");
    expect(posting.lines.find(line => line.account === "1320")).toMatchObject({
      credit: 2000,
    });
    expect(posting.lines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0)).toBe(2000);
  });

  test("builds receivable and payable adjustments", () => {
    const debit = adjustmentPosting({
      company: "BazarBee India",
      date: "2026-12-09",
      adjustmentId: "adj_1",
      sellerId: "sel_1",
      amountMinor: -500,
    });
    expect(debit.journal).toBe("ADJ");
    expect(debit.lines).toEqual([
      { account: "4100", debit: 500, credit: 0 },
      { account: "1200", debit: 0, credit: 500, party: "SELLER-sel_1" },
    ]);

    const payable = adjustmentPosting({
      company: "BazarBee India",
      date: "2026-12-09",
      adjustmentId: "adj_2",
      sellerId: "sel_1",
      amountMinor: 500,
      ledger: "payable",
    });
    expect(payable.lines).toEqual([
      { account: "2100", debit: 500, credit: 0, party: "SELLER-sel_1" },
      { account: "4100", debit: 0, credit: 500 },
    ]);
  });
});
