/**
 * Phase 3.2 / 3.3 — Goods Receipt Note planning and PO ↔ GRN ↔ vendor bill 3-way match.
 *
 * Pure logic (no I/O): quantities are rounded to 3 decimals, prices/values are integer minor
 * units (paise). GRN accepted quantities drive the physical Tryton receipt; rejected quantities
 * are recorded (with a reason) and excluded from stock, leaving the PO open for replacement.
 */

export interface PoLineContext {
  lineId: number;
  sku: string;
  productName: string;
  orderedQty: number;
  unit: string;
  unitPrice: string;
  unitPriceMinor: number;
  previouslyAcceptedQty: number;
}

export interface GrnLinePlan {
  purchaseLineId: number;
  sku: string;
  productName: string;
  orderedQty: number;
  previouslyAcceptedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  rejectionReason: string | null;
  cumulativeAcceptedQty: number;
  remainingAfterQty: number;
  unit: string;
  unitPrice: string;
  unitPriceMinor: number;
  overReceived: boolean;
  acceptedValueMinor: number;
  rejectedValueMinor: number;
  replacementDueQty: number;
}

export interface GrnPlan {
  date: string;
  notes: string | null;
  tolerancePercent: number;
  lines: GrnLinePlan[];
  totals: {
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    acceptedValueMinor: number;
    rejectedValueMinor: number;
  };
  fullyReceived: boolean;
  partial: boolean;
  overReceipt: boolean;
}

export type GrnPlanResult =
  | { ok: true; plan: GrnPlan }
  | { ok: false; errors: string[] };

