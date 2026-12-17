import { describe, expect, test } from "bun:test";
import {
  addDays,
  bucketForOverdueDays,
  buildScheduleBoard,
  buildScheduleRow,
  diffDays,
  planPaymentRun,
  resolveDueDate,
  validateAdvanceApplication,
  validatePaymentAgainstBill,
  validatePaymentRunInput,
  validateVendorPaymentInput,
  type ScheduleBillInput,
} from "./vendor-payments.js";

const AS_OF = "2026-12-18";

function bill(overrides: Partial<ScheduleBillInput> = {}): ScheduleBillInput {
  return {
    invoiceId: 1,
    invoiceNumber: "BILL-IN-0001",
    supplierCode: "SUP-001",
    supplierName: "Default Supplier",
    invoiceDate: "2026-12-17",
    trytonDueDate: null,
    totalMinor: 10000,
    amountToPayMinor: 10000,
    state: "posted",
    scheduledMinor: 0,
    ...overrides,
  };
}

describe("vendor payment date helpers", () => {
  test("adds and diffs calendar days", () => {
    expect(addDays("2026-12-17", 1)).toBe("2026-12-18");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(diffDays("2026-12-17", "2026-12-18")).toBe(1);
    expect(diffDays("2026-12-18", "2026-12-17")).toBe(-1);
  });

  test("resolves due date with override > credit days > Tryton term > invoice date", () => {
    expect(resolveDueDate({ invoiceDate: "2026-12-17" })).toEqual({
      ok: true,
      value: { dueDate: "2026-12-17", source: "invoice_date" },
    });
    expect(
      resolveDueDate({ invoiceDate: "2026-12-17", trytonDueDate: "2026-12-25" }),
    ).toEqual({ ok: true, value: { dueDate: "2026-12-25", source: "tryton" } });
    expect(
      resolveDueDate({
        invoiceDate: "2026-12-17",
        trytonDueDate: "2026-12-25",
        creditDays: 30,
      }),
    ).toEqual({ ok: true, value: { dueDate: "2027-01-16", source: "credit_days" } });
    expect(
      resolveDueDate({
        invoiceDate: "2026-12-17",
        creditDays: 30,
        overrideDueDate: "2026-12-20",
      }),
    ).toEqual({ ok: true, value: { dueDate: "2026-12-20", source: "override" } });
    const bad = resolveDueDate({
      invoiceDate: "2026-02-31",
      overrideDueDate: "nope",
      creditDays: 400,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("invoiceDate");
      expect(text).toContain("overrideDueDate");
      expect(text).toContain("creditDays");
    }
  });

  test("buckets overdue days", () => {
    expect(bucketForOverdueDays(0)).toBe("current");
    expect(bucketForOverdueDays(1)).toBe("1-30");
    expect(bucketForOverdueDays(31)).toBe("31-60");
    expect(bucketForOverdueDays(61)).toBe("61-90");
    expect(bucketForOverdueDays(91)).toBe("90+");
  });
});

describe("bill schedule rows and board", () => {
  test("derives statuses and overdue buckets", () => {
    const overdue = buildScheduleRow(bill({ invoiceDate: "2026-12-01" }), AS_OF);
    expect(overdue).toMatchObject({
      invoiceId: 1,
      dueDate: "2026-12-01",
      dueDateSource: "invoice_date",
      overdueDays: 17,
      daysUntilDue: -17,
      status: "overdue",
      bucket: "1-30",
      availableMinor: 10000,
    });
    const dueToday = buildScheduleRow(bill({ creditDays: 1 }), AS_OF);
    expect(dueToday).toMatchObject({
      dueDate: "2026-12-18",
      dueDateSource: "credit_days",
      overdueDays: 0,
      status: "due",
      bucket: "current",
    });
    const notDue = buildScheduleRow(bill({ overrideDueDate: "2026-12-25" }), AS_OF);
    expect(notDue).toMatchObject({
      dueDate: "2026-12-25",
      dueDateSource: "override",
      daysUntilDue: 7,
      status: "not_due",
    });
    const partialScheduled = buildScheduleRow(bill({ scheduledMinor: 3000 }), AS_OF);
    expect(partialScheduled).toMatchObject({
      amountToPayMinor: 10000,
      scheduledMinor: 3000,
      availableMinor: 7000,
      status: "overdue",
    });
    const fullyScheduled = buildScheduleRow(bill({ scheduledMinor: 10000 }), AS_OF);
    expect(fullyScheduled.status).toBe("scheduled");
    expect(fullyScheduled.availableMinor).toBe(0);
    const paid = buildScheduleRow(bill({ amountToPayMinor: 0 }), AS_OF);
    expect(paid.status).toBe("paid");
    expect(paid.availableMinor).toBe(0);
  });

  test("builds the board totals, buckets and ordering", () => {
    const board = buildScheduleBoard(
      [
        bill({ invoiceId: 3, invoiceNumber: "B-3", invoiceDate: "2026-08-01", amountToPayMinor: 5000 }), // 139d -> 90+
        bill({ invoiceId: 1, invoiceNumber: "B-1", invoiceDate: "2026-12-18", amountToPayMinor: 10000 }), // due today
        bill({ invoiceId: 2, invoiceNumber: "B-2", invoiceDate: "2026-12-01", amountToPayMinor: 7000, scheduledMinor: 2000 }), // overdue 17d
        bill({ invoiceId: 4, invoiceNumber: "B-4", invoiceDate: "2026-12-25", amountToPayMinor: 4000 }), // not due
        bill({ invoiceId: 5, invoiceNumber: "B-5", invoiceDate: "2026-12-10", amountToPayMinor: 0 }), // paid
      ],
      AS_OF,
    );
    expect(board.asOf).toBe(AS_OF);
    expect(board.rows.map((row) => row.invoiceId)).toEqual([3, 2, 5, 1, 4]);
    expect(board.totals).toEqual({
      billCount: 5,
      openBillCount: 4,
      outstandingMinor: 5000 + 7000 + 10000 + 4000,
      scheduledMinor: 2000,
      overdueMinor: 12000,
      dueTodayMinor: 10000,
      buckets: { current: 10000, "1-30": 7000, "31-60": 0, "61-90": 0, "90+": 5000 },
    });
  });
});

describe("vendor payment input validation", () => {
  test("validates a payment or advance input", () => {
    const ok = validateVendorPaymentInput(
      {
        supplier_code: "SUP-001",
        invoice_id: 1,
        amount_minor: 3000,
        payment_date: "2026-12-18",
        mode: "neft",
        notes: "Part payment",
        pay_now: true,
      },
      { asOf: AS_OF },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value).toEqual({
        supplierCode: "SUP-001",
        invoiceId: 1,
        purchaseId: null,
        amountMinor: 3000,
        paymentDate: "2026-12-18",
        mode: "neft",
        bankAccount: "1320",
        notes: "Part payment",
        payNow: true,
      });
    }
    const advance = validateVendorPaymentInput(
      { supplier_code: "SUP-001", amount_minor: 5000 },
      { asOf: AS_OF },
    );
    expect(advance.ok).toBe(true);
    if (advance.ok) {
      expect(advance.value).toMatchObject({
        invoiceId: null,
        paymentDate: AS_OF,
        mode: "bank_transfer",
        bankAccount: "1320",
        payNow: false,
      });
    }
    const bad = validateVendorPaymentInput({
      supplier_code: "!",
      invoice_id: -1,
      amount_minor: 0,
      payment_date: "2026-02-31",
      mode: "crypto",
      bank_account: "?",
      notes: "x".repeat(501),
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("supplier_code");
      expect(text).toContain("invoice_id");
      expect(text).toContain("amount_minor");
      expect(text).toContain("payment_date");
      expect(text).toContain("mode");
      expect(text).toContain("bank_account");
      expect(text).toContain("notes");
    }
  });

  test("checks payment against the bill available balance", () => {
    const target = {
      invoiceId: 1,
      invoiceNumber: "BILL-IN-0001",
      supplierCode: "SUP-001",
      amountToPayMinor: 10000,
      scheduledMinor: 3000,
    };
    const ok = validatePaymentAgainstBill(7000, "SUP-001", target);
    expect(ok).toEqual({ ok: true, value: { availableMinor: 7000 } });
    const over = validatePaymentAgainstBill(7001, "SUP-001", target);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.errors.join(" ")).toContain("exceeds available 7000");
    const wrongSupplier = validatePaymentAgainstBill(100, "SUP-002", target);
    expect(wrongSupplier.ok).toBe(false);
    if (!wrongSupplier.ok) expect(wrongSupplier.errors.join(" ")).toContain("belongs to supplier SUP-001");
    const paid = validatePaymentAgainstBill(100, "SUP-001", { ...target, amountToPayMinor: 0 });
    expect(paid.ok).toBe(false);
  });

  test("validates advance application guards", () => {
    const base = {
      advanceStatus: "paid",
      advanceKind: "advance",
      advanceAppliedInvoiceId: null as number | null,
      advanceAmountMinor: 4000,
      advanceSupplierCode: "SUP-001",
      invoiceSupplierCode: "SUP-001",
      invoiceAmountToPayMinor: 10000,
      invoiceId: 6,
    };
    expect(validateAdvanceApplication(base)).toEqual({
      ok: true,
      value: { resultingAmountToPayMinor: 6000 },
    });
    const checks = (overrides: Partial<typeof base>) => {
      const r = validateAdvanceApplication({ ...base, ...overrides });
      return r.ok ? "" : r.errors.join(" ");
    };
    expect(checks({ advanceStatus: "scheduled" })).toContain("Only paid advances");
    expect(checks({ advanceKind: "invoice_payment" })).toContain("Only advance payments");
    expect(checks({ advanceAppliedInvoiceId: 2 })).toContain("already been applied");
    expect(checks({ advanceSupplierCode: "SUP-002" })).toContain("does not match");
    expect(checks({ invoiceAmountToPayMinor: 0 })).toContain("nothing left to pay");
    expect(checks({ advanceAmountMinor: 12000 })).toContain("exceeds invoice outstanding");
  });
});

