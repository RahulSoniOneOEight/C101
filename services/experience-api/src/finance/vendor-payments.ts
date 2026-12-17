/**
 * Phase 3.5 — vendor payment scheduling.
 *
 * Pure logic: bill due-date resolution (override > credit days > Tryton due date > invoice
 * date), schedule rows with overdue buckets, payment input validation (partial payments and
 * advances), advance application guards and payment-run planning (due bill selection,
 * ordering and optional total cap with partial allocation).
 */

export type PaymentMode = "bank_transfer" | "neft" | "upi" | "cheque" | "cash" | "other";
export const PAYMENT_MODES: readonly PaymentMode[] = [
  "bank_transfer",
  "neft",
  "upi",
  "cheque",
  "cash",
  "other",
];

export type DueBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";
export const DUE_BUCKETS: readonly DueBucket[] = ["current", "1-30", "31-60", "61-90", "90+"];

export type BillScheduleStatus = "paid" | "scheduled" | "overdue" | "due" | "not_due";

export type VendorResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SUPPLIER_PATTERN = /^[A-Za-z0-9._/-]{2,60}$/;
const ACCOUNT_PATTERN = /^[0-9A-Za-z._-]{2,20}$/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validIsoDate(value: unknown): string | null {
  const date = text(value);
  if (!DATE_PATTERN.test(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function dayNumber(date: string): number {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function diffDays(fromDate: string, toDate: string): number {
  return dayNumber(toDate) - dayNumber(fromDate);
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return value.toISOString().slice(0, 10);
}

export type DueDateSource = "override" | "credit_days" | "tryton" | "invoice_date";

export interface ResolvedDueDate {
  dueDate: string;
  source: DueDateSource;
}

/** Resolve an invoice due date: explicit override > credit days > Tryton term date > invoice date. */
export function resolveDueDate(input: {
  invoiceDate: string;
  trytonDueDate?: string | null;
  overrideDueDate?: string | null;
  creditDays?: number | null;
}): VendorResult<ResolvedDueDate> {
  const errors: string[] = [];
  const invoiceDate = validIsoDate(input.invoiceDate);
  if (!invoiceDate) errors.push("invoiceDate must be a valid YYYY-MM-DD date.");
  let override: string | null = null;
  if (input.overrideDueDate) {
    override = validIsoDate(input.overrideDueDate);
    if (!override) errors.push("overrideDueDate must be a valid YYYY-MM-DD date.");
  }
  let trytonDue: string | null = null;
  if (input.trytonDueDate) {
    trytonDue = validIsoDate(input.trytonDueDate);
    if (!trytonDue) errors.push("trytonDueDate must be a valid YYYY-MM-DD date.");
  }
  const creditDays =
    input.creditDays === undefined || input.creditDays === null ? null : Number(input.creditDays);
  if (
    creditDays !== null &&
    (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > 365)
  ) {
    errors.push("creditDays must be an integer between 0 and 365.");
  }
  if (errors.length) return { ok: false, errors };
  if (override) return { ok: true, value: { dueDate: override, source: "override" } };
  if (creditDays !== null) {
    return { ok: true, value: { dueDate: addDays(invoiceDate!, creditDays), source: "credit_days" } };
  }
  if (trytonDue) return { ok: true, value: { dueDate: trytonDue, source: "tryton" } };
  return { ok: true, value: { dueDate: invoiceDate!, source: "invoice_date" } };
}

export function bucketForOverdueDays(days: number): DueBucket {
  if (days <= 0) return "current";
  if (days <= 30) return "1-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

export interface ScheduleBillInput {
  invoiceId: number;
  invoiceNumber: string | null;
  supplierCode: string;
  supplierName: string | null;
  invoiceDate: string;
  trytonDueDate: string | null;
  totalMinor: number;
  amountToPayMinor: number;
  state: string;
  overrideDueDate?: string | null;
  creditDays?: number | null;
  scheduledMinor?: number;
}

export interface ScheduleRow {
  invoiceId: number;
  invoiceNumber: string | null;
  supplierCode: string;
  supplierName: string | null;
  invoiceDate: string;
  dueDate: string;
  dueDateSource: DueDateSource;
  totalMinor: number;
  amountToPayMinor: number;
  scheduledMinor: number;
  availableMinor: number;
  overdueDays: number;
  daysUntilDue: number;
  status: BillScheduleStatus;
  bucket: DueBucket;
}

export interface ScheduleBoard {
  asOf: string;
  rows: ScheduleRow[];
  totals: {
    billCount: number;
    openBillCount: number;
    outstandingMinor: number;
    scheduledMinor: number;
    overdueMinor: number;
    dueTodayMinor: number;
    buckets: Record<DueBucket, number>;
  };
}

function emptyBuckets(): Record<DueBucket, number> {
  return { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
}

export function buildScheduleRow(bill: ScheduleBillInput, asOf: string): ScheduleRow {
  const resolved = resolveDueDate({
    invoiceDate: bill.invoiceDate,
    trytonDueDate: bill.trytonDueDate,
    overrideDueDate: bill.overrideDueDate,
    creditDays: bill.creditDays,
  });
  const dueDate = resolved.ok ? resolved.value.dueDate : bill.invoiceDate;
  const dueDateSource: DueDateSource = resolved.ok ? resolved.value.source : "invoice_date";
  const amountToPayMinor = Math.max(0, Math.round(bill.amountToPayMinor));
  const scheduledMinor = Math.max(0, Math.round(bill.scheduledMinor ?? 0));
  const availableMinor = Math.max(0, amountToPayMinor - scheduledMinor);
  const overdueDays = Math.max(0, diffDays(dueDate, asOf));
  const daysUntilDue = diffDays(asOf, dueDate);
  let status: BillScheduleStatus;
  if (amountToPayMinor <= 0) status = "paid";
  else if (scheduledMinor >= amountToPayMinor && scheduledMinor > 0) status = "scheduled";
  else if (dueDate < asOf) status = "overdue";
  else if (dueDate === asOf) status = "due";
  else status = "not_due";
  return {
    invoiceId: bill.invoiceId,
    invoiceNumber: bill.invoiceNumber,
    supplierCode: bill.supplierCode,
    supplierName: bill.supplierName,
    invoiceDate: bill.invoiceDate,
    dueDate,
    dueDateSource,
    totalMinor: Math.round(bill.totalMinor),
    amountToPayMinor,
    scheduledMinor,
    availableMinor,
    overdueDays,
    daysUntilDue,
    status,
    bucket: bucketForOverdueDays(overdueDays),
  };
}

/** Build the vendor bill payment-schedule board for `asOf` (defaults to today). */
export function buildScheduleBoard(
  bills: readonly ScheduleBillInput[],
  asOfInput?: string,
): ScheduleBoard {
  const asOf = validIsoDate(asOfInput) ?? new Date().toISOString().slice(0, 10);
  const rows = bills
    .map((bill) => buildScheduleRow(bill, asOf))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.invoiceId - b.invoiceId);
  const buckets = emptyBuckets();
  let outstandingMinor = 0;
  let scheduledMinor = 0;
  let overdueMinor = 0;
  let dueTodayMinor = 0;
  let openBillCount = 0;
  for (const row of rows) {
    if (row.amountToPayMinor > 0) {
      openBillCount += 1;
      outstandingMinor += row.amountToPayMinor;
      scheduledMinor += Math.min(row.scheduledMinor, row.amountToPayMinor);
      if (row.dueDate < asOf) {
        overdueMinor += row.amountToPayMinor;
        buckets[row.bucket] += row.amountToPayMinor;
      } else if (row.dueDate === asOf) {
        dueTodayMinor += row.amountToPayMinor;
        buckets.current += row.amountToPayMinor;
      }
    }
  }
  return {
    asOf,
    rows,
    totals: {
      billCount: rows.length,
      openBillCount,
      outstandingMinor,
      scheduledMinor,
      overdueMinor,
      dueTodayMinor,
      buckets,
    },
  };
}

export interface VendorPaymentInput {
  supplierCode: string;
  invoiceId: number | null;
  purchaseId: number | null;
  amountMinor: number;
  paymentDate: string;
  mode: PaymentMode;
  bankAccount: string;
  notes: string | null;
  payNow: boolean;
}

export function validateVendorPaymentInput(
  input: unknown,
  options: { asOf?: string } = {},
): VendorResult<VendorPaymentInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const supplierCode = text(raw.supplier_code);
  if (!SUPPLIER_PATTERN.test(supplierCode)) {
    errors.push("supplier_code is required (valid supplier code).");
  }
  let invoiceId: number | null = null;
  if (raw.invoice_id !== undefined && raw.invoice_id !== null && raw.invoice_id !== "") {
    const value = Number(raw.invoice_id);
    if (!Number.isInteger(value) || value <= 0) errors.push("invoice_id must be a positive integer.");
    else invoiceId = value;
  }
  let purchaseId: number | null = null;
  if (raw.purchase_id !== undefined && raw.purchase_id !== null && raw.purchase_id !== "") {
    const value = Number(raw.purchase_id);
    if (!Number.isInteger(value) || value <= 0) errors.push("purchase_id must be a positive integer.");
    else purchaseId = value;
  }
  const amountMinor = Number(raw.amount_minor);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    errors.push("amount_minor must be a positive integer (paise).");
  }
  const paymentDateRaw = text(raw.payment_date) || options.asOf || new Date().toISOString().slice(0, 10);
  const paymentDate = validIsoDate(paymentDateRaw);
  if (!paymentDate) errors.push("payment_date must be a valid YYYY-MM-DD date.");
  const modeRaw = (text(raw.mode) || "bank_transfer").toLowerCase();
  if (!(PAYMENT_MODES as readonly string[]).includes(modeRaw)) {
    errors.push(`mode must be one of: ${PAYMENT_MODES.join(", ")}.`);
  }
  const bankAccount = text(raw.bank_account) || "1320";
  if (!ACCOUNT_PATTERN.test(bankAccount)) errors.push("bank_account must be a valid account code.");
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 500) errors.push("notes must be at most 500 characters.");
  const payNow = raw.pay_now === true;
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      supplierCode,
      invoiceId,
      purchaseId,
      amountMinor,
      paymentDate: paymentDate!,
      mode: modeRaw as PaymentMode,
      bankAccount,
      notes,
      payNow,
    },
  };
}

