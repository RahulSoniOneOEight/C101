/**
 * Phase 3.6 — purchase register and vendor scorecard.
 *
 * Pure builders over posted supplier bills, purchase orders, GRNs and paid vendor payments:
 *  - purchase register: bill-wise register with PO/GRN references, tax split, paid/outstanding
 *    and monthly totals;
 *  - vendor scorecard: order/receipt/bill/payment metrics, rejection rate, on-time delivery
 *    (PO delivery date or purchase date + default lead days), price trend per SKU, flags.
 */

export interface PurchaseOrderLineAnalytics {
  lineId: number;
  sku: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPriceMinor: number;
  unitPrice: string;
}

export interface PurchaseOrderAnalytics {
  orderId: number;
  number: string | null;
  supplierCode: string;
  supplierName: string | null;
  purchaseDate: string;
  deliveryDate: string | null;
  state: string;
  shipmentState: string;
  invoiceState: string;
  totalMinor: number;
  invoiceIds?: number[];
  lines: PurchaseOrderLineAnalytics[];
}

export interface PurchaseBillAnalytics {
  invoiceId: number;
  number: string | null;
  invoiceDate: string;
  state: string;
  supplierCode: string;
  supplierName: string | null;
  untaxedMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountToPayMinor: number;
  paidMinor: number;
  purchaseIds: number[];
  dueDate: string | null;
}

export interface GrnAnalyticsInput {
  number: string;
  purchaseId: number;
  date: string;
  supplierCode: string | null;
  lines: Array<{
    sku: string;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
  }>;
}

