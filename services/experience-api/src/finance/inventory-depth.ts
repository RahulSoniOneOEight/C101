/**
 * Phase 2.2 / 2.3 / 2.5 / 2.6 — inventory depth pure logic:
 *  - batch / serial registry validation and expiry status,
 *  - landed cost charge validation and allocation (value / quantity / weight, largest remainder),
 *  - stock count cycle input validation and variance report with valuation impact,
 *  - barcode scan payload parsing (SKU or SKU|quantity).
 */

export type DepthResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,79}$/;
const SUPPLIER_PATTERN = /^[A-Za-z0-9._/-]{2,60}$/;
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,59}$/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function parseQty(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = roundQty(number);
  if (Math.abs(number - rounded) > 1e-6) return null;
  return rounded;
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

// ---------------------------------------------------------------------------
// 2.2 Batch / expiry / serial
// ---------------------------------------------------------------------------

export type BatchKind = "batch" | "serial";

export interface BatchInput {
  sku: string;
  batchCode: string | null;
  kind: BatchKind;
  mfgDate: string | null;
  expiryDate: string | null;
  quantity: number;
  supplierCode: string | null;
  grnNumber: string | null;
  notes: string | null;
}

export function validateBatchInput(input: unknown): DepthResult<BatchInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const sku = text(raw.sku);
  if (!SKU_PATTERN.test(sku)) errors.push("sku is required (valid SKU code).");
  const kindRaw = (text(raw.kind) || "batch").toLowerCase();
  const kind: BatchKind | null = kindRaw === "batch" || kindRaw === "serial" ? (kindRaw as BatchKind) : null;
  if (!kind) errors.push("kind must be batch or serial.");
  const batchCodeRaw = text(raw.batch_code);
  if (batchCodeRaw && !CODE_PATTERN.test(batchCodeRaw)) {
    errors.push("batch_code must be 2-60 characters (letters, digits, . _ / -).");
  }
  const quantity = parseQty(raw.quantity);
  if (quantity === null || quantity <= 0) {
    errors.push("quantity must be a positive number (up to 3 decimals).");
  } else if (kind === "serial" && quantity !== 1) {
    errors.push("serial-tracked items must have quantity 1.");
  }
  const mfgDate = raw.mfg_date ? validDate(raw.mfg_date) : null;
  if (raw.mfg_date && !mfgDate) errors.push("mfg_date must be a valid YYYY-MM-DD date.");
  const expiryDate = raw.expiry_date ? validDate(raw.expiry_date) : null;
  if (raw.expiry_date && !expiryDate) errors.push("expiry_date must be a valid YYYY-MM-DD date.");
  if (mfgDate && expiryDate && expiryDate < mfgDate) {
    errors.push("expiry_date cannot be before mfg_date.");
  }
  const supplierCode = text(raw.supplier_code) || null;
  if (supplierCode && !SUPPLIER_PATTERN.test(supplierCode)) {
    errors.push("supplier_code must be a valid supplier code.");
  }
  const grnNumber = text(raw.grn_number) || null;
  if (grnNumber && grnNumber.length > 60) errors.push("grn_number must be at most 60 characters.");
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 500) errors.push("notes must be at most 500 characters.");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      sku,
      batchCode: batchCodeRaw || null,
      kind: kind!,
      mfgDate,
      expiryDate,
      quantity: quantity!,
      supplierCode,
      grnNumber,
      notes,
    },
  };
}

export type BatchExpiryStatus = "expired" | "expiring_soon" | "ok" | "no_expiry";

export function batchExpiryStatus(
  expiryDate: string | null | undefined,
  asOf: string,
  warnDays = 30,
): { status: BatchExpiryStatus; daysToExpiry: number | null } {
  const expiry = expiryDate ? validDate(expiryDate) : null;
  const today = validDate(asOf);
  if (!expiry || !today) return { status: "no_expiry", daysToExpiry: null };
  const daysToExpiry = dayDiff(today, expiry);
  if (daysToExpiry < 0) return { status: "expired", daysToExpiry };
  if (daysToExpiry <= warnDays) return { status: "expiring_soon", daysToExpiry };
  return { status: "ok", daysToExpiry };
}