describe("payment run planning", () => {
  test("validates run options", () => {
    const ok = validatePaymentRunInput(
      {
        as_of: "2026-12-18",
        supplier_code: "SUP-001",
        invoice_ids: ["1", 1, 2],
        include_not_due: true,
        max_total_minor: 5000,
        notes: "Weekly run",
      },
      { asOf: AS_OF },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value).toEqual({
        asOf: "2026-12-18",
        supplierCode: "SUP-001",
        invoiceIds: [1, 2],
        includeNotDue: true,
        maxTotalMinor: 5000,
        notes: "Weekly run",
      });
    }
    const defaults = validatePaymentRunInput(undefined, { asOf: AS_OF });
    expect(defaults.ok).toBe(true);
    if (defaults.ok) {
      expect(defaults.value).toMatchObject({
        asOf: AS_OF,
        supplierCode: null,
        invoiceIds: null,
        includeNotDue: false,
        maxTotalMinor: null,
      });
    }
    const bad = validatePaymentRunInput(
      { as_of: "2026-13-01", supplier_code: "!", invoice_ids: "1", max_total_minor: 0 },
      { asOf: AS_OF },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("as_of");
      expect(text).toContain("supplier_code");
      expect(text).toContain("invoice_ids");
      expect(text).toContain("max_total_minor");
    }
  });

  test("selects due bills in due-date order, skips not-due/scheduled and respects cap", () => {
    const bills = [
      buildScheduleRow(
        bill({ invoiceId: 4, invoiceNumber: "B-4", invoiceDate: "2026-12-25", amountToPayMinor: 4000 }),
        AS_OF,
      ),
      buildScheduleRow(
        bill({ invoiceId: 2, invoiceNumber: "B-2", invoiceDate: "2026-12-01", amountToPayMinor: 7000 }),
        AS_OF,
      ),
      buildScheduleRow(
        bill({ invoiceId: 1, invoiceNumber: "B-1", invoiceDate: "2026-12-18", amountToPayMinor: 10000 }),
        AS_OF,
      ),
      buildScheduleRow(
        bill({ invoiceId: 3, invoiceNumber: "B-3", invoiceDate: "2026-12-10", amountToPayMinor: 5000, scheduledMinor: 5000 }),
        AS_OF,
      ),
      buildScheduleRow(
        bill({ invoiceId: 5, invoiceNumber: "B-5", supplierCode: "SUP-002", invoiceDate: "2026-12-05", amountToPayMinor: 2000 }),
        AS_OF,
      ),
    ];
    const request = validatePaymentRunInput({ as_of: AS_OF, supplier_code: "SUP-001" }, { asOf: AS_OF });
    if (!request.ok) throw new Error(request.errors.join("; "));
    const plan = planPaymentRun(request.value, bills);
    expect(plan.items.map((item) => [item.invoiceId, item.amountMinor, item.partial])).toEqual([
      [2, 7000, false],
      [1, 10000, false],
    ]);
    expect(plan.totals).toEqual({
      billCount: 2,
      totalMinor: 17000,
      overdueMinor: 7000,
      partialCount: 0,
      capApplied: false,
    });
    expect(plan.skipped.map((item) => [item.invoiceId, item.reason])).toEqual([
      [3, "fully scheduled"],
      [4, "not due until 2026-12-25"],
    ]);

    const capped = validatePaymentRunInput(
      { as_of: AS_OF, supplier_code: "SUP-001", max_total_minor: 9000 },
      { asOf: AS_OF },
    );
    if (!capped.ok) throw new Error(capped.errors.join("; "));
    const cappedPlan = planPaymentRun(capped.value, bills);
    expect(cappedPlan.items.map((item) => [item.invoiceId, item.amountMinor, item.partial])).toEqual([
      [2, 7000, false],
      [1, 2000, true],
    ]);
    expect(cappedPlan.totals).toEqual({
      billCount: 2,
      totalMinor: 9000,
      overdueMinor: 7000,
      partialCount: 1,
      capApplied: true,
    });

    const explicit = validatePaymentRunInput(
      { as_of: AS_OF, invoice_ids: [4, 5] },
      { asOf: AS_OF },
    );
    if (!explicit.ok) throw new Error(explicit.errors.join("; "));
    const explicitPlan = planPaymentRun(explicit.value, bills);
    // explicit selection includes not-yet-due bill 4 and other supplier bill 5.
    expect(explicitPlan.items.map((item) => [item.invoiceId, item.amountMinor])).toEqual([
      [5, 2000],
      [4, 4000],
    ]);

    const allNotDue = validatePaymentRunInput(
      { as_of: AS_OF, include_not_due: true, supplier_code: "SUP-001" },
      { asOf: AS_OF },
    );
    if (!allNotDue.ok) throw new Error(allNotDue.errors.join("; "));
    expect(planPaymentRun(allNotDue.value, bills).items.map((item) => item.invoiceId)).toEqual([2, 1, 4]);
  });
});
