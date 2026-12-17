import { describe, expect, test } from "bun:test";
import {
  buildLowStockReport,
  canCancelTransfer,
  canDispatchTransfer,
  canReceiveTransfer,
  validateReorderLevelInput,
  validateStockTransferInput,
  validateTransferDispatch,
  validateTransferReceive,
  type ReorderPolicyRow,
} from "./inventory.js";

describe("stock transfer validation", () => {
  test("validates transfer input", () => {
    const ok = validateStockTransferInput({
      sku: "EPCOS-2-5-MFD",
      quantity: 2.5,
      from_location_id: 1,
      to_location_id: 3,
      notes: "Move to storage zone",
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        sku: "EPCOS-2-5-MFD",
        quantity: 2.5,
        fromLocationId: 1,
        toLocationId: 3,
        notes: "Move to storage zone",
      },
    });
    const bad = validateStockTransferInput({
      sku: "!",
      quantity: 0,
      from_location_id: 1,
      to_location_id: 1,
      notes: "x".repeat(501),
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("sku is required");
      expect(text).toContain("quantity must be a positive number");
      expect(text).toContain("must be different");
      expect(text).toContain("notes");
    }
    expect(validateStockTransferInput({ sku: "A1", quantity: 1.23456, from_location_id: 1, to_location_id: 2 }).ok).toBe(false);
    expect(validateStockTransferInput("nope").ok).toBe(false);
  });

  test("state machine and dispatch availability guard", () => {
    expect(canDispatchTransfer("pending")).toBe(true);
    expect(canDispatchTransfer("in_transit")).toBe(false);
    expect(canReceiveTransfer("in_transit")).toBe(true);
    expect(canReceiveTransfer("pending")).toBe(false);
    expect(canCancelTransfer("pending")).toBe(true);
    expect(canCancelTransfer("in_transit")).toBe(false);

    const dispatchOk = validateTransferDispatch({
      status: "pending",
      sku: "EPCOS-2-5-MFD",
      quantity: 2,
      availableAtFrom: 7,
      fromLocationName: "Input Zone",
    });
    expect(dispatchOk).toEqual({ ok: true, value: { quantity: 2 } });

    const insufficient = validateTransferDispatch({
      status: "pending",
      sku: "EPCOS-2-5-MFD",
      quantity: 8,
      availableAtFrom: 7,
      fromLocationName: "Input Zone",
    });
    expect(insufficient.ok).toBe(false);
    if (!insufficient.ok) {
      expect(insufficient.errors.join(" ")).toContain(
        "Insufficient stock for EPCOS-2-5-MFD at Input Zone: available 7, requested 8",
      );
    }
    const wrongStatus = validateTransferDispatch({
      status: "in_transit",
      sku: "X",
      quantity: 1,
      availableAtFrom: 5,
      fromLocationName: "Input Zone",
    });
    expect(wrongStatus.ok).toBe(false);
    if (!wrongStatus.ok) expect(wrongStatus.errors.join(" ")).toContain("only pending transfers can be dispatched");

    expect(validateTransferReceive({ status: "in_transit" }).ok).toBe(true);
    const receiveBad = validateTransferReceive({ status: "pending" });
    expect(receiveBad.ok).toBe(false);
    if (!receiveBad.ok) expect(receiveBad.errors.join(" ")).toContain("only in-transit transfers can be received");
  });
});