export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validDate(value: unknown): string | null {
  const date = cleanText(value);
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

function parseQty(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = roundQty(number);
  if (Math.abs(number - rounded) > 1e-6) return null;
  return rounded;
}

interface RawGrnLine {
  purchase_line_id?: unknown;
  sku?: unknown;
  received_qty?: unknown;
  rejected_qty?: unknown;
  rejection_reason?: unknown;
}

/**
 * Validate and plan a GRN against the purchase order lines. Rejects unknown/duplicate lines,
 * bad quantities, rejections without a reason and over-receipt beyond `tolerance_percent`.
 */
export function buildGrnPlan(
  request: unknown,
  poLines: readonly PoLineContext[],
  defaultDate?: string,
): GrnPlanResult {
  if (!request || typeof request !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = request as Record<string, unknown>;
  const errors: string[] = [];
  const date = validDate(raw.date ?? defaultDate ?? new Date().toISOString().slice(0, 10));
  if (!date) errors.push("date must be a valid YYYY-MM-DD date.");
  const notesRaw = cleanText(raw.notes);
  if (notesRaw.length > 500) errors.push("notes must be at most 500 characters.");
  const toleranceRaw =
    raw.tolerance_percent === undefined || raw.tolerance_percent === null || raw.tolerance_percent === ""
      ? 0
      : Number(raw.tolerance_percent);
  if (!Number.isFinite(toleranceRaw) || toleranceRaw < 0 || toleranceRaw > 100) {
    errors.push("tolerance_percent must be between 0 and 100.");
  }
  const tolerance = Number.isFinite(toleranceRaw) ? toleranceRaw : 0;

  const rawLines = Array.isArray(raw.lines) ? (raw.lines as RawGrnLine[]) : [];
  if (!rawLines.length) errors.push("At least one GRN line is required.");

  const byLineId = new Map(poLines.map((line) => [line.lineId, line]));
  const bySku = new Map(poLines.map((line) => [line.sku.trim().toUpperCase(), line]));
  const seen = new Set<number>();
  const planned: GrnLinePlan[] = [];

  rawLines.forEach((rawLine, index) => {
    const label = `Line ${index + 1}`;
    if (!rawLine || typeof rawLine !== "object") {
      errors.push(`${label}: must be an object.`);
      return;
    }
    let poLine: PoLineContext | undefined;
    const lineIdRaw = rawLine.purchase_line_id;
    if (lineIdRaw !== undefined && lineIdRaw !== null && lineIdRaw !== "") {
      const lineId = Number(lineIdRaw);
      if (!Number.isInteger(lineId)) {
        errors.push(`${label}: purchase_line_id must be an integer.`);
        return;
      }
      poLine = byLineId.get(lineId);
      if (!poLine) {
        errors.push(`${label}: unknown purchase line ${lineId}.`);
        return;
      }
    } else {
      const sku = cleanText(rawLine.sku);
      if (!sku) {
        errors.push(`${label}: purchase_line_id or sku is required.`);
        return;
      }
      poLine = bySku.get(sku.toUpperCase());
      if (!poLine) {
        errors.push(`${label}: unknown SKU ${sku}.`);
        return;
      }
    }
    if (seen.has(poLine.lineId)) {
      errors.push(`${label}: duplicate line for ${poLine.sku} (combine quantities into one line).`);
      return;
    }
    seen.add(poLine.lineId);

    const receivedQty = parseQty(rawLine.received_qty);
    if (receivedQty === null || receivedQty <= 0) {
      errors.push(`${label} (${poLine.sku}): received_qty must be a positive number (up to 3 decimals).`);
      return;
    }
    const rejectedRaw = rawLine.rejected_qty;
    const rejectedQty =
      rejectedRaw === undefined || rejectedRaw === null || rejectedRaw === ""
        ? 0
        : parseQty(rejectedRaw);
    if (rejectedQty === null || rejectedQty < 0) {
      errors.push(`${label} (${poLine.sku}): rejected_qty must be a non-negative number.`);
      return;
    }
    if (rejectedQty > receivedQty + 1e-9) {
      errors.push(`${label} (${poLine.sku}): rejected_qty (${rejectedQty}) cannot exceed received_qty (${receivedQty}).`);
      return;
    }
    const rejectionReason = cleanText(rawLine.rejection_reason);
    if (rejectedQty > 0 && !rejectionReason) {
      errors.push(`${label} (${poLine.sku}): rejection_reason is required when rejected_qty > 0.`);
      return;
    }
    const acceptedQty = roundQty(receivedQty - rejectedQty);
    const previous = roundQty(Math.max(0, poLine.previouslyAcceptedQty));
    const allowedCumulative = roundQty(poLine.orderedQty * (1 + tolerance / 100));
    const cumulative = roundQty(previous + acceptedQty);
    if (acceptedQty > 0 && cumulative > allowedCumulative + 1e-9) {
      errors.push(
        `${label} (${poLine.sku}): accepted cumulative ${cumulative} exceeds ordered ${poLine.orderedQty} + ${tolerance}% tolerance (max ${allowedCumulative}; previously accepted ${previous}).`,
      );
      return;
    }
    const overReceived = cumulative > poLine.orderedQty + 1e-9;
    const remainingAfterQty = roundQty(Math.max(0, poLine.orderedQty - cumulative));
    planned.push({
      purchaseLineId: poLine.lineId,
      sku: poLine.sku,
      productName: poLine.productName,
      orderedQty: poLine.orderedQty,
      previouslyAcceptedQty: previous,
      receivedQty,
      acceptedQty,
      rejectedQty: roundQty(rejectedQty),
      rejectionReason: rejectedQty > 0 ? rejectionReason : null,
      cumulativeAcceptedQty: cumulative,
      remainingAfterQty,
      unit: poLine.unit,
      unitPrice: poLine.unitPrice,
      unitPriceMinor: poLine.unitPriceMinor,
      overReceived,
      acceptedValueMinor: Math.round(acceptedQty * poLine.unitPriceMinor),
      rejectedValueMinor: Math.round(rejectedQty * poLine.unitPriceMinor),
      replacementDueQty: rejectedQty > 0 ? roundQty(rejectedQty) : 0,
    });
  });

  if (errors.length) return { ok: false, errors };
  planned.sort((a, b) => a.purchaseLineId - b.purchaseLineId);

  const acceptedByLine = new Map(planned.map((line) => [line.purchaseLineId, line.cumulativeAcceptedQty]));
  const fullyReceived = poLines
    .filter((line) => line.orderedQty > 0)
    .every((line) => (acceptedByLine.get(line.lineId) ?? roundQty(Math.max(0, line.previouslyAcceptedQty))) >= line.orderedQty - 1e-9);
  const totals = planned.reduce(
    (sum, line) => ({
      receivedQty: roundQty(sum.receivedQty + line.receivedQty),
      acceptedQty: roundQty(sum.acceptedQty + line.acceptedQty),
      rejectedQty: roundQty(sum.rejectedQty + line.rejectedQty),
      acceptedValueMinor: sum.acceptedValueMinor + line.acceptedValueMinor,
      rejectedValueMinor: sum.rejectedValueMinor + line.rejectedValueMinor,
    }),
    { receivedQty: 0, acceptedQty: 0, rejectedQty: 0, acceptedValueMinor: 0, rejectedValueMinor: 0 },
  );
  return {
    ok: true,
    plan: {
      date: date!,
      notes: notesRaw || null,
      tolerancePercent: tolerance,
      lines: planned,
      totals,
      fullyReceived,
      partial: !fullyReceived,
      overReceipt: planned.some((line) => line.overReceived),
    },
  };
}

// ---------------------------------------------------------------------------
// 3-way match: PO ↔ GRN ↔ vendor bill
// ---------------------------------------------------------------------------

export interface ThreeWayPoLine {
  lineId: number;
  sku: string;
  productName: string;
  orderedQty: number;
  /** Accepted quantity from posted GRNs (falls back to Tryton done moves). */
  acceptedQty: number;
  unitPriceMinor: number;
  unit: string;
}

export interface ThreeWayBillLine {
  invoiceLineId?: number;
  purchaseLineId?: number | null;
  sku?: string | null;
  productName?: string | null;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

export interface ThreeWayBill {
  invoiceId: number;
  number: string | null;
  state: string;
  totalMinor: number;
  untaxedMinor: number;
  lines: ThreeWayBillLine[];
}

export interface ThreeWayMatchInput {
  purchaseId: number;
  purchaseNumber: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  poState: string;
  shipmentState: string;
  invoiceState: string;
  poLines: readonly ThreeWayPoLine[];
  bill: ThreeWayBill | null;
  qtyTolerancePercent?: number;
  priceTolerancePercent?: number;
}

export type ThreeWayFlag =
  | "matched"
  | "over_billed"
  | "exceeds_ordered"
  | "missing_grn"
  | "price_mismatch"
  | "unmatched_bill_line"
  | "partial_receipt"
  | "pending_bill"
  | "over_received";

export interface ThreeWayMatchLine {
  purchaseLineId: number | null;
  sku: string | null;
  productName: string;
  orderedQty: number;
  acceptedQty: number;
  billedQty: number;
  pendingToReceiveQty: number;
  unbilledAcceptedQty: number;
  overBilledQty: number;
  poUnitPriceMinor: number | null;
  billUnitPriceMinor: number | null;
  flags: ThreeWayFlag[];
}

export interface ThreeWayMismatch {
  code: ThreeWayFlag;
  message: string;
  purchaseLineId: number | null;
  sku: string | null;
}

export interface ThreeWayMatchResult {
  purchaseId: number;
  purchaseNumber: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  status: "matched" | "mismatch" | "not_billed";
  blocking: boolean;
  bill: { invoiceId: number; number: string | null; state: string; totalMinor: number; untaxedMinor: number } | null;
  lines: ThreeWayMatchLine[];
  mismatches: ThreeWayMismatch[];
  totals: {
    orderedQty: number;
    acceptedQty: number;
    billedQty: number;
    acceptedValueMinor: number;
    billedValueMinor: number;
  };
  tolerance: { qtyTolerancePercent: number; priceTolerancePercent: number };
}

function toleranceValue(raw: unknown): number {
  const value = Number(raw ?? 0);
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : 0;
}

/**
 * Compare the purchase order, GRN accepted quantities and vendor bill lines. Any mismatch
 * (missing GRN, over-billing, billing beyond PO + tolerance, price mismatch, unmatched bill
 * line) is blocking; partial receipt and pending billing are informational flags only.
 */
export function buildThreeWayMatch(input: ThreeWayMatchInput): ThreeWayMatchResult {
  const qtyTol = toleranceValue(input.qtyTolerancePercent);
  const priceTol = toleranceValue(input.priceTolerancePercent);
  const poById = new Map(input.poLines.map((line) => [line.lineId, line]));
  const poBySku = new Map(input.poLines.map((line) => [line.sku.trim().toUpperCase(), line]));
  const mismatches: ThreeWayMismatch[] = [];
  const addMismatch = (mismatch: ThreeWayMismatch) => {
    if (
      !mismatches.some(
        (existing) =>
          existing.code === mismatch.code &&
          existing.purchaseLineId === mismatch.purchaseLineId &&
          existing.sku === mismatch.sku,
      )
    ) {
      mismatches.push(mismatch);
    }
  };

  const bill = input.bill;
  const billLines = bill?.lines ?? [];
  if (!bill || billLines.length === 0) {
    addMismatch({
      code: "pending_bill",
      message: "No vendor bill lines found for this purchase order.",
      purchaseLineId: null,
      sku: null,
    });
  }

  interface AggregatedBill {
    qty: number;
    amountMinor: number;
    lines: ThreeWayBillLine[];
  }
  const billedByPoLine = new Map<number, AggregatedBill>();
  const unmatched: ThreeWayBillLine[] = [];

  for (const billLine of billLines) {
    let poLine: ThreeWayPoLine | undefined;
    if (billLine.purchaseLineId !== undefined && billLine.purchaseLineId !== null) {
      poLine = poById.get(billLine.purchaseLineId);
    } else if (billLine.sku) {
      poLine = poBySku.get(billLine.sku.trim().toUpperCase());
    }
    const qty = roundQty(Math.max(0, Number(billLine.quantity) || 0));
    if (!poLine) {
      unmatched.push(billLine);
      addMismatch({
        code: "unmatched_bill_line",
        message: `Bill line ${billLine.sku ?? billLine.productName ?? billLine.invoiceLineId ?? ""} does not match any purchase order line.`,
        purchaseLineId: null,
        sku: billLine.sku ?? null,
      });
      continue;
    }
    const existing = billedByPoLine.get(poLine.lineId) ?? { qty: 0, amountMinor: 0, lines: [] };
    existing.qty = roundQty(existing.qty + qty);
    existing.amountMinor += Math.round(Number(billLine.amountMinor) || 0);
    existing.lines.push(billLine);
    billedByPoLine.set(poLine.lineId, existing);
  }

  const lines: ThreeWayMatchLine[] = [];
  for (const poLine of input.poLines) {
    const orderedQty = roundQty(Math.max(0, poLine.orderedQty));
    const acceptedQty = roundQty(Math.max(0, poLine.acceptedQty));
    const billAgg = billedByPoLine.get(poLine.lineId);
    const billedQty = roundQty(billAgg?.qty ?? 0);
    const acceptedWithTol = acceptedQty * (1 + qtyTol / 100);
    const orderedWithTol = orderedQty * (1 + qtyTol / 100);
    const flags: ThreeWayFlag[] = [];

    if (acceptedQty > orderedQty + 1e-9) flags.push("over_received");
    if (acceptedQty < orderedQty - 1e-9) flags.push("partial_receipt");

    const overBilledQty = roundQty(Math.max(0, billedQty - acceptedWithTol));
    if (billedQty > acceptedQty + 1e-9 && billedQty > acceptedWithTol + 1e-9) {
      flags.push("over_billed");
      addMismatch({
        code: "over_billed",
        message: `${poLine.sku}: billed quantity ${billedQty} exceeds GRN accepted quantity ${acceptedQty} (tolerance ${qtyTol}%).`,
        purchaseLineId: poLine.lineId,
        sku: poLine.sku,
      });
    }
    if (billedQty > orderedQty + 1e-9 && billedQty > orderedWithTol + 1e-9) {
      flags.push("exceeds_ordered");
      addMismatch({
        code: "exceeds_ordered",
        message: `${poLine.sku}: billed quantity ${billedQty} exceeds ordered quantity ${orderedQty} (tolerance ${qtyTol}%).`,
        purchaseLineId: poLine.lineId,
        sku: poLine.sku,
      });
    }
    if (billedQty > 0 && acceptedQty <= 1e-9) {
      flags.push("missing_grn");
      addMismatch({
        code: "missing_grn",
        message: `${poLine.sku}: billed quantity ${billedQty} has no accepted GRN quantity.`,
        purchaseLineId: poLine.lineId,
        sku: poLine.sku,
      });
    }
    if (billedQty > 0) {
      for (const billLine of billAgg?.lines ?? []) {
        const billPrice = Number(billLine.unitPriceMinor) || 0;
        const priceDiff = Math.abs(billPrice - poLine.unitPriceMinor);
        if (priceDiff > poLine.unitPriceMinor * (priceTol / 100) + 0.5) {
          flags.push("price_mismatch");
          addMismatch({
            code: "price_mismatch",
            message: `${poLine.sku}: bill unit price ${(billPrice / 100).toFixed(2)} differs from PO price ${(poLine.unitPriceMinor / 100).toFixed(2)} (tolerance ${priceTol}%).`,
            purchaseLineId: poLine.lineId,
            sku: poLine.sku,
          });
        }
      }
    }
    if (acceptedQty > billedQty + 1e-9) flags.push("pending_bill");

    const unbilledAcceptedQty = roundQty(Math.max(0, acceptedQty - billedQty));
    const pendingToReceiveQty = roundQty(Math.max(0, orderedQty - acceptedQty));
    const billLinePrices = (billAgg?.lines ?? []).map((line) => Number(line.unitPriceMinor) || 0);
    lines.push({
      purchaseLineId: poLine.lineId,
      sku: poLine.sku,
      productName: poLine.productName,
      orderedQty,
      acceptedQty,
      billedQty,
      pendingToReceiveQty,
      unbilledAcceptedQty,
      overBilledQty,
      poUnitPriceMinor: poLine.unitPriceMinor,
      billUnitPriceMinor: billLinePrices.length ? billLinePrices[0] : null,
      flags: flags.length ? flags : ["matched"],
    });
  }

  for (const billLine of unmatched) {
    lines.push({
      purchaseLineId: null,
      sku: billLine.sku ?? null,
      productName: billLine.productName ?? billLine.sku ?? "Unmatched bill line",
      orderedQty: 0,
      acceptedQty: 0,
      billedQty: roundQty(Math.max(0, Number(billLine.quantity) || 0)),
      pendingToReceiveQty: 0,
      unbilledAcceptedQty: 0,
      overBilledQty: roundQty(Math.max(0, Number(billLine.quantity) || 0)),
      poUnitPriceMinor: null,
      billUnitPriceMinor: Number(billLine.unitPriceMinor) || 0,
      flags: ["unmatched_bill_line"],
    });
  }

  const acceptedByLine = new Map(input.poLines.map((line) => [line.lineId, line]));
  const totals = lines.reduce(
    (sum, line) => {
      const po = line.purchaseLineId !== null ? acceptedByLine.get(line.purchaseLineId) : undefined;
      return {
        orderedQty: roundQty(sum.orderedQty + line.orderedQty),
        acceptedQty: roundQty(sum.acceptedQty + line.acceptedQty),
        billedQty: roundQty(sum.billedQty + line.billedQty),
        acceptedValueMinor: sum.acceptedValueMinor + Math.round(line.acceptedQty * (po?.unitPriceMinor ?? 0)),
        billedValueMinor: sum.billedValueMinor + (line.purchaseLineId !== null ? (billedByPoLine.get(line.purchaseLineId)?.amountMinor ?? 0) : Math.round(line.billedQty * (line.billUnitPriceMinor ?? 0))),
      };
    },
    { orderedQty: 0, acceptedQty: 0, billedQty: 0, acceptedValueMinor: 0, billedValueMinor: 0 },
  );

  const blocking = mismatches.length > 0;
  const status: ThreeWayMatchResult["status"] =
    !bill || billLines.length === 0 ? "not_billed" : blocking ? "mismatch" : "matched";
  return {
    purchaseId: input.purchaseId,
    purchaseNumber: input.purchaseNumber,
    supplierCode: input.supplierCode,
    supplierName: input.supplierName,
    status,
    blocking,
    bill: bill
      ? {
          invoiceId: bill.invoiceId,
          number: bill.number,
          state: bill.state,
          totalMinor: bill.totalMinor,
          untaxedMinor: bill.untaxedMinor,
        }
      : null,
    lines,
    mismatches,
    totals,
    tolerance: { qtyTolerancePercent: qtyTol, priceTolerancePercent: priceTol },
  };
}