// ---------------------------------------------------------------------------
// 2.3 Landed cost allocation
// ---------------------------------------------------------------------------

export type LandedAllocation = "value" | "quantity" | "weight";

export interface LandedChargeInput {
  name: string;
  amountMinor: number;
  allocation: LandedAllocation;
}

export interface LandedCostLineInput {
  sku: string;
  quantity: number;
  baseUnitPriceMinor: number;
  weightPerUnit?: number | null;
}

export interface LandedCostChargeLineAllocation {
  sku: string;
  amountMinor: number;
}

export interface LandedCostChargeResult extends LandedChargeInput {
  allocations: LandedCostChargeLineAllocation[];
}

export interface LandedCostLineResult {
  sku: string;
  quantity: number;
  baseUnitPriceMinor: number;
  baseValueMinor: number;
  weightPerUnit: number;
  weightTotal: number;
  allocatedMinor: number;
  landedValueMinor: number;
  landedUnitCostMinor: number;
}

export interface LandedCostResult {
  charges: LandedCostChargeResult[];
  lines: LandedCostLineResult[];
  totals: {
    baseValueMinor: number;
    chargesTotalMinor: number;
    allocatedMinor: number;
    landedValueMinor: number;
    lineCount: number;
  };
}

export interface LandedCostInput {
  charges: LandedChargeInput[];
  lines: LandedCostLineInput[];
  weights?: Record<string, number>;
}

export function validateLandedCostInput(
  input: unknown,
  lines: readonly LandedCostLineInput[],
): DepthResult<LandedCostInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  if (!lines.length) errors.push("Landed cost requires at least one received line.");
  for (const line of lines) {
    if (!line.sku || !Number.isFinite(line.quantity) || line.quantity <= 0) {
      errors.push("Landed cost lines need a sku and positive received quantity.");
    }
  }
  const rawCharges = Array.isArray(raw.charges) ? (raw.charges as Array<Record<string, unknown>>) : [];
  if (!rawCharges.length) errors.push("At least one charge is required.");
  const charges: LandedChargeInput[] = [];
  rawCharges.forEach((charge, index) => {
    const label = `Charge ${index + 1}`;
    if (!charge || typeof charge !== "object") {
      errors.push(`${label}: must be an object.`);
      return;
    }
    const name = text(charge.name);
    if (!name) errors.push(`${label}: name is required.`);
    if (name.length > 120) errors.push(`${label}: name must be at most 120 characters.`);
    const amountMinor = Number(charge.amount_minor);
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      errors.push(`${label}: amount_minor must be a positive integer (paise).`);
    }
    const allocationRaw = (text(charge.allocation) || "value").toLowerCase();
    const allocation =
      allocationRaw === "value" || allocationRaw === "quantity" || allocationRaw === "weight"
        ? (allocationRaw as LandedAllocation)
        : null;
    if (!allocation) errors.push(`${label}: allocation must be value, quantity or weight.`);
    if (name && Number.isInteger(amountMinor) && amountMinor > 0 && allocation) {
      charges.push({ name, amountMinor, allocation });
    }
  });
  const weights: Record<string, number> = {};
  if (raw.weights && typeof raw.weights === "object") {
    for (const [sku, value] of Object.entries(raw.weights as Record<string, unknown>)) {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) {
        errors.push(`weights.${sku}: must be a positive number.`);
      } else {
        weights[sku] = number;
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { charges, lines: [...lines], weights } };
}

/**
 * Allocate each charge across lines by the chosen basis (base value, quantity, or weight)
 * using largest-remainder rounding so allocated paise always sum exactly to the charge.
 */
