import { describe, expect, test } from "bun:test";
import {
  buildGrnPlan,
  buildThreeWayMatch,
  roundQty,
  type PoLineContext,
  type ThreeWayMatchInput,
  type ThreeWayPoLine,
} from "./grn.js";

const PO_LINES: PoLineContext[] = [
  {
    lineId: 1,
    sku: "EPCOS-2-5-MFD",
    productName: "Motor Run Capacitor",
    orderedQty: 10,
    unit: "Unit",
    unitPrice: "100.00",
    unitPriceMinor: 10000,
    previouslyAcceptedQty: 0,
  },
  {
    lineId: 2,
    sku: "WIRE-1",
    productName: "Wire Bundle",
    orderedQty: 5,
    unit: "Unit",
    unitPrice: "250.50",
    unitPriceMinor: 25050,
    previouslyAcceptedQty: 0,
  },
];

describe("GRN planner (Phase 3.2)", () => {
  test("plans a partial receipt with QC rejection and replacement due", () => {
    const result = buildGrnPlan(
      {
        date: "2026-12-18",
        notes: "Truck 1",
        lines: [
          {
            purchase_line_id: 1,
            received_qty: 6,
            rejected_qty: 1,
            rejection_reason: "Capacitor dented",
          },
          { sku: "WIRE-1", received_qty: 5 },
        ],
      },
      PO_LINES,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    const [first, second] = result.plan.lines;
    expect(first).toMatchObject({
      purchaseLineId: 1,
      sku: "EPCOS-2-5-MFD",
      orderedQty: 10,
      receivedQty: 6,
      acceptedQty: 5,
      rejectedQty: 1,
      rejectionReason: "Capacitor dented",
      cumulativeAcceptedQty: 5,
      remainingAfterQty: 5,
      acceptedValueMinor: 50000,
      rejectedValueMinor: 10000,
      replacementDueQty: 1,
      overReceived: false,
    });
    expect(second).toMatchObject({
      purchaseLineId: 2,
      receivedQty: 5,
      acceptedQty: 5,
      rejectedQty: 0,
      cumulativeAcceptedQty: 5,
      remainingAfterQty: 0,
    });
    expect(result.plan.totals).toEqual({
      receivedQty: 11,
      acceptedQty: 10,
      rejectedQty: 1,
      acceptedValueMinor: 50000 + 125250,
      rejectedValueMinor: 10000,
    });
    expect(result.plan.fullyReceived).toBe(false);
    expect(result.plan.partial).toBe(true);
    expect(result.plan.overReceipt).toBe(false);
    expect(result.plan.notes).toBe("Truck 1");
  });

  test("blocks over-receipt beyond tolerance and supports tolerance over-receipt", () => {
    const blocked = buildGrnPlan(
      { lines: [{ purchase_line_id: 1, received_qty: 11 }] },
      [{ ...PO_LINES[0] }],
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors.join(" ")).toContain("exceeds ordered 10 + 0% tolerance");

    const allowed = buildGrnPlan(
      { tolerance_percent: 10, lines: [{ purchase_line_id: 1, received_qty: 11 }] },
      [{ ...PO_LINES[0] }],
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.plan.overReceipt).toBe(true);
      expect(allowed.plan.fullyReceived).toBe(true);
      expect(allowed.plan.lines[0].remainingAfterQty).toBe(0);
      expect(allowed.plan.lines[0].overReceived).toBe(true);
    }
  });

  test("uses previously accepted quantities for cumulative checks", () => {
    const po: PoLineContext[] = [{ ...PO_LINES[0], previouslyAcceptedQty: 4 }];
    const ok = buildGrnPlan(
      { tolerance_percent: 5, lines: [{ purchase_line_id: 1, received_qty: 5 }] },
      po,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.plan.lines[0].cumulativeAcceptedQty).toBe(9);
      expect(ok.plan.lines[0].remainingAfterQty).toBe(1);
    }
    const over = buildGrnPlan(
      { tolerance_percent: 5, lines: [{ purchase_line_id: 1, received_qty: 7 }] },
      po,
    );
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.errors.join(" ")).toContain("previously accepted 4");
  });

  test("allows a fully rejected line without changing accepted stock", () => {
    const result = buildGrnPlan(
      {
        lines: [
          { purchase_line_id: 1, received_qty: 3, rejected_qty: 3, rejection_reason: "Wrong model" },
        ],
      },
      [{ ...PO_LINES[0] }],
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.lines[0]).toMatchObject({
        acceptedQty: 0,
        rejectedQty: 3,
        cumulativeAcceptedQty: 0,
        remainingAfterQty: 10,
        replacementDueQty: 3,
      });
      expect(result.plan.fullyReceived).toBe(false);
    }
  });

  test("rejects malformed input lines and quantities", () => {
    const result = buildGrnPlan(
      {
        date: "2026-02-31",
        tolerance_percent: 150,
        notes: "x".repeat(501),
        lines: [
          { purchase_line_id: 99, received_qty: 1 },
          { purchase_line_id: 1, received_qty: 0 },
          { purchase_line_id: 1, received_qty: 5, rejected_qty: 6, rejection_reason: "too many" },
          { purchase_line_id: 2, received_qty: 2, rejected_qty: 1 },
          { sku: "NOPE", received_qty: 1 },
        ],
      },
      PO_LINES,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const text = result.errors.join(" | ");
      expect(text).toContain("date");
      expect(text).toContain("tolerance_percent");
      expect(text).toContain("notes");
      expect(text).toContain("unknown purchase line 99");
      expect(text).toContain("received_qty must be a positive number");
      expect(text).toContain("rejection_reason is required");
      expect(text).toContain("unknown SKU NOPE");
      expect(text).toContain("duplicate line");
    }
    const rejectedTooHigh = buildGrnPlan(
      { lines: [{ purchase_line_id: 1, received_qty: 5, rejected_qty: 6, rejection_reason: "x" }] },
      PO_LINES,
    );
    expect(rejectedTooHigh.ok).toBe(false);
    if (!rejectedTooHigh.ok) expect(rejectedTooHigh.errors.join(" ")).toContain("cannot exceed received_qty");
    expect(buildGrnPlan({ lines: [] }, PO_LINES).ok).toBe(false);
    expect(buildGrnPlan({ tolerance_percent: 0, lines: [{ purchase_line_id: 1, received_qty: 1.23456 }] }, PO_LINES).ok).toBe(false);
    expect(buildGrnPlan("nope", PO_LINES).ok).toBe(false);
  });

  test("rounds quantities to three decimals", () => {
    expect(roundQty(1.23456)).toBe(1.235);
    expect(roundQty(2)).toBe(2);
  });
});