export interface BillForPayment {
  invoiceId: number;
  invoiceNumber: string | null;
  supplierCode: string;
  amountToPayMinor: number;
  scheduledMinor: number;
}

/** Check a payment against a bill's available (unpaid, unscheduled) balance. */
export function validatePaymentAgainstBill(
  amountMinor: number,
  supplierCode: string,
  bill: BillForPayment,
): VendorResult<{ availableMinor: number }> {
  const errors: string[] = [];
  if (bill.supplierCode.toLowerCase() !== supplierCode.toLowerCase()) {
    errors.push(`Bill ${bill.invoiceNumber ?? bill.invoiceId} belongs to supplier ${bill.supplierCode}, not ${supplierCode}.`);
  }
  if (bill.amountToPayMinor <= 0) {
    errors.push(`Bill ${bill.invoiceNumber ?? bill.invoiceId} has nothing left to pay.`);
  }
  const availableMinor = Math.max(0, bill.amountToPayMinor - bill.scheduledMinor);
  if (amountMinor > availableMinor) {
    errors.push(
      `Payment ${amountMinor} exceeds available ${availableMinor} on bill ${bill.invoiceNumber ?? bill.invoiceId} (outstanding ${bill.amountToPayMinor}, already scheduled ${bill.scheduledMinor}).`,
    );
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { availableMinor } };
}