export function allocateLandedCost(input: LandedCostInput): LandedCostResult {
  const lines = input.lines.map((line) => {
    const quantity = roundQty(line.quantity);
    const baseUnitPriceMinor = Math.round(line.baseUnitPriceMinor);
    const weightPerUnit = Number(
      input.weights?.[line.sku] ?? line.weightPerUnit ?? 1,
    );
    return {
      sku: line.sku,
      quantity,
      baseUnitPriceMinor,
      baseValueMinor: Math.round(quantity * baseUnitPriceMinor),
      weightPerUnit: Number.isFinite(weightPerUnit) && weightPerUnit > 0 ? weightPerUnit : 1,
      weightTotal: roundQty(quantity * (Number.isFinite(weightPerUnit) && weightPerUnit > 0 ? weightPerUnit : 1)),
      allocatedMinor: 0,
    };
  });
  const chargeResults: LandedCostChargeResult[] = [];
  for (const charge of input.charges) {
    const bases = lines.map((line) => {
      if (charge.allocation === "quantity") return line.quantity;
      if (charge.allocation === "weight") return line.weightTotal;
      return line.baseValueMinor;
    });
    const totalBasis = bases.reduce((sum, value) => sum + value, 0);
    const effectiveBases =
      totalBasis > 0 ? bases : lines.map(() => 1);
    const effectiveTotal = totalBasis > 0 ? totalBasis : lines.length;
    const floors = effectiveBases.map((basis) =>
      Math.floor((charge.amountMinor * basis) / effectiveTotal),
    );
    let remainder = charge.amountMinor - floors.reduce((sum, value) => sum + value, 0);
    const order = effectiveBases
      .map((basis, index) => ({
        index,
        fraction: (charge.amountMinor * basis) % effectiveTotal,
      }))
      .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (let i = 0; i < order.length && remainder > 0; i += 1, remainder -= 1) {
      floors[order[i].index] += 1;
    }
    lines.forEach((line, index) => {
      line.allocatedMinor += floors[index];
    });
    chargeResults.push({
      ...charge,
      allocations: lines.map((line, index) => ({
        sku: line.sku,
        amountMinor: floors[index],
      })),
    });
  }
  const resultLines: LandedCostLineResult[] = lines.map((line) => ({
    ...line,
    landedValueMinor: line.baseValueMinor + line.allocatedMinor,
    landedUnitCostMinor: Math.round(
      (line.baseValueMinor + line.allocatedMinor) / line.quantity,
    ),
  }));
  const baseValueMinor = resultLines.reduce((sum, line) => sum + line.baseValueMinor, 0);
  const chargesTotalMinor = chargeResults.reduce((sum, charge) => sum + charge.amountMinor, 0);
  const allocatedMinor = resultLines.reduce((sum, line) => sum + line.allocatedMinor, 0);
  return {
    charges: chargeResults,
    lines: resultLines,
    totals: {
      baseValueMinor,
      chargesTotalMinor,
      allocatedMinor,
      landedValueMinor: baseValueMinor + allocatedMinor,
      lineCount: resultLines.length,
    },
  };
}

// ---------------------------------------------------------------------------
// 2.5 Stock count cycles / variance
// ---------------------------------------------------------------------------

export interface CycleCountEntryInput {
  sku: string;
  countedQty: number;
}

export function validateCycleCountInput(input: unknown): DepthResult<{ lines: CycleCountEntryInput[] }> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];
  if (!rawLines.length) errors.push("At least one count line is required.");
  const seen = new Set<string>();
  const lines: CycleCountEntryInput[] = [];
  rawLines.forEach((line, index) => {
    const label = `Line ${index + 1}`;
    if (!line || typeof line !== "object") {
      errors.push(`${label}: must be an object.`);
      return;
    }
    const sku = text(line.sku);
    if (!SKU_PATTERN.test(sku)) {
      errors.push(`${label}: sku is required.`);
      return;
    }
    if (seen.has(sku.toUpperCase())) {
      errors.push(`${label}: duplicate SKU ${sku}.`);
      return;
    }
    seen.add(sku.toUpperCase());
    const countedQty = parseQty(line.counted_qty);
    if (countedQty === null || countedQty < 0) {
      errors.push(`${label} (${sku}): counted_qty must be a non-negative number (up to 3 decimals).`);
      return;
    }
    lines.push({ sku, countedQty });
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { lines } };
}

