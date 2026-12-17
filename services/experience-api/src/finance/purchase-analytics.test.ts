import { describe, expect, test } from "bun:test";
import {
  addIsoDays,
  buildPurchaseRegister,
  buildVendorScorecard,
  buildVendorScorecards,
  dayDiff,
  type GrnAnalyticsInput,
  type PurchaseBillAnalytics,
  type PurchaseOrderAnalytics,
  type VendorPaymentAnalyticsInput,
} from "./purchase-analytics.js";

const ORDERS: PurchaseOrderAnalytics[] = [
  {
    orderId: 1,
    number: "1",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    purchaseDate: "2026-12-01",
    deliveryDate: null,
    state: "done",
    shipmentState: "received",
    invoiceState: "paid",
    totalMinor: 10000,
    lines: [
      { lineId: 1, sku: "EPCOS-2-5-MFD", productName: "Capacitor", quantity: 1, unit: "Unit", unitPrice: "100.00", unitPriceMinor: 10000 },
    ],
  },
  {
    orderId: 2,
    number: "2",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    purchaseDate: "2026-12-05",
    deliveryDate: "2026-12-10",
    state: "processing",
    shipmentState: "received",
    invoiceState: "pending",
    totalMinor: 50000,
    lines: [
      { lineId: 2, sku: "EPCOS-2-5-MFD", productName: "Capacitor", quantity: 5, unit: "Unit", unitPrice: "100.00", unitPriceMinor: 10000 },
    ],
  },
  {
    orderId: 3,
    number: "3",
    supplierCode: "SUP-002",
    supplierName: "Second Vendor",
    purchaseDate: "2026-12-06",
    deliveryDate: null,
    state: "processing",
    shipmentState: "waiting",
    invoiceState: "pending",
    totalMinor: 11000,
    lines: [
      { lineId: 3, sku: "EPCOS-2-5-MFD", productName: "Capacitor", quantity: 1, unit: "Unit", unitPrice: "110.00", unitPriceMinor: 11000 },
    ],
  },
];

const GRNS: GrnAnalyticsInput[] = [
  {
    number: "GRN-000001",
    purchaseId: 1,
    date: "2026-12-02",
    supplierCode: "SUP-001",
    lines: [{ sku: "EPCOS-2-5-MFD", receivedQty: 1, acceptedQty: 1, rejectedQty: 0 }],
  },
  {
    number: "GRN-000002",
    purchaseId: 2,
    date: "2026-12-10",
    supplierCode: "SUP-001",
    lines: [{ sku: "EPCOS-2-5-MFD", receivedQty: 5, acceptedQty: 4, rejectedQty: 1 }],
  },
];

const BILLS: PurchaseBillAnalytics[] = [
  {
    invoiceId: 1,
    number: "BILL-IN-0001",
    invoiceDate: "2026-12-02",
    state: "paid",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    untaxedMinor: 100000,
    taxMinor: 18000,
    totalMinor: 118000,
    amountToPayMinor: 0,
    paidMinor: 118000,
    purchaseIds: [1],
    dueDate: "2026-12-02",
  },
  {
    invoiceId: 2,
    number: "BILL-IN-0002",
    invoiceDate: "2026-12-11",
    state: "posted",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    untaxedMinor: 50000,
    taxMinor: 9000,
    totalMinor: 59000,
    amountToPayMinor: 20000,
    paidMinor: 39000,
    purchaseIds: [2],
    dueDate: "2026-12-15",
  },
  {
    invoiceId: 3,
    number: null,
    invoiceDate: "2026-12-12",
    state: "draft",
    supplierCode: "SUP-002",
    supplierName: "Second Vendor",
    untaxedMinor: 11000,
    taxMinor: 0,
    totalMinor: 11000,
    amountToPayMinor: 0,
    paidMinor: 0,
    purchaseIds: [3],
    dueDate: null,
  },
];

const PAYMENTS: VendorPaymentAnalyticsInput[] = [
  {
    reference: "VPAY-000001",
    kind: "invoice_payment",
    supplierCode: "SUP-001",
    invoiceId: 1,
    status: "paid",
    amountMinor: 118000,
    paymentDate: "2026-12-02",
    dueDate: "2026-12-02",
    appliedInvoiceId: null,
  },
  {
    reference: "VPAY-000002",
    kind: "invoice_payment",
    supplierCode: "SUP-001",
    invoiceId: 2,
    status: "paid",
    amountMinor: 39000,
    paymentDate: "2026-12-16",
    dueDate: "2026-12-15",
    appliedInvoiceId: null,
  },
  {
    reference: "VPAY-000003",
    kind: "advance",
    supplierCode: "SUP-001",
    invoiceId: null,
    status: "paid",
    amountMinor: 5000,
    paymentDate: "2026-12-13",
    dueDate: "2026-12-13",
    appliedInvoiceId: 2,
  },
  {
    reference: "VPAY-000004",
    kind: "invoice_payment",
    supplierCode: "SUP-001",
    invoiceId: 2,
    status: "scheduled",
    amountMinor: 20000,
    paymentDate: "2026-12-18",
    dueDate: "2026-12-15",
    appliedInvoiceId: null,
  },
  {
    reference: "VPAY-000005",
    kind: "advance",
    supplierCode: "SUP-002",
    invoiceId: null,
    status: "paid",
    amountMinor: 1000,
    paymentDate: "2026-12-12",
    dueDate: "2026-12-12",
    appliedInvoiceId: null,
  },
];