const PO: ThreeWayPoLine[] = [
  {
    lineId: 1,
    sku: "EPCOS-2-5-MFD",
    productName: "Motor Run Capacitor",
    orderedQty: 10,
    acceptedQty: 6,
    unitPriceMinor: 10000,
    unit: "Unit",
  },
  {
    lineId: 2,
    sku: "WIRE-1",
    productName: "Wire Bundle",
    orderedQty: 5,
    acceptedQty: 5,
    unitPriceMinor: 25050,
    unit: "Unit",
  },
];

function baseInput(overrides: Partial<ThreeWayMatchInput> = {}): ThreeWayMatchInput {
  return {
    purchaseId: 1,
    purchaseNumber: "1",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    poState: "processing",
    shipmentState: "partially shipped",
    invoiceState: "pending",
    poLines: PO,
    bill: {
      invoiceId: 1,
      number: null,
      state: "draft",
      totalMinor: 125250 + 60000,
      untaxedMinor: 125250 + 60000,
      lines: [
        { invoiceLineId: 1, purchaseLineId: 1, sku: "EPCOS-2-5-MFD", quantity: 6, unitPriceMinor: 10000, amountMinor: 60000 },
        { invoiceLineId: 2, purchaseLineId: 2, sku: "WIRE-1", quantity: 5, unitPriceMinor: 25050, amountMinor: 125250 },
      ],
    },
    ...overrides,
  };
}

