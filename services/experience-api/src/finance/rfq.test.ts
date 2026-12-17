import { describe, expect, test } from "bun:test";
import {
  awardQuote,
  compareQuotes,
  isQuoteExpired,
  priceToMinor,
  validateQuoteInput,
  validateRfqInput,
  type RfqDraft,
  type RfqQuoteView,
} from "./rfq.js";

const RFQ_INPUT = {
  title: "December capacitors restock",
  notes: "Deliver to Banswara warehouse",
  required_by: "2026-12-31",
  lines: [
    { sku: "EPCOS-2-5-MFD", quantity: 5, target_unit_price: "110.00" },
    { sku: "6LV4M-PM", quantity: 2, target_unit_price: "60.00" },
  ],
};

function rfqDraft(): RfqDraft {
  const result = validateRfqInput(RFQ_INPUT);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value;
}

function quote(id: string, supplier: string, prices: [string, string], extra: Partial<RfqQuoteView> = {}): RfqQuoteView {
  const rfq = rfqDraft();
  const built = validateQuoteInput(
    {
      supplier_code: supplier,
      supplier_name: `Supplier ${supplier}`,
      lead_time_days: 5,
      lines: [
        { sku: "EPCOS-2-5-MFD", unit_price: prices[0] },
        { sku: "6LV4M-PM", unit_price: prices[1] },
      ],
    },
    rfq.lines,
  );
  if (!built.ok) throw new Error(built.errors.join("; "));
  return { id, rfqId: "rfq_1", ...built.value, ...extra };
}

describe("RFQ validation", () => {
  test("parses prices to paise and rejects malformed amounts", () => {
    expect(priceToMinor("105.50")).toBe(10550);
    expect(priceToMinor("100")).toBe(10000);
    expect(priceToMinor("0.01")).toBe(1);
    expect(priceToMinor("0")).toBeNull();
    expect(priceToMinor("10.555")).toBeNull();
    expect(priceToMinor("-5")).toBeNull();
    expect(priceToMinor("abc")).toBeNull();
  });

  test("validates RFQ lines, duplicates, quantities and dates", () => {
    const valid = validateRfqInput(RFQ_INPUT);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value.title).toBe("December capacitors restock");
      expect(valid.value.requiredBy).toBe("2026-12-31");
      expect(valid.value.lines).toEqual([
        { lineNo: 1, sku: "EPCOS-2-5-MFD", quantity: 5, targetUnitPrice: "110.00", targetUnitPriceMinor: 11000 },
        { lineNo: 2, sku: "6LV4M-PM", quantity: 2, targetUnitPrice: "60.00", targetUnitPriceMinor: 6000 },
      ]);
    }
    const bad = validateRfqInput({
      required_by: "2026-02-31",
      lines: [
        { sku: "EPCOS-2-5-MFD", quantity: 1 },
        { sku: "epcos-2-5-mfd", quantity: 2 },
        { sku: "BAD SKU!", quantity: 1 },
        { sku: "6LV4M-PM", quantity: 0 },
        { sku: "2SPMZ-PM", quantity: 1, target_unit_price: "12.345" },
      ],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("required_by");
      expect(text).toContain("duplicate SKU");
      expect(text).toContain("sku is required");
      expect(text).toContain("quantity must be a positive integer");
      expect(text).toContain("target_unit_price");
    }
    expect(validateRfqInput({ lines: [] }).ok).toBe(false);
    expect(validateRfqInput(null).ok).toBe(false);
  });

  test("validates quotes cover every RFQ line exactly once and computes totals", () => {
    const rfq = rfqDraft();
    const ok = validateQuoteInput(
      {
        supplier_code: "SUP-001",
        supplier_name: "Default Supplier",
        lead_time_days: 3,
        valid_until: "2026-12-25",
        lines: [
          { sku: "6LV4M-PM", unit_price: "50.00" },
          { sku: "EPCOS-2-5-MFD", unit_price: "100.00" },
        ],
      },
      rfq.lines,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.totalMinor).toBe(5 * 10000 + 2 * 5000);
      expect(ok.value.lines.map((line) => line.sku)).toEqual(["EPCOS-2-5-MFD", "6LV4M-PM"]);
      expect(ok.value.lines[0]).toMatchObject({ quantity: 5, unitPrice: "100.00", unitPriceMinor: 10000, lineTotalMinor: 50000 });
    }
    const bad = validateQuoteInput(
      {
        supplier_code: "!",
        lead_time_days: 500,
        valid_until: "2026-13-01",
        lines: [
          { sku: "EPCOS-2-5-MFD", unit_price: "100.00" },
          { sku: "EPCOS-2-5-MFD", unit_price: "90.00" },
          { sku: "UNKNOWN", unit_price: "1.00" },
          { sku: "6LV4M-PM", unit_price: "50.555" },
        ],
      },
      rfq.lines,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("supplier_code");
      expect(text).toContain("lead_time_days");
      expect(text).toContain("valid_until");
      expect(text).toContain("duplicate quote line");
      expect(text).toContain("not part of this RFQ");
      expect(text).toContain("unit_price");
    }
    const missing = validateQuoteInput(
      {
        supplier_code: "SUP-001",
        lines: [{ sku: "EPCOS-2-5-MFD", unit_price: "100.00" }],
      },
      rfq.lines,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join(" | ")).toContain("Missing quote line for SKU 6LV4M-PM");
  });
});