export interface VendorPaymentAnalyticsInput {
  reference: string;
  kind: "invoice_payment" | "advance";
  supplierCode: string;
  invoiceId: number | null;
  status: string;
  amountMinor: number;
  paymentDate: string;
  dueDate: string | null;
  appliedInvoiceId: number | null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validDate(value: unknown): string | null {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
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

export function dayDiff(fromDate: string, toDate: string): number {
  return dayNumber(toDate) - dayNumber(fromDate);
}

export function addIsoDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function average(values: readonly number[]): number | null {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function rateBps(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 10000);
}

export interface PurchaseRegisterRow {
  invoiceId: number;
  invoiceNumber: string | null;
  invoiceDate: string;
  supplyType: "B2B" | "B2C";
  supplierCode: string;
  supplierName: string | null;
  state: string;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  dueDate: string | null;
  purchaseOrderIds: number[];
  purchaseOrderNumbers: string[];
  grnNumbers: string[];
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
}

export interface PurchaseRegister {
  from: string | null;
  to: string | null;
  supplierCode: string | null;
  includeDraft: boolean;
  rows: PurchaseRegisterRow[];
  totals: {
    billCount: number;
    taxableMinor: number;
    taxMinor: number;
    totalMinor: number;
    paidMinor: number;
    outstandingMinor: number;
  };
  byMonth: Array<{
    month: string;
    billCount: number;
    taxableMinor: number;
    taxMinor: number;
    totalMinor: number;
  }>;
}

export interface PurchaseRegisterInput {
  bills: readonly PurchaseBillAnalytics[];
  orders: readonly PurchaseOrderAnalytics[];
  grns: readonly GrnAnalyticsInput[];
  from?: string | null;
  to?: string | null;
  supplierCode?: string | null;
  includeDraft?: boolean;
}

/** Build the bill-wise purchase register (posted/paid bills unless includeDraft). */
export function buildPurchaseRegister(input: PurchaseRegisterInput): PurchaseRegister {
  const from = input.from ? validDate(input.from) : null;
  const to = input.to ? validDate(input.to) : null;
  const supplierFilter = input.supplierCode?.trim().toLowerCase() || null;
  const includeDraft = input.includeDraft === true;
  const orderById = new Map(input.orders.map((order) => [order.orderId, order]));
  const grnByPurchase = new Map<number, GrnAnalyticsInput[]>();
  for (const grn of input.grns) {
    const list = grnByPurchase.get(grn.purchaseId) ?? [];
    list.push(grn);
    grnByPurchase.set(grn.purchaseId, list);
  }
  const rows: PurchaseRegisterRow[] = [];
  for (const bill of input.bills) {
    if (!includeDraft && bill.state !== "posted" && bill.state !== "paid") continue;
    const invoiceDate = validDate(bill.invoiceDate);
    if (!invoiceDate) continue;
    if (from && invoiceDate < from) continue;
    if (to && invoiceDate > to) continue;
    if (supplierFilter && bill.supplierCode.toLowerCase() !== supplierFilter) continue;
    const purchaseOrderNumbers: string[] = [];
    const grnNumbers: string[] = [];
    let receivedQty = 0;
    let acceptedQty = 0;
    let rejectedQty = 0;
    for (const purchaseId of bill.purchaseIds) {
      const order = orderById.get(purchaseId);
      if (order) purchaseOrderNumbers.push(order.number ?? `#${order.orderId}`);
      for (const grn of grnByPurchase.get(purchaseId) ?? []) {
        grnNumbers.push(grn.number);
        for (const line of grn.lines) {
          receivedQty += line.receivedQty;
          acceptedQty += line.acceptedQty;
          rejectedQty += line.rejectedQty;
        }
      }
    }
    const outstandingMinor = Math.max(0, Math.round(bill.amountToPayMinor));
    rows.push({
      invoiceId: bill.invoiceId,
      invoiceNumber: bill.number,
      invoiceDate,
      supplyType: "B2B",
      supplierCode: bill.supplierCode,
      supplierName: bill.supplierName,
      state: bill.state,
      taxableMinor: Math.round(bill.untaxedMinor),
      taxMinor: Math.round(bill.taxMinor),
      totalMinor: Math.round(bill.totalMinor),
      paidMinor: Math.round(Math.max(0, bill.paidMinor)),
      outstandingMinor,
      dueDate: bill.dueDate,
      purchaseOrderIds: [...bill.purchaseIds],
      purchaseOrderNumbers: [...new Set(purchaseOrderNumbers)],
      grnNumbers: [...new Set(grnNumbers)],
      receivedQty: round2(receivedQty),
      acceptedQty: round2(acceptedQty),
      rejectedQty: round2(rejectedQty),
    });
  }
  rows.sort(
    (a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceId - a.invoiceId,
  );
  const totals = rows.reduce(
    (sum, row) => ({
      billCount: sum.billCount + 1,
      taxableMinor: sum.taxableMinor + row.taxableMinor,
      taxMinor: sum.taxMinor + row.taxMinor,
      totalMinor: sum.totalMinor + row.totalMinor,
      paidMinor: sum.paidMinor + row.paidMinor,
      outstandingMinor: sum.outstandingMinor + row.outstandingMinor,
    }),
    { billCount: 0, taxableMinor: 0, taxMinor: 0, totalMinor: 0, paidMinor: 0, outstandingMinor: 0 },
  );
  const monthMap = new Map<
    string,
    { month: string; billCount: number; taxableMinor: number; taxMinor: number; totalMinor: number }
  >();
  for (const row of rows) {
    const month = row.invoiceDate.slice(0, 7);
    const entry = monthMap.get(month) ?? {
      month,
      billCount: 0,
      taxableMinor: 0,
      taxMinor: 0,
      totalMinor: 0,
    };
    entry.billCount += 1;
    entry.taxableMinor += row.taxableMinor;
    entry.taxMinor += row.taxMinor;
    entry.totalMinor += row.totalMinor;
    monthMap.set(month, entry);
  }
  return {
    from: from ?? null,
    to: to ?? null,
    supplierCode: supplierFilter,
    includeDraft,
    rows,
    totals,
    byMonth: [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
  };
}

export interface VendorPriceTrendEntry {
  orderId: number;
  orderNumber: string | null;
  date: string;
  quantity: number;
  unitPrice: string;
  unitPriceMinor: number;
}

export interface VendorPriceTrend {
  sku: string;
  productName: string;
  entries: VendorPriceTrendEntry[];
  latestUnitPriceMinor: number;
  averageUnitPriceMinor: number;
  changeBps: number | null;
  direction: "up" | "down" | "flat";
}

export interface VendorScorecard {
  supplierCode: string;
  supplierName: string | null;
  asOf: string;
  defaultLeadDays: number;
  orders: {
    total: number;
    received: number;
    open: number;
    byState: Record<string, number>;
    totalValueMinor: number;
  };
  receipts: {
    grnCount: number;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    rejectionRateBps: number;
    onTimeCount: number;
    lateCount: number;
    onTimeRateBps: number | null;
    averageReceiptDelayDays: number | null;
    averageLeadTimeDays: number | null;
  };
  bills: {
    count: number;
    totalMinor: number;
    paidMinor: number;
    outstandingMinor: number;
    openCount: number;
  };
  payments: {
    paidCount: number;
    paidTotalMinor: number;
    onTimeCount: number;
    lateCount: number;
    onTimeRateBps: number | null;
    averageDelayDays: number | null;
    advanceCount: number;
    advanceTotalMinor: number;
  };
  priceTrend: VendorPriceTrend[];
  flags: string[];
}

export interface VendorScorecardInput {
  supplierCode: string;
  supplierName: string | null;
  orders: readonly PurchaseOrderAnalytics[];
  grns: readonly GrnAnalyticsInput[];
  bills: readonly PurchaseBillAnalytics[];
  payments: readonly VendorPaymentAnalyticsInput[];
  asOf: string;
  defaultLeadDays?: number;
}

/** Build the vendor scorecard for one supplier as of `asOf`. */
export function buildVendorScorecard(input: VendorScorecardInput): VendorScorecard {
  const code = input.supplierCode;
  const matches = (supplierCode: string | null | undefined) =>
    (supplierCode ?? "").toLowerCase() === code.toLowerCase();
  const asOf = validDate(input.asOf) ?? new Date().toISOString().slice(0, 10);
  const leadDays =
    Number.isFinite(input.defaultLeadDays) && (input.defaultLeadDays ?? 0) >= 0
      ? Math.round(Number(input.defaultLeadDays ?? 0))
      : 0;
  const orders = input.orders
    .filter((order) => matches(order.supplierCode))
    .slice()
    .sort(
      (a, b) =>
        a.purchaseDate.localeCompare(b.purchaseDate) || a.orderId - b.orderId,
    );
  const orderById = new Map(orders.map((order) => [order.orderId, order]));
  const bills = input.bills.filter((bill) => matches(bill.supplierCode));
  const payments = input.payments.filter((payment) => matches(payment.supplierCode));

  const byState: Record<string, number> = {};
  for (const order of orders) byState[order.state] = (byState[order.state] ?? 0) + 1;
  const receivedOrders = orders.filter((order) => order.shipmentState === "received").length;
  const openOrders = orders.filter(
    (order) =>
      order.state !== "cancelled" &&
      order.state !== "done" &&
      order.shipmentState !== "received",
  ).length;

  // Receipts / GRNs attributed to the supplier via linked PO or stored supplier code.
  const grns = input.grns.filter((grn) => {
    const order = orderById.get(grn.purchaseId);
    return order ? true : matches(grn.supplierCode);
  });
  let receivedQty = 0;
  let acceptedQty = 0;
  let rejectedQty = 0;
  let onTime = 0;
  let late = 0;
  const receiptDelays: number[] = [];
  const leadTimes: number[] = [];
  for (const grn of grns) {
    for (const line of grn.lines) {
      receivedQty += line.receivedQty;
      acceptedQty += line.acceptedQty;
      rejectedQty += line.rejectedQty;
    }
    const order = orderById.get(grn.purchaseId);
    const grnDate = validDate(grn.date);
    if (grnDate && order && validDate(order.purchaseDate)) {
      const expected = order.deliveryDate && validDate(order.deliveryDate)
        ? order.deliveryDate!
        : addIsoDays(order.purchaseDate, leadDays);
      const delay = dayDiff(expected, grnDate);
      receiptDelays.push(delay);
      leadTimes.push(dayDiff(order.purchaseDate, grnDate));
      if (delay > 0) late += 1;
      else onTime += 1;
    }
  }
  const rejectionRateBps = rateBps(rejectedQty, receivedQty) ?? 0;
  const assessedReceipts = onTime + late;

  const totalBilled = bills.reduce((sum, bill) => sum + Math.round(bill.totalMinor), 0);
  const totalPaid = bills.reduce((sum, bill) => sum + Math.round(bill.paidMinor), 0);
  const totalOutstanding = bills.reduce(
    (sum, bill) => sum + Math.max(0, Math.round(bill.amountToPayMinor)),
    0,
  );

  const paidInvoicePayments = payments.filter(
    (payment) => payment.status === "paid" && payment.kind === "invoice_payment",
  );
  let payOnTime = 0;
  let payLate = 0;
  const payDelays: number[] = [];
  for (const payment of paidInvoicePayments) {
    const paymentDate = validDate(payment.paymentDate);
    const dueDate = payment.dueDate ? validDate(payment.dueDate) : null;
    if (!paymentDate || !dueDate) continue;
    const delay = dayDiff(dueDate, paymentDate);
    payDelays.push(delay);
    if (delay > 0) payLate += 1;
    else payOnTime += 1;
  }
  const paidAdvances = payments.filter(
    (payment) => payment.status === "paid" && payment.kind === "advance",
  );

  // Price trend per SKU from PO lines (chronological by PO date, order id, line id).
  const trendMap = new Map<
    string,
    { sku: string; productName: string; entries: VendorPriceTrendEntry[] }
  >();
  for (const order of orders) {
    if (order.state === "cancelled") continue;
    for (const line of order.lines) {
      const key = line.sku.toUpperCase();
      const entry = trendMap.get(key) ?? {
        sku: line.sku,
        productName: line.productName,
        entries: [],
      };
      entry.entries.push({
        orderId: order.orderId,
        orderNumber: order.number,
        date: order.purchaseDate,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        unitPriceMinor: line.unitPriceMinor,
      });
      trendMap.set(key, entry);
    }
  }
  const priceTrend: VendorPriceTrend[] = [...trendMap.values()]
    .map((entry) => {
      const entries = entry.entries
        .slice()
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            a.orderId - b.orderId ||
            a.unitPriceMinor - b.unitPriceMinor,
        );
      const totalQty = entries.reduce((sum, item) => sum + item.quantity, 0);
      const averageUnitPriceMinor =
        totalQty > 0
          ? Math.round(
              entries.reduce((sum, item) => sum + item.unitPriceMinor * item.quantity, 0) /
                totalQty,
            )
          : entries[entries.length - 1]?.unitPriceMinor ?? 0;
      const latest = entries[entries.length - 1];
      const previous = entries.length >= 2 ? entries[entries.length - 2] : null;
      const changeBps =
        latest && previous && previous.unitPriceMinor > 0
          ? Math.round(
              ((latest.unitPriceMinor - previous.unitPriceMinor) /
                previous.unitPriceMinor) *
                10000,
            )
          : null;
      const direction: VendorPriceTrend["direction"] =
        changeBps === null || changeBps === 0 ? "flat" : changeBps > 0 ? "up" : "down";
      return {
        sku: entry.sku,
        productName: entry.productName,
        entries,
        latestUnitPriceMinor: latest?.unitPriceMinor ?? 0,
        averageUnitPriceMinor,
        changeBps,
        direction,
      };
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));

  const flags: string[] = [];
  if (rejectionRateBps >= 500 && rejectedQty > 0) flags.push("high_rejection_rate");
  if (late > 0) flags.push("late_deliveries");
  if (payLate > 0) flags.push("late_payments");
  if (priceTrend.some((trend) => (trend.changeBps ?? 0) > 500)) flags.push("price_increasing");
  if (totalOutstanding > 0) flags.push("open_bills");

  const receiptDelayAvg = average(receiptDelays);
  const leadTimeAvg = average(leadTimes);
  const payDelayAvg = average(payDelays);
  return {
    supplierCode: code,
    supplierName: input.supplierName,
    asOf,
    defaultLeadDays: leadDays,
    orders: {
      total: orders.length,
      received: receivedOrders,
      open: openOrders,
      byState,
      totalValueMinor: orders.reduce((sum, order) => sum + Math.round(order.totalMinor), 0),
    },
    receipts: {
      grnCount: grns.length,
      receivedQty: round2(receivedQty),
      acceptedQty: round2(acceptedQty),
      rejectedQty: round2(rejectedQty),
      rejectionRateBps,
      onTimeCount: onTime,
      lateCount: late,
      onTimeRateBps: rateBps(onTime, assessedReceipts),
      averageReceiptDelayDays: receiptDelayAvg === null ? null : round2(receiptDelayAvg),
      averageLeadTimeDays: leadTimeAvg === null ? null : round2(leadTimeAvg),
    },
    bills: {
      count: bills.length,
      totalMinor: totalBilled,
      paidMinor: totalPaid,
      outstandingMinor: totalOutstanding,
      openCount: bills.filter((bill) => bill.amountToPayMinor > 0).length,
    },
    payments: {
      paidCount: paidInvoicePayments.length,
      paidTotalMinor: paidInvoicePayments.reduce(
        (sum, payment) => sum + Math.round(payment.amountMinor),
        0,
      ),
      onTimeCount: payOnTime,
      lateCount: payLate,
      onTimeRateBps: rateBps(payOnTime, payOnTime + payLate),
      averageDelayDays: payDelayAvg === null ? null : round2(payDelayAvg),
      advanceCount: paidAdvances.length,
      advanceTotalMinor: paidAdvances.reduce(
        (sum, payment) => sum + Math.round(payment.amountMinor),
        0,
      ),
    },
    priceTrend,
    flags,
  };
}

/** Group inputs by supplier code and build every scorecard (sorted by code). */
export function buildVendorScorecards(
  inputs: readonly VendorScorecardInput[],
): VendorScorecard[] {
  return inputs
    .map((input) => buildVendorScorecard(input))
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
}