export interface CycleVarianceLineInput {
  sku: string;
  systemQty: number;
  countedQty: number | null;
  unitCostMinor: number;
}

export interface CycleVarianceLineResult {
  sku: string;
  systemQty: number;
  countedQty: number | null;
  varianceQty: number | null;
  unitCostMinor: number;
  varianceValueMinor: number | null;
}

export interface CycleVarianceReport {
  lines: CycleVarianceLineResult[];
  totals: {
    lineCount: number;
    countedCount: number;
    uncountedCount: number;
    systemQty: number;
    countedQty: number;
    varianceQty: number;
    increases: number;
    decreases: number;
    varianceValueMinor: number;
    absoluteVarianceValueMinor: number;
  };
}

export function buildCycleVariance(lines: readonly CycleVarianceLineInput[]): CycleVarianceReport {
  const resultLines: CycleVarianceLineResult[] = lines.map((line) => {
    const systemQty = roundQty(line.systemQty);
    const unitCostMinor = Math.round(line.unitCostMinor);
    if (line.countedQty === null || line.countedQty === undefined) {
      return { sku: line.sku, systemQty, countedQty: null, varianceQty: null, unitCostMinor, varianceValueMinor: null };
    }
    const countedQty = roundQty(line.countedQty);
    const varianceQty = roundQty(countedQty - systemQty);
    return {
      sku: line.sku,
      systemQty,
      countedQty,
      varianceQty,
      unitCostMinor,
      varianceValueMinor: Math.round(varianceQty * unitCostMinor),
    };
  });
  const counted = resultLines.filter((line) => line.varianceQty !== null);
  let varianceValueMinor = 0;
  let absoluteVarianceValueMinor = 0;
  let varianceQty = 0;
  let increases = 0;
  let decreases = 0;
  for (const line of counted) {
    varianceQty = roundQty(varianceQty + (line.varianceQty ?? 0));
    varianceValueMinor += line.varianceValueMinor ?? 0;
    absoluteVarianceValueMinor += Math.abs(line.varianceValueMinor ?? 0);
    if ((line.varianceQty ?? 0) > 0) increases += 1;
    if ((line.varianceQty ?? 0) < 0) decreases += 1;
  }
  return {
    lines: resultLines,
    totals: {
      lineCount: resultLines.length,
      countedCount: counted.length,
      uncountedCount: resultLines.length - counted.length,
      systemQty: roundQty(resultLines.reduce((sum, line) => sum + line.systemQty, 0)),
      countedQty: roundQty(
        counted.reduce((sum, line) => sum + (line.countedQty ?? 0), 0),
      ),
      varianceQty,
      increases,
      decreases,
      varianceValueMinor,
      absoluteVarianceValueMinor,
    },
  };
}

// ---------------------------------------------------------------------------
// 2.6 Barcode scan parsing
// ---------------------------------------------------------------------------

export interface ParsedSkuBarcode {
  raw: string;
  sku: string;
  quantity: number;
  format: "sku" | "sku_qty";
}

export function parseSkuBarcode(rawInput: unknown): DepthResult<ParsedSkuBarcode> {
  const raw = text(rawInput);
  if (!raw) return { ok: false, errors: ["barcode is required."] };
  const separatorIndex = Math.max(raw.lastIndexOf("|"), raw.lastIndexOf("*"));
  if (separatorIndex > 0) {
    const sku = raw.slice(0, separatorIndex).trim();
    const qtyRaw = raw.slice(separatorIndex + 1).trim();
    const errors: string[] = [];
    if (!SKU_PATTERN.test(sku)) errors.push("barcode SKU part is not a valid SKU.");
    const quantity = parseQty(qtyRaw);
    if (quantity === null || quantity <= 0) {
      errors.push("barcode quantity part must be a positive number (up to 3 decimals).");
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, value: { raw, sku, quantity: quantity!, format: "sku_qty" } };
  }
  if (!SKU_PATTERN.test(raw)) {
    return { ok: false, errors: ["barcode is not a valid SKU (use SKU or SKU|quantity)."] };
  }
  return { ok: true, value: { raw, sku: raw, quantity: 1, format: "sku" } };
}