describe("quotation comparison", () => {
  const rfq = rfqDraft();
  const quoteA = quote("q_a", "SUP-001", ["100.00", "50.00"], { leadTimeDays: 4 }); // 600.00
  const quoteB = quote("q_b", "SUP-002", ["95.00", "65.00"], { leadTimeDays: 2 }); // 605.00
  const quoteC = quote("q_c", "SUP-003", ["110.00", "60.00"], { leadTimeDays: 1 }); // 670.00
  const expiredCheap = quote("q_d", "SUP-004", ["90.00", "45.00"], {
    validUntil: "2026-12-01",
    leadTimeDays: 1,
  }); // 540.00 but expired

  test("ranks by total, computes line best and savings vs target", () => {
    const comparison = compareQuotes(rfq, [quoteA, quoteB, quoteC], { asOf: "2026-12-18" });
    expect(comparison.quoteCount).toBe(3);
    expect(comparison.validQuoteCount).toBe(3);
    expect(comparison.targetTotalMinor).toBe(5 * 11000 + 2 * 6000);
    expect(comparison.recommendedQuoteId).toBe("q_a");
    expect(comparison.recommendedSupplierCode).toBe("SUP-001");
    expect(comparison.recommendedTotalMinor).toBe(60000);
    expect(comparison.bestTotalQuoteId).toBe("q_a");
    expect(comparison.bestSavingsVsTargetMinor).toBe(67000 - 60000);
    expect(comparison.quotes.map((row) => [row.quoteId, row.rank, row.totalMinor])).toEqual([
      ["q_a", 1, 60000],
      ["q_b", 2, 60500],
      ["q_c", 3, 67000],
    ]);
    expect(comparison.quotes[0]).toMatchObject({
      isLowestTotal: true,
      isRecommended: true,
      varianceToBestMinor: 0,
      savingsVsTargetMinor: 7000,
    });
    expect(comparison.quotes[1]).toMatchObject({ varianceToBestMinor: 500, savingsVsTargetMinor: 6500 });
    expect(comparison.lineBest).toEqual([
      {
        sku: "EPCOS-2-5-MFD",
        quantity: 5,
        lowestUnitPrice: "95.00",
        lowestUnitPriceMinor: 9500,
        quoteIds: ["q_b"],
        supplierCodes: ["SUP-002"],
        targetUnitPriceMinor: 11000,
      },
      {
        sku: "6LV4M-PM",
        quantity: 2,
        lowestUnitPrice: "50.00",
        lowestUnitPriceMinor: 5000,
        quoteIds: ["q_a"],
        supplierCodes: ["SUP-001"],
        targetUnitPriceMinor: 6000,
      },
    ]);
    const rowA = comparison.quotes.find((row) => row.quoteId === "q_a")!;
    expect(rowA.linePrices.map((line) => line.lowestForLine)).toEqual([false, true]);
    const rowB = comparison.quotes.find((row) => row.quoteId === "q_b")!;
    expect(rowB.linePrices.map((line) => line.lowestForLine)).toEqual([true, false]);
  });

  test("marks expired quotes and recommends the cheapest valid quote", () => {
    const comparison = compareQuotes(rfq, [quoteA, expiredCheap, quoteB], { asOf: "2026-12-18" });
    expect(comparison.expiredQuoteIds).toEqual(["q_d"]);
    expect(comparison.validQuoteCount).toBe(2);
    expect(comparison.recommendedQuoteId).toBe("q_a");
    expect(comparison.recommendedTotalMinor).toBe(60000);
    expect(comparison.quotes.map((row) => row.quoteId)).toEqual(["q_d", "q_a", "q_b"]);
    const expiredRow = comparison.quotes[0];
    expect(expiredRow).toMatchObject({
      quoteId: "q_d",
      expired: true,
      rank: 1,
      isLowestTotal: true,
      isRecommended: false,
      varianceToBestMinor: 54000 - 60000,
    });
    // Line best ignores expired quotes.
    expect(comparison.lineBest[0].lowestUnitPriceMinor).toBe(9500);
    expect(comparison.lineBest[1].lowestUnitPriceMinor).toBe(5000);
  });

  test("ties break by lead time then supplier and fall back when all quotes expired", () => {
    const tied = quote("q_e", "SUP-009", ["100.00", "50.00"], { leadTimeDays: 3 });
    const tiedSlow = quote("q_f", "SUP-010", ["100.00", "50.00"], { leadTimeDays: 9 });
    const comparison = compareQuotes(rfq, [tiedSlow, tied], { asOf: "2026-12-18" });
    expect(comparison.quotes[0]).toMatchObject({ quoteId: "q_e", leadTimeDays: 3, rank: 1, isRecommended: true });
    expect(comparison.quotes[1]).toMatchObject({ quoteId: "q_f", rank: 2 });

    const onlyExpired = compareQuotes(rfq, [expiredCheap], { asOf: "2026-12-18" });
    expect(onlyExpired.recommendedQuoteId).toBe("q_d");
    expect(onlyExpired.validQuoteCount).toBe(0);
    expect(onlyExpired.expiredQuoteIds).toEqual(["q_d"]);
    expect(onlyExpired.recommendedTotalMinor).toBe(54000);
    expect(compareQuotes(rfq, [], { asOf: "2026-12-18" }).recommendedQuoteId).toBeNull();
  });

  test("target savings are null when an RFQ line has no target price", () => {
    const noTarget = validateRfqInput({ lines: [{ sku: "EPCOS-2-5-MFD", quantity: 5 }] });
    expect(noTarget.ok).toBe(true);
    if (!noTarget.ok) return;
    const q = quote("q_g", "SUP-001", ["100.00", "50.00"]);
    const comparison = compareQuotes(noTarget.value, [q], { asOf: "2026-12-18" });
    expect(comparison.targetTotalMinor).toBeNull();
    expect(comparison.bestSavingsVsTargetMinor).toBeNull();
    expect(comparison.quotes[0].savingsVsTargetMinor).toBeNull();
  });
});