describe("reorder level validation", () => {
  test("validates reorder levels and defaults", () => {
    const ok = validateReorderLevelInput(
      {
        reorder_point: 20,
        reorder_qty: 10,
        supplier_code: "SUP-001",
        lead_time_days: 3,
      },
      "EPCOS-2-5-MFD",
    );
    expect(ok).toEqual({
      ok: true,
      value: {
        sku: "EPCOS-2-5-MFD",
        reorderPoint: 20,
        reorderQty: 10,
        supplierCode: "SUP-001",
        leadTimeDays: 3,
        active: true,
      },
    });
    const minimal = validateReorderLevelInput(
      { sku: "SKU-1", reorder_point: 5.5, reorder_qty: 2.25, active: false },
    );
    expect(minimal.ok).toBe(true);
    if (minimal.ok) {
      expect(minimal.value).toMatchObject({
        supplierCode: null,
        leadTimeDays: null,
        active: false,
      });
    }
    const bad = validateReorderLevelInput({
      reorder_point: 0,
      reorder_qty: -1,
      supplier_code: "!",
      lead_time_days: 999,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("sku is required");
      expect(text).toContain("reorder_point");
      expect(text).toContain("reorder_qty");
      expect(text).toContain("supplier_code");
      expect(text).toContain("lead_time_days");
    }
  });
});

describe("low-stock report and draft PO suggestions", () => {
  const policies: ReorderPolicyRow[] = [
    { sku: "EPCOS-2-5-MFD", reorderPoint: 20, reorderQty: 10, supplierCode: "SUP-001", leadTimeDays: 3, active: true },
    { sku: "ANKUR-GC-SHEET-10FT-0-40MM", reorderPoint: 5, reorderQty: 4, supplierCode: "SUP-001", leadTimeDays: 2, active: true },
    { sku: "OUT-OF-STOCK", reorderPoint: 8, reorderQty: 5, supplierCode: "SUP-002", leadTimeDays: 1, active: true },
    { sku: "PLENTY", reorderPoint: 2, reorderQty: 2, supplierCode: null, leadTimeDays: null, active: true },
    { sku: "INACTIVE", reorderPoint: 100, reorderQty: 10, supplierCode: "SUP-001", leadTimeDays: 1, active: false },
  ];
  const report = buildLowStockReport({
    policies,
    onHandBySku: new Map([["EPCOS-2-5-MFD", 7], ["ANKUR-GC-SHEET-10FT-0-40MM", 1], ["OUT-OF-STOCK", 0], ["PLENTY", 10], ["INACTIVE", 0]]),
    inTransitBySku: { "EPCOS-2-5-MFD": 1 },
    onOrderBySku: { "EPCOS-2-5-MFD": 10, "ANKUR-GC-SHEET-10FT-0-40MM": 3 },
    productNames: { "EPCOS-2-5-MFD": "Motor Run Capacitor" },
    lastPrices: {
      "EPCOS-2-5-MFD": { unitPrice: "100.00", unitPriceMinor: 10000 },
      "ANKUR-GC-SHEET-10FT-0-40MM": { unitPrice: "50.00", unitPriceMinor: 5000 },
    },
    asOf: "2026-12-18",
  });

  test("filters active policies at/below reorder point with projected stock and severity", () => {
    expect(report.policiesCount).toBe(4);
    expect(report.lowStockCount).toBe(3);
    expect(report.rows.map((row) => row.sku)).toEqual([
      "OUT-OF-STOCK",
      "ANKUR-GC-SHEET-10FT-0-40MM",
      "EPCOS-2-5-MFD",
    ]);
    const epcos = report.rows.find((row) => row.sku === "EPCOS-2-5-MFD")!;
    // projected = 7 on hand + 1 in transit + 10 on order = 18 <= 20 → low; shortfall 2, reorder_qty 10 → suggest 10.
    expect(epcos).toMatchObject({
      productName: "Motor Run Capacitor",
      onHandQty: 7,
      inTransitQty: 1,
      onOrderQty: 10,
      projectedQty: 18,
      reorderPoint: 20,
      shortfallQty: 2,
      suggestedOrderQty: 10,
      severity: "low",
      lastPurchaseUnitPrice: "100.00",
      lastPurchaseUnitPriceMinor: 10000,
    });
    const sheet = report.rows.find((row) => row.sku === "ANKUR-GC-SHEET-10FT-0-40MM")!;
    // projected = 1 + 0 + 3 = 4 <= 5 → low; shortfall 1, reorder_qty 4 → suggest 4.
    expect(sheet).toMatchObject({ projectedQty: 4, suggestedOrderQty: 4, severity: "low" });
    const out = report.rows.find((row) => row.sku === "OUT-OF-STOCK")!;
    // projected 0 → out; shortfall 8 > reorder_qty 5 → suggest 8.
    expect(out).toMatchObject({ projectedQty: 0, shortfallQty: 8, suggestedOrderQty: 8, severity: "out" });
    expect(report.rows.some((row) => row.sku === "PLENTY")).toBe(false);
    expect(report.rows.some((row) => row.sku === "INACTIVE")).toBe(false);
  });

  test("groups draft PO suggestions by preferred supplier with estimated values", () => {
    expect(report.draftPoSuggestions).toEqual([
      {
        supplierCode: "SUP-001",
        skuCount: 2,
        lines: [
          { sku: "ANKUR-GC-SHEET-10FT-0-40MM", quantity: 4, estimatedUnitPrice: "50.00", estimatedUnitPriceMinor: 5000, estimatedValueMinor: 20000 },
          { sku: "EPCOS-2-5-MFD", quantity: 10, estimatedUnitPrice: "100.00", estimatedUnitPriceMinor: 10000, estimatedValueMinor: 100000 },
        ],
        estimatedTotalMinor: 120000,
      },
      {
        supplierCode: "SUP-002",
        skuCount: 1,
        lines: [
          { sku: "OUT-OF-STOCK", quantity: 8, estimatedUnitPrice: null, estimatedUnitPriceMinor: null, estimatedValueMinor: null },
        ],
        estimatedTotalMinor: 0,
      },
    ]);
    expect(report.totals).toEqual({
      onHandQty: 8,
      inTransitQty: 1,
      onOrderQty: 13,
      suggestedOrderQty: 22,
      estimatedValueMinor: 120000,
    });
  });

  test("handles critical severity and empty policies", () => {
    const critical = buildLowStockReport({
      policies: [{ sku: "A", reorderPoint: 10, reorderQty: 5, supplierCode: null, leadTimeDays: null, active: true }],
      onHandBySku: { A: 4 },
      asOf: "2026-12-18",
    });
    expect(critical.rows[0]).toMatchObject({ projectedQty: 4, shortfallQty: 6, suggestedOrderQty: 6, severity: "critical" });
    const empty = buildLowStockReport({ policies: [], onHandBySku: {}, asOf: "2026-12-18" });
    expect(empty.lowStockCount).toBe(0);
    expect(empty.draftPoSuggestions).toEqual([]);
    expect(empty.totals).toEqual({ onHandQty: 0, inTransitQty: 0, onOrderQty: 0, suggestedOrderQty: 0, estimatedValueMinor: 0 });
  });
});