describe("purchase register", () => {
  test("lists posted/paid bills with PO/GRN references, totals and monthly summary", () => {
    const register = buildPurchaseRegister({
      bills: BILLS,
      orders: ORDERS,
      grns: GRNS,
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(register.rows.map((row) => row.invoiceId)).toEqual([2, 1]);
    expect(register.rows[0]).toMatchObject({
      invoiceNumber: "BILL-IN-0002",
      invoiceDate: "2026-12-11",
      supplierCode: "SUP-001",
      state: "posted",
      taxableMinor: 50000,
      taxMinor: 9000,
      totalMinor: 59000,
      paidMinor: 39000,
      outstandingMinor: 20000,
      purchaseOrderNumbers: ["2"],
      grnNumbers: ["GRN-000002"],
      receivedQty: 5,
      acceptedQty: 4,
      rejectedQty: 1,
      dueDate: "2026-12-15",
    });
    expect(register.rows[1]).toMatchObject({
      invoiceId: 1,
      paidMinor: 118000,
      outstandingMinor: 0,
      purchaseOrderNumbers: ["1"],
      grnNumbers: ["GRN-000001"],
    });
    expect(register.totals).toEqual({
      billCount: 2,
      taxableMinor: 150000,
      taxMinor: 27000,
      totalMinor: 177000,
      paidMinor: 157000,
      outstandingMinor: 20000,
    });
    expect(register.byMonth).toEqual([
      { month: "2026-12", billCount: 2, taxableMinor: 150000, taxMinor: 27000, totalMinor: 177000 },
    ]);
  });

  test("filters by date range and supplier and optionally includes drafts", () => {
    const dateFiltered = buildPurchaseRegister({
      bills: BILLS,
      orders: ORDERS,
      grns: GRNS,
      from: "2026-12-10",
      to: "2026-12-11",
    });
    expect(dateFiltered.rows.map((row) => row.invoiceId)).toEqual([2]);
    expect(dateFiltered.totals.billCount).toBe(1);

    const supplierFiltered = buildPurchaseRegister({
      bills: BILLS,
      orders: ORDERS,
      grns: GRNS,
      supplierCode: "sup-002",
      includeDraft: true,
    });
    expect(supplierFiltered.rows.map((row) => row.invoiceId)).toEqual([3]);
    expect(supplierFiltered.rows[0]).toMatchObject({ state: "draft", invoiceNumber: null });

    const draftsExcluded = buildPurchaseRegister({
      bills: BILLS,
      orders: ORDERS,
      grns: GRNS,
      supplierCode: "SUP-002",
    });
    expect(draftsExcluded.rows).toEqual([]);
    expect(draftsExcluded.totals.billCount).toBe(0);
  });
});

describe("vendor scorecard", () => {
  test("computes orders, receipts (rejection + on-time), bills, payments and price trend", () => {
    const scorecard = buildVendorScorecard({
      supplierCode: "SUP-001",
      supplierName: "Default Supplier",
      orders: ORDERS,
      grns: GRNS,
      bills: BILLS,
      payments: PAYMENTS,
      asOf: "2026-12-18",
      defaultLeadDays: 0,
    });
    expect(scorecard.orders).toEqual({
      total: 2,
      received: 2,
      open: 0,
      byState: { done: 1, processing: 1 },
      totalValueMinor: 60000,
    });
    // PO 1: purchased 12-01, expected 12-01 (+0 lead), GRN 12-02 -> late 1.
    // PO 2: deliveryDate 12-10, GRN 12-10 -> on-time.
    expect(scorecard.receipts).toEqual({
      grnCount: 2,
      receivedQty: 6,
      acceptedQty: 5,
      rejectedQty: 1,
      rejectionRateBps: 1667,
      onTimeCount: 1,
      lateCount: 1,
      onTimeRateBps: 5000,
      averageReceiptDelayDays: 0.5,
      averageLeadTimeDays: 3,
    });
    expect(scorecard.bills).toEqual({
      count: 2,
      totalMinor: 177000,
      paidMinor: 157000,
      outstandingMinor: 20000,
      openCount: 1,
    });
    expect(scorecard.payments).toEqual({
      paidCount: 2,
      paidTotalMinor: 157000,
      onTimeCount: 1,
      lateCount: 1,
      onTimeRateBps: 5000,
      averageDelayDays: 0.5,
      advanceCount: 1,
      advanceTotalMinor: 5000,
    });
    expect(scorecard.priceTrend).toEqual([
      {
        sku: "EPCOS-2-5-MFD",
        productName: "Capacitor",
        entries: [
          { orderId: 1, orderNumber: "1", date: "2026-12-01", quantity: 1, unitPrice: "100.00", unitPriceMinor: 10000 },
          { orderId: 2, orderNumber: "2", date: "2026-12-05", quantity: 5, unitPrice: "100.00", unitPriceMinor: 10000 },
        ],
        latestUnitPriceMinor: 10000,
        averageUnitPriceMinor: 10000,
        changeBps: 0,
        direction: "flat",
      },
    ]);
    expect(scorecard.flags).toEqual([
      "high_rejection_rate",
      "late_deliveries",
      "late_payments",
      "open_bills",
    ]);
  });

  test("uses default lead days for orders without a delivery date and detects price increases", () => {
    const orders: PurchaseOrderAnalytics[] = [
      {
        ...ORDERS[0],
        lines: [{ lineId: 1, sku: "SKU-A", productName: "Item A", quantity: 10, unit: "Unit", unitPrice: "100.00", unitPriceMinor: 10000 }],
      },
      {
        ...ORDERS[1],
        orderId: 4,
        number: "4",
        purchaseDate: "2026-12-08",
        deliveryDate: null,
        lines: [{ lineId: 4, sku: "SKU-A", productName: "Item A", quantity: 10, unit: "Unit", unitPrice: "120.00", unitPriceMinor: 12000 }],
      },
    ];
    const scorecard = buildVendorScorecard({
      supplierCode: "SUP-001",
      supplierName: "Default Supplier",
      orders,
      grns: [GRNS[0]],
      bills: [],
      payments: [],
      asOf: "2026-12-18",
      defaultLeadDays: 3,
    });
    // PO 1 purchase 12-01 + 3 days = 12-04; GRN 12-02 -> on-time (early 2 days).
    expect(scorecard.receipts).toMatchObject({
      onTimeCount: 1,
      lateCount: 0,
      onTimeRateBps: 10000,
      averageReceiptDelayDays: -2,
    });
    expect(scorecard.priceTrend[0]).toMatchObject({
      latestUnitPriceMinor: 12000,
      averageUnitPriceMinor: 11000,
      changeBps: 2000,
      direction: "up",
    });
    expect(scorecard.flags).toContain("price_increasing");
  });

  test("handles suppliers with no receipts or payments (null rates, no divide by zero)", () => {
    const scorecard = buildVendorScorecard({
      supplierCode: "SUP-002",
      supplierName: "Second Vendor",
      orders: ORDERS,
      grns: GRNS,
      bills: BILLS,
      payments: PAYMENTS,
      asOf: "2026-12-18",
    });
    expect(scorecard.orders).toMatchObject({ total: 1, received: 0, open: 1, totalValueMinor: 11000 });
    expect(scorecard.receipts).toMatchObject({
      grnCount: 0,
      receivedQty: 0,
      rejectionRateBps: 0,
      onTimeRateBps: null,
      averageReceiptDelayDays: null,
      averageLeadTimeDays: null,
    });
    expect(scorecard.payments).toMatchObject({
      paidCount: 0,
      onTimeRateBps: null,
      averageDelayDays: null,
      advanceCount: 1,
      advanceTotalMinor: 1000,
    });
    expect(scorecard.priceTrend[0]).toMatchObject({
      latestUnitPriceMinor: 11000,
      changeBps: null,
      direction: "flat",
    });
    expect(scorecard.flags).toEqual([]);
  });

  test("groups scorecards by supplier sorted by code and computes date helpers", () => {
    const cards = buildVendorScorecards([
      { supplierCode: "SUP-002", supplierName: "Second Vendor", orders: ORDERS, grns: GRNS, bills: BILLS, payments: PAYMENTS, asOf: "2026-12-18" },
      { supplierCode: "SUP-001", supplierName: "Default Supplier", orders: ORDERS, grns: GRNS, bills: BILLS, payments: PAYMENTS, asOf: "2026-12-18" },
    ]);
    expect(cards.map((card) => card.supplierCode)).toEqual(["SUP-001", "SUP-002"]);
    expect(addIsoDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayDiff("2026-12-01", "2026-12-18")).toBe(17);
  });
});