describe("3-way match (Phase 3.3)", () => {
  test("matches when bill lines equal GRN accepted quantities at PO prices", () => {
    const result = buildThreeWayMatch(baseInput());
    expect(result.status).toBe("matched");
    expect(result.blocking).toBe(false);
    expect(result.mismatches).toEqual([]);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({
      purchaseLineId: 1,
      orderedQty: 10,
      acceptedQty: 6,
      billedQty: 6,
      pendingToReceiveQty: 4,
      unbilledAcceptedQty: 0,
      overBilledQty: 0,
      flags: ["partial_receipt"],
    });
    expect(result.lines[1]).toMatchObject({
      purchaseLineId: 2,
      orderedQty: 5,
      acceptedQty: 5,
      billedQty: 5,
      pendingToReceiveQty: 0,
      flags: ["matched"],
    });
    expect(result.totals).toEqual({
      orderedQty: 15,
      acceptedQty: 11,
      billedQty: 11,
      acceptedValueMinor: 60000 + 125250,
      billedValueMinor: 60000 + 125250,
    });
  });

  test("blocks over-billing beyond GRN accepted quantity", () => {
    const input = baseInput();
    input.bill!.lines[0].quantity = 7;
    input.bill!.lines[0].amountMinor = 70000;
    const result = buildThreeWayMatch(input);
    expect(result.status).toBe("mismatch");
    expect(result.blocking).toBe(true);
    expect(result.lines[0].flags).toContain("over_billed");
    expect(result.lines[0].overBilledQty).toBe(1);
    expect(result.mismatches[0]).toMatchObject({ code: "over_billed", purchaseLineId: 1, sku: "EPCOS-2-5-MFD" });
    expect(result.mismatches[0].message).toContain("billed quantity 7 exceeds GRN accepted quantity 6");
  });

  test("blocks billing lines with no GRN and billing beyond ordered quantity", () => {
    const noGrn = buildThreeWayMatch(
      baseInput({
        poLines: [{ ...PO[0], acceptedQty: 0 }, PO[1]],
        bill: {
          invoiceId: 1,
          number: null,
          state: "draft",
          totalMinor: 50000,
          untaxedMinor: 50000,
          lines: [
            { invoiceLineId: 1, purchaseLineId: 1, sku: "EPCOS-2-5-MFD", quantity: 5, unitPriceMinor: 10000, amountMinor: 50000 },
          ],
        },
      }),
    );
    expect(noGrn.blocking).toBe(true);
    expect(noGrn.lines[0].flags).toEqual(expect.arrayContaining(["missing_grn", "over_billed", "partial_receipt"]));
    expect(noGrn.mismatches.map((m) => m.code)).toEqual(expect.arrayContaining(["missing_grn", "over_billed"]));

    const overOrdered = buildThreeWayMatch(
      baseInput({
        poLines: [{ ...PO[0], acceptedQty: 11 }, PO[1]],
        bill: {
          invoiceId: 1,
          number: null,
          state: "draft",
          totalMinor: 110000 + 125250,
          untaxedMinor: 110000 + 125250,
          lines: [
            { invoiceLineId: 1, purchaseLineId: 1, sku: "EPCOS-2-5-MFD", quantity: 11, unitPriceMinor: 10000, amountMinor: 110000 },
            { invoiceLineId: 2, purchaseLineId: 2, sku: "WIRE-1", quantity: 5, unitPriceMinor: 25050, amountMinor: 125250 },
          ],
        },
      }),
    );
    expect(overOrdered.blocking).toBe(true);
    expect(overOrdered.lines[0].flags).toEqual(expect.arrayContaining(["exceeds_ordered", "over_received"]));
    expect(overOrdered.mismatches.map((m) => m.code)).toContain("exceeds_ordered");
  });

  test("applies quantity tolerance to over-billing and ordered checks", () => {
    const input = baseInput({ qtyTolerancePercent: 10 });
    input.bill!.lines[0].quantity = 6.5;
    input.bill!.lines[0].amountMinor = 65000;
    const result = buildThreeWayMatch(input);
    // 6.5 <= 6 * 1.10 (6.6) and <= 10 * 1.10 (11) → no blocking mismatch.
    expect(result.blocking).toBe(false);
    expect(result.status).toBe("matched");
    expect(result.lines[0].flags).not.toContain("over_billed");
  });

  test("flags price mismatches and honours price tolerance", () => {
    const input = baseInput();
    input.bill!.lines[0].unitPriceMinor = 10500;
    input.bill!.lines[0].amountMinor = 63000;
    const mismatch = buildThreeWayMatch(input);
    expect(mismatch.blocking).toBe(true);
    expect(mismatch.lines[0].flags).toContain("price_mismatch");
    expect(mismatch.mismatches.some((m) => m.code === "price_mismatch" && m.purchaseLineId === 1)).toBe(true);

    const tolerated = buildThreeWayMatch({ ...baseInput({ priceTolerancePercent: 5 }), bill: input.bill });
    expect(tolerated.blocking).toBe(false);
    expect(tolerated.status).toBe("matched");
  });

  test("maps bill lines by SKU, aggregates splits and flags unmatched bill lines", () => {
    const input = baseInput();
    input.bill = {
      invoiceId: 2,
      number: "BILL-2",
      state: "draft",
      totalMinor: 60000 + 125250 + 999,
      untaxedMinor: 60000 + 125250 + 999,
      lines: [
        { invoiceLineId: 10, sku: "EPCOS-2-5-MFD", quantity: 2, unitPriceMinor: 10000, amountMinor: 20000 },
        { invoiceLineId: 11, sku: "EPCOS-2-5-MFD", quantity: 4, unitPriceMinor: 10000, amountMinor: 40000 },
        { invoiceLineId: 12, sku: "WIRE-1", quantity: 5, unitPriceMinor: 25050, amountMinor: 125250 },
        { invoiceLineId: 13, sku: "UNKNOWN-SKU", productName: "Mystery", quantity: 1, unitPriceMinor: 999, amountMinor: 999 },
      ],
    };
    const result = buildThreeWayMatch(input);
    expect(result.blocking).toBe(true);
    expect(result.lines[0].billedQty).toBe(6);
    expect(result.lines[0].flags).toEqual(["partial_receipt"]);
    const unmatchedLine = result.lines.find((line) => line.purchaseLineId === null);
    expect(unmatchedLine).toMatchObject({
      sku: "UNKNOWN-SKU",
      billedQty: 1,
      flags: ["unmatched_bill_line"],
    });
    expect(result.mismatches).toEqual([
      expect.objectContaining({ code: "unmatched_bill_line", sku: "UNKNOWN-SKU" }),
    ]);
  });

  test("reports not_billed when there is no draft bill yet", () => {
    const result = buildThreeWayMatch(baseInput({ bill: null }));
    expect(result.status).toBe("not_billed");
    expect(result.blocking).toBe(true);
    expect(result.bill).toBeNull();
    expect(result.mismatches[0].code).toBe("pending_bill");
    expect(result.lines.every((line) => line.billedQty === 0)).toBe(true);
  });
});