/** Check that a paid advance can be applied to an open invoice. */
export function validateAdvanceApplication(input: {
  advanceStatus: string;
  advanceKind: string;
  advanceAppliedInvoiceId: number | null;
  advanceAmountMinor: number;
  advanceSupplierCode: string;
  invoiceSupplierCode: string;
  invoiceAmountToPayMinor: number;
  invoiceId: number;
}): VendorResult<{ resultingAmountToPayMinor: number }> {
  const errors: string[] = [];
  if (input.advanceKind !== "advance") errors.push("Only advance payments can be applied to an invoice.");
  if (input.advanceStatus !== "paid") errors.push("Only paid advances can be applied to an invoice.");
  if (input.advanceAppliedInvoiceId !== null) {
    errors.push("Advance has already been applied to an invoice.");
  }
  if (input.advanceSupplierCode.toLowerCase() !== input.invoiceSupplierCode.toLowerCase()) {
    errors.push("Advance supplier does not match the invoice supplier.");
  }
  if (input.invoiceAmountToPayMinor <= 0) {
    errors.push(`Invoice ${input.invoiceId} has nothing left to pay.`);
  }
  if (input.advanceAmountMinor > input.invoiceAmountToPayMinor) {
    errors.push(
      `Advance ${input.advanceAmountMinor} exceeds invoice outstanding ${input.invoiceAmountToPayMinor}.`,
    );
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      resultingAmountToPayMinor: input.invoiceAmountToPayMinor - input.advanceAmountMinor,
    },
  };
}

export interface PaymentRunRequest {
  asOf: string;
  supplierCode: string | null;
  invoiceIds: number[] | null;
  includeNotDue: boolean;
  maxTotalMinor: number | null;
  notes: string | null;
}

