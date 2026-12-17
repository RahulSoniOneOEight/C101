import { describe, expect, test } from "bun:test";
import {
  allocateLandedCost,
  batchExpiryStatus,
  buildCycleVariance,
  parseSkuBarcode,
  validateBatchInput,
  validateCycleCountInput,
  validateLandedCostInput,
} from "./inventory-depth.js";

describe("batch / expiry / serial validation", () => {
  test("validates batch and serial inputs", () => {
    const batch = validateBatchInput({
      sku: "EPCOS-2-5-MFD",
      batch_code: "LOT-2026-12",
      mfg_date: "2026-12-01",
      expiry_date: "2027-12-01",
      quantity: 7,
      supplier_code: "SUP-001",
      grn_number: "GRN-000005",
    });
    expect(batch).toEqual({
      ok: true,
      value: {
        sku: "EPCOS-2-5-MFD",
        batchCode: "LOT-2026-12",
        kind: "batch",
        mfgDate: "2026-12-01",
        expiryDate: "2027-12-01",
        quantity: 7,
        supplierCode: "SUP-001",
        grnNumber: "GRN-000005",
        notes: null,
      },
    });
    const serial = validateBatchInput({ sku: "EPCOS-2-5-MFD", kind: "serial", quantity: 1 });
    expect(serial.ok).toBe(true);
    if (serial.ok) expect(serial.value.batchCode).toBeNull();

    const badSerial = validateBatchInput({ sku: "EPCOS-2-5-MFD", kind: "serial", quantity: 2 });
    expect(badSerial.ok).toBe(false);
    if (!badSerial.ok) expect(badSerial.errors.join(" ")).toContain("serial-tracked items must have quantity 1");

    const bad = validateBatchInput({
      sku: "!",
      kind: "pallet",
      batch_code: "!",
      mfg_date: "2026-12-31",
      expiry_date: "2026-12-01",
      quantity: 0,
      supplier_code: "!",
      notes: "x".repeat(501),
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("sku is required");
      expect(text).toContain("kind must be batch or serial");
      expect(text).toContain("batch_code");
      expect(text).toContain("expiry_date cannot be before mfg_date");
      expect(text).toContain("quantity must be a positive number");
      expect(text).toContain("supplier_code");
      expect(text).toContain("notes");
    }
    expect(validateBatchInput("nope").ok).toBe(false);
  });

  test("computes expiry status", () => {
    expect(batchExpiryStatus("2026-12-01", "2026-12-18")).toEqual({ status: "expired", daysToExpiry: -17 });
    expect(batchExpiryStatus("2026-12-18", "2026-12-18")).toEqual({ status: "expiring_soon", daysToExpiry: 0 });
    expect(batchExpiryStatus("2027-01-15", "2026-12-18")).toEqual({ status: "expiring_soon", daysToExpiry: 28 });
    expect(batchExpiryStatus("2027-01-15", "2026-12-18", 7)).toEqual({ status: "ok", daysToExpiry: 28 });
    expect(batchExpiryStatus("2027-03-01", "2026-12-18")).toEqual({ status: "ok", daysToExpiry: 73 });
    expect(batchExpiryStatus(null, "2026-12-18")).toEqual({ status: "no_expiry", daysToExpiry: null });
  });
});

describe("landed cost allocation", () => {
  const lines = [
    { sku: "A", quantity: 2, baseUnitPriceMinor: 1000 },
    { sku: "B", quantity: 1, baseUnitPriceMinor: 2000 },
  ];

  test("allocates by value, quantity and weight with exact paise sums", () => {
    const input = validateLandedCostInput(
      {
        charges: [
          { name: "Freight", amount_minor: 1001, allocation: "value" },
          { name: "Insurance", amount_minor: 1001, allocation: "quantity" },
          { name: "Duty", amount_minor: 1000, allocation: "weight" },
        ],
        weights: { A: 2, B: 1 },
      },
      lines,
    );
    expect(input.ok).toBe(true);
    if (!input.ok) throw new Error(input.errors.join("; "));
    const result = allocateLandedCost(input.value);
    // Value bases: A 2000, B 2000 (equal) → 1001 split 501/500 (tie broken by line order).
    const freight = result.charges.find((c) => c.name === "Freight")!;
    expect(freight.allocations).toEqual([
      { sku: "A", amountMinor: 501 },
      { sku: "B", amountMinor: 500 },
    ]);
    // Quantity bases: A 2, B 1 → 1001: floors 667 + 333 = 1000, remainder to B → 667/334.
    const insurance = result.charges.find((c) => c.name === "Insurance")!;
    expect(insurance.allocations).toEqual([
      { sku: "A", amountMinor: 667 },
      { sku: "B", amountMinor: 334 },
    ]);
    // Weight bases: A 2*2=4, B 1*1=1 → 1000 split 800/200.
    const duty = result.charges.find((c) => c.name === "Duty")!;
    expect(duty.allocations).toEqual([
      { sku: "A", amountMinor: 800 },
      { sku: "B", amountMinor: 200 },
    ]);
    expect(result.lines[0]).toMatchObject({
      sku: "A",
      baseValueMinor: 2000,
      allocatedMinor: 501 + 667 + 800,
      landedValueMinor: 2000 + 1968,
      landedUnitCostMinor: Math.round((2000 + 1968) / 2),
    });
    expect(result.lines[1]).toMatchObject({
      sku: "B",
      baseValueMinor: 2000,
      allocatedMinor: 500 + 334 + 200,
      landedValueMinor: 2000 + 1034,
      landedUnitCostMinor: 3034,
    });
    expect(result.totals).toEqual({
      baseValueMinor: 4000,
      chargesTotalMinor: 3002,
      allocatedMinor: 3002,
      landedValueMinor: 7002,
      lineCount: 2,
    });
    for (const charge of result.charges) {
      expect(charge.allocations.reduce((sum, a) => sum + a.amountMinor, 0)).toBe(charge.amountMinor);
    }
  });

  test("rejects invalid charges and weights", () => {
    const bad = validateLandedCostInput(
      {
        charges: [
          { name: "", amount_minor: 0, allocation: "magic" },
          { name: "Freight", amount_minor: 10.5, allocation: "value" },
        ],
        weights: { A: 0, B: -1 },
      },
      lines,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("Charge 1: name is required");
      expect(text).toContain("amount_minor");
      expect(text).toContain("allocation must be");
      expect(text).toContain("weights.A");
      expect(text).toContain("weights.B");
    }
    const noCharges = validateLandedCostInput({ charges: [] }, lines);
    expect(noCharges.ok).toBe(false);
    const noLines = validateLandedCostInput({ charges: [{ name: "F", amount_minor: 100, allocation: "value" }] }, []);
    expect(noLines.ok).toBe(false);
  });
});

describe("stock count cycle variance", () => {
  test("validates count input", () => {
    const ok = validateCycleCountInput({
      lines: [
        { sku: "EPCOS-2-5-MFD", counted_qty: 5 },
        { sku: "6LV4M-PM", counted_qty: 0 },
      ],
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        lines: [
          { sku: "EPCOS-2-5-MFD", countedQty: 5 },
          { sku: "6LV4M-PM", countedQty: 0 },
        ],
      },
    });
    const bad = validateCycleCountInput({
      lines: [
        { sku: "!", counted_qty: 1 },
        { sku: "EPCOS-2-5-MFD", counted_qty: -1 },
        { sku: "epcos-2-5-mfd", counted_qty: 1 },
        { sku: "6LV4M-PM", counted_qty: 1.23456 },
      ],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("Line 1: sku is required");
      expect(text).toContain("counted_qty must be a non-negative number");
      expect(text).toContain("duplicate SKU");
    }
    expect(validateCycleCountInput({ lines: [] }).ok).toBe(false);
  });

  test("computes variance quantities, valuation impact and totals", () => {
    const report = buildCycleVariance([
      { sku: "A", systemQty: 6, countedQty: 5, unitCostMinor: 10000 }, // -1 → -10000
      { sku: "B", systemQty: 2, countedQty: 4, unitCostMinor: 5000 }, // +2 → +10000
      { sku: "C", systemQty: 3, countedQty: null, unitCostMinor: 2000 }, // uncounted
      { sku: "D", systemQty: 1.5, countedQty: 0.5, unitCostMinor: 4000 }, // -1 → -4000
    ]);
    expect(report.lines).toEqual([
      { sku: "A", systemQty: 6, countedQty: 5, varianceQty: -1, unitCostMinor: 10000, varianceValueMinor: -10000 },
      { sku: "B", systemQty: 2, countedQty: 4, varianceQty: 2, unitCostMinor: 5000, varianceValueMinor: 10000 },
      { sku: "C", systemQty: 3, countedQty: null, varianceQty: null, unitCostMinor: 2000, varianceValueMinor: null },
      { sku: "D", systemQty: 1.5, countedQty: 0.5, varianceQty: -1, unitCostMinor: 4000, varianceValueMinor: -4000 },
    ]);
    expect(report.totals).toEqual({
      lineCount: 4,
      countedCount: 3,
      uncountedCount: 1,
      systemQty: 12.5,
      countedQty: 9.5,
      varianceQty: 0,
      increases: 1,
      decreases: 2,
      varianceValueMinor: -4000,
      absoluteVarianceValueMinor: 24000,
    });
  });
});

describe("barcode scan parsing", () => {
  test("parses SKU and SKU|quantity payloads", () => {
    expect(parseSkuBarcode("EPCOS-2-5-MFD")).toEqual({
      ok: true,
      value: { raw: "EPCOS-2-5-MFD", sku: "EPCOS-2-5-MFD", quantity: 1, format: "sku" },
    });
    expect(parseSkuBarcode("EPCOS-2-5-MFD|2")).toEqual({
      ok: true,
      value: { raw: "EPCOS-2-5-MFD|2", sku: "EPCOS-2-5-MFD", quantity: 2, format: "sku_qty" },
    });
    expect(parseSkuBarcode("EPCOS-2-5-MFD*1.5")).toEqual({
      ok: true,
      value: { raw: "EPCOS-2-5-MFD*1.5", sku: "EPCOS-2-5-MFD", quantity: 1.5, format: "sku_qty" },
    });
    for (const bad of ["", "   ", "EPCOS-2-5-MFD|0", "EPCOS-2-5-MFD|-1", "EPCOS-2-5-MFD|1.23456", "!|1", "two words"]) {
      expect(parseSkuBarcode(bad).ok).toBe(false);
    }
  });
});