describe("award selection", () => {
  const rfq = { id: "rfq_1", status: "quoted", lines: rfqDraft().lines };

  test("awards a complete valid quote with computed lines", () => {
    const quoteA = quote("q_a", "SUP-001", ["100.00", "50.00"]);
    const result = awardQuote(rfq, quoteA, { asOf: "2026-12-18" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.value).toMatchObject({
      quoteId: "q_a",
      supplierCode: "SUP-001",
      totalMinor: 60000,
      allowExpiredUsed: false,
      lines: [
        { sku: "EPCOS-2-5-MFD", quantity: 5, unitPrice: "100.00", unitPriceMinor: 10000, lineTotalMinor: 50000 },
        { sku: "6LV4M-PM", quantity: 2, unitPrice: "50.00", unitPriceMinor: 5000, lineTotalMinor: 10000 },
      ],
    });
  });

  test("blocks expired quotes unless allowed, and blocks awarded/cancelled/incomplete quotes", () => {
    const expired = quote("q_d", "SUP-004", ["90.00", "45.00"], { validUntil: "2026-12-01" });
    const blocked = awardQuote(rfq, expired, { asOf: "2026-12-18" });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors.join(" ")).toContain("expired on 2026-12-01");
    const allowed = awardQuote(rfq, expired, { asOf: "2026-12-18", allowExpired: true });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.value.allowExpiredUsed).toBe(true);
      expect(allowed.value.totalMinor).toBe(54000);
    }
    const awarded = awardQuote({ ...rfq, status: "awarded" }, expired, { allowExpired: true });
    expect(awarded.ok).toBe(false);
    if (!awarded.ok) expect(awarded.errors.join(" ")).toContain("already awarded");
    const cancelled = awardQuote({ ...rfq, status: "cancelled" }, expired, { allowExpired: true });
    expect(cancelled.ok).toBe(false);
    const incomplete = awardQuote(rfq, { ...expired, lines: expired.lines.slice(0, 1) }, { allowExpired: true });
    expect(incomplete.ok).toBe(false);
    if (!incomplete.ok) expect(incomplete.errors.join(" ")).toContain("missing SKU 6LV4M-PM");
    expect(isQuoteExpired("2026-12-01", "2026-12-18")).toBe(true);
    expect(isQuoteExpired("2026-12-18", "2026-12-18")).toBe(false);
    expect(isQuoteExpired(null, "2026-12-18")).toBe(false);
  });
});