export function validatePaymentRunInput(
  input: unknown,
  options: { asOf?: string } = {},
): VendorResult<PaymentRunRequest> {
  if (input === undefined || input === null) {
    input = {};
  }
  if (typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  if (input === undefined || input === null) input = {};
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const asOfRaw = text(raw.as_of) || options.asOf || new Date().toISOString().slice(0, 10);
  const asOf = validIsoDate(asOfRaw);
  if (!asOf) errors.push("as_of must be a valid YYYY-MM-DD date.");
  const supplierCode = text(raw.supplier_code) || null;
  if (supplierCode && !SUPPLIER_PATTERN.test(supplierCode)) {
    errors.push("supplier_code must be a valid supplier code.");
  }
  let invoiceIds: number[] | null = null;
  if (raw.invoice_ids !== undefined && raw.invoice_ids !== null) {
    if (!Array.isArray(raw.invoice_ids)) {
      errors.push("invoice_ids must be an array of invoice ids.");
    } else {
      const parsed = raw.invoice_ids.map((value) => Number(value));
      if (parsed.some((value) => !Number.isInteger(value) || value <= 0)) {
        errors.push("invoice_ids must contain positive integers.");
      } else {
        invoiceIds = [...new Set(parsed)];
      }
    }
  }
  const includeNotDue = raw.include_not_due === true;
  let maxTotalMinor: number | null = null;
  if (raw.max_total_minor !== undefined && raw.max_total_minor !== null && raw.max_total_minor !== "") {
    const cap = Number(raw.max_total_minor);
    if (!Number.isInteger(cap) || cap <= 0) errors.push("max_total_minor must be a positive integer.");
    else maxTotalMinor = cap;
  }
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 500) errors.push("notes must be at most 500 characters.");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      asOf: asOf!,
      supplierCode,
      invoiceIds,
      includeNotDue,
      maxTotalMinor,
      notes,
    },
  };
}

export interface PaymentRunPlanItem {
  invoiceId: number;
  invoiceNumber: string | null;
  supplierCode: string;
  supplierName: string | null;
  dueDate: string;
  overdueDays: number;
  outstandingMinor: number;
  scheduledMinor: number;
  availableMinor: number;
  amountMinor: number;
  partial: boolean;
}

export interface PaymentRunPlan {
  asOf: string;
  items: PaymentRunPlanItem[];
  skipped: Array<{ invoiceId: number; invoiceNumber: string | null; reason: string }>;
  totals: {
    billCount: number;
    totalMinor: number;
    overdueMinor: number;
    partialCount: number;
    capApplied: boolean;
  };
}

/**
 * Select due bills for a payment run (due date <= as_of unless include_not_due or explicit
 * invoice_ids), ordered by due date then invoice id. An optional max_total_minor caps the run
 * and can partially pay the last selected bill.
 */
export function planPaymentRun(
  request: PaymentRunRequest,
  bills: readonly ScheduleRow[],
): PaymentRunPlan {
  const items: PaymentRunPlanItem[] = [];
  const skipped: Array<{ invoiceId: number; invoiceNumber: string | null; reason: string }> = [];
  let remainingCap = request.maxTotalMinor ?? null;
  const explicitIds = request.invoiceIds ? new Set(request.invoiceIds) : null;
  const sorted = [...bills].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.invoiceId - b.invoiceId,
  );
  for (const bill of sorted) {
    if (request.supplierCode && bill.supplierCode.toLowerCase() !== request.supplierCode.toLowerCase()) {
      continue;
    }
    if (explicitIds && !explicitIds.has(bill.invoiceId)) continue;
    if (bill.amountToPayMinor <= 0) continue;
    if (!request.includeNotDue && !explicitIds && bill.dueDate > request.asOf) {
      skipped.push({
        invoiceId: bill.invoiceId,
        invoiceNumber: bill.invoiceNumber,
        reason: `not due until ${bill.dueDate}`,
      });
      continue;
    }
    if (bill.availableMinor <= 0) {
      skipped.push({
        invoiceId: bill.invoiceId,
        invoiceNumber: bill.invoiceNumber,
        reason: "fully scheduled",
      });
      continue;
    }
    if (remainingCap !== null && remainingCap <= 0) {
      skipped.push({
        invoiceId: bill.invoiceId,
        invoiceNumber: bill.invoiceNumber,
        reason: "payment run cap reached",
      });
      continue;
    }
    const amount =
      remainingCap !== null ? Math.min(bill.availableMinor, remainingCap) : bill.availableMinor;
    if (amount <= 0) continue;
    if (remainingCap !== null) remainingCap -= amount;
    items.push({
      invoiceId: bill.invoiceId,
      invoiceNumber: bill.invoiceNumber,
      supplierCode: bill.supplierCode,
      supplierName: bill.supplierName,
      dueDate: bill.dueDate,
      overdueDays: bill.overdueDays,
      outstandingMinor: bill.amountToPayMinor,
      scheduledMinor: bill.scheduledMinor,
      availableMinor: bill.availableMinor,
      amountMinor: amount,
      partial: amount < bill.availableMinor,
    });
  }
  return {
    asOf: request.asOf,
    items,
    skipped,
    totals: {
      billCount: items.length,
      totalMinor: items.reduce((sum, item) => sum + item.amountMinor, 0),
      overdueMinor: items
        .filter((item) => item.dueDate < request.asOf)
        .reduce((sum, item) => sum + item.amountMinor, 0),
      partialCount: items.filter((item) => item.partial).length,
      capApplied: request.maxTotalMinor !== null && items.some((item) => item.partial) || remainingCap === 0,
    },
  };
}
