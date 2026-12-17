/**
 * Phase 2.1 / 2.4 — stock transfers with in-transit state and reorder-level / low-stock logic.
 *
 * Pure validation and planning: transfer create/dispatch/receive/cancel guards and state
 * transitions, reorder-level input validation, low-stock report (on hand + in transit + on
 * order vs reorder point) and draft purchase order suggestions grouped by preferred supplier.
 */

export type TransferStatus = "pending" | "in_transit" | "received" | "cancelled";

export interface StockTransferInput {
  sku: string;
  quantity: number;
  fromLocationId: number;
  toLocationId: number;
  notes: string | null;
}

export type InventoryResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,79}$/;
const SUPPLIER_PATTERN = /^[A-Za-z0-9._/-]{2,60}$/;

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

export function validateStockTransferInput(input: unknown): InventoryResult<StockTransferInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const sku = text(raw.sku);
  if (!SKU_PATTERN.test(sku)) errors.push("sku is required (valid SKU code).");
  const quantity = parseQty(raw.quantity);
  if (quantity === null || quantity <= 0) {
    errors.push("quantity must be a positive number (up to 3 decimals).");
  }
  const fromLocationId = Number(raw.from_location_id);
  if (!Number.isInteger(fromLocationId) || fromLocationId <= 0) {
    errors.push("from_location_id must be a positive integer.");
  }
  const toLocationId = Number(raw.to_location_id);
  if (!Number.isInteger(toLocationId) || toLocationId <= 0) {
    errors.push("to_location_id must be a positive integer.");
  }
  if (
    Number.isInteger(fromLocationId) &&
    Number.isInteger(toLocationId) &&
    fromLocationId === toLocationId
  ) {
    errors.push("from_location_id and to_location_id must be different.");
  }
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 500) errors.push("notes must be at most 500 characters.");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      sku,
      quantity: quantity!,
      fromLocationId,
      toLocationId,
      notes,
    },
  };
}

export function canDispatchTransfer(status: string): boolean {
  return status === "pending";
}

export function canReceiveTransfer(status: string): boolean {
  return status === "in_transit";
}

export function canCancelTransfer(status: string): boolean {
  return status === "pending";
}

/** Validate dispatch against transfer status and stock on hand at the source location. */
export function validateTransferDispatch(input: {
  status: string;
  sku: string;
  quantity: number;
  availableAtFrom: number;
  fromLocationName: string;
}): InventoryResult<{ quantity: number }> {
  const errors: string[] = [];
  if (input.status !== "pending") {
    errors.push(`Transfer is ${input.status}; only pending transfers can be dispatched.`);
  }
  if (input.availableAtFrom + 1e-9 < input.quantity) {
    errors.push(
      `Insufficient stock for ${input.sku} at ${input.fromLocationName}: available ${roundQty(input.availableAtFrom)}, requested ${input.quantity}.`,
    );
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { quantity: input.quantity } };
}

export function validateTransferReceive(input: { status: string }): InventoryResult<true> {
  if (input.status !== "in_transit") {
    return {
      ok: false,
      errors: [`Transfer is ${input.status}; only in-transit transfers can be received.`],
    };
  }
  return { ok: true, value: true };
}

export interface ReorderLevelInput {
  sku: string;
  reorderPoint: number;
  reorderQty: number;
  supplierCode: string | null;
  leadTimeDays: number | null;
  active: boolean;
}

export function validateReorderLevelInput(
  input: unknown,
  skuOverride?: string,
): InventoryResult<ReorderLevelInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const sku = text(skuOverride ?? raw.sku);
  if (!SKU_PATTERN.test(sku)) errors.push("sku is required (valid SKU code).");
  const reorderPoint = parseQty(raw.reorder_point);
  if (reorderPoint === null || reorderPoint <= 0) {
    errors.push("reorder_point must be a positive number (up to 3 decimals).");
  }
  const reorderQty = parseQty(raw.reorder_qty);
  if (reorderQty === null || reorderQty <= 0) {
    errors.push("reorder_qty must be a positive number (up to 3 decimals).");
  }
  let supplierCode: string | null = null;
  if (raw.supplier_code !== undefined && raw.supplier_code !== null && text(raw.supplier_code)) {
    supplierCode = text(raw.supplier_code);
    if (!SUPPLIER_PATTERN.test(supplierCode)) {
      errors.push("supplier_code must be a valid supplier code.");
    }
  }
  let leadTimeDays: number | null = null;
  if (raw.lead_time_days !== undefined && raw.lead_time_days !== null && raw.lead_time_days !== "") {
    const value = Number(raw.lead_time_days);
    if (!Number.isInteger(value) || value < 0 || value > 365) {
      errors.push("lead_time_days must be an integer between 0 and 365.");
    } else {
      leadTimeDays = value;
    }
  }
  const active = raw.active === undefined ? true : raw.active === true;
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      sku,
      reorderPoint: reorderPoint!,
      reorderQty: reorderQty!,
      supplierCode,
      leadTimeDays,
      active,
    },
  };
}

export interface ReorderPolicyRow {
  sku: string;
  reorderPoint: number;
  reorderQty: number;
  supplierCode: string | null;
  leadTimeDays: number | null;
  active: boolean;
}

export interface LowStockRow {
  sku: string;
  productName: string | null;
  onHandQty: number;
  inTransitQty: number;
  onOrderQty: number;
  projectedQty: number;
  reorderPoint: number;
  reorderQty: number;
  shortfallQty: number;
  suggestedOrderQty: number;
  preferredSupplierCode: string | null;
  leadTimeDays: number | null;
  severity: "out" | "critical" | "low";
  lastPurchaseUnitPrice: string | null;
  lastPurchaseUnitPriceMinor: number | null;
}

export interface DraftPoSuggestion {
  supplierCode: string | null;
  skuCount: number;
  lines: Array<{
    sku: string;
    quantity: number;
    estimatedUnitPrice: string | null;
    estimatedUnitPriceMinor: number | null;
    estimatedValueMinor: number | null;
  }>;
  estimatedTotalMinor: number;
}

export interface LowStockReport {
  asOf: string;
  policiesCount: number;
  lowStockCount: number;
  rows: LowStockRow[];
  draftPoSuggestions: DraftPoSuggestion[];
  totals: {
    onHandQty: number;
    inTransitQty: number;
    onOrderQty: number;
    suggestedOrderQty: number;
    estimatedValueMinor: number;
  };
}

export interface LowStockInput {
  policies: readonly ReorderPolicyRow[];
  onHandBySku: ReadonlyMap<string, number> | Record<string, number>;
  inTransitBySku?: ReadonlyMap<string, number> | Record<string, number>;
  onOrderBySku?: ReadonlyMap<string, number> | Record<string, number>;
  productNames?: Record<string, string | null>;
  lastPrices?: Record<string, { unitPrice: string; unitPriceMinor: number }>;
  asOf: string;
}

function lookup(
  source: ReadonlyMap<string, number> | Record<string, number> | undefined,
  sku: string,
): number {
  if (!source) return 0;
  if (source instanceof Map) return Number(source.get(sku) ?? 0);
  return Number((source as Record<string, number>)[sku] ?? 0);
}

/**
 * Build the low-stock report: active policies where on_hand + in_transit + on_order is at or
 * below the reorder point. Suggested order qty = max(reorder_qty, reorder_point − projected).
 */
export function buildLowStockReport(input: LowStockInput): LowStockReport {
  const rows: LowStockRow[] = [];
  const activePolicies = input.policies.filter((policy) => policy.active);
  for (const policy of activePolicies) {
    const onHandQty = roundQty(lookup(input.onHandBySku, policy.sku));
    const inTransitQty = roundQty(lookup(input.inTransitBySku, policy.sku));
    const onOrderQty = roundQty(lookup(input.onOrderBySku, policy.sku));
    const projectedQty = roundQty(onHandQty + inTransitQty + onOrderQty);
    if (projectedQty > policy.reorderPoint + 1e-9) continue;
    const shortfallQty = roundQty(Math.max(0, policy.reorderPoint - projectedQty));
    const suggestedOrderQty = roundQty(Math.max(policy.reorderQty, shortfallQty));
    const severity: LowStockRow["severity"] =
      projectedQty <= 0 ? "out" : projectedQty <= policy.reorderPoint / 2 ? "critical" : "low";
    const lastPrice = input.lastPrices?.[policy.sku] ?? null;
    rows.push({
      sku: policy.sku,
      productName: input.productNames?.[policy.sku] ?? null,
      onHandQty,
      inTransitQty,
      onOrderQty,
      projectedQty,
      reorderPoint: policy.reorderPoint,
      reorderQty: policy.reorderQty,
      shortfallQty,
      suggestedOrderQty,
      preferredSupplierCode: policy.supplierCode,
      leadTimeDays: policy.leadTimeDays,
      severity,
      lastPurchaseUnitPrice: lastPrice?.unitPrice ?? null,
      lastPurchaseUnitPriceMinor: lastPrice?.unitPriceMinor ?? null,
    });
  }
  const severityRank: Record<LowStockRow["severity"], number> = { out: 0, critical: 1, low: 2 };
  rows.sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || a.sku.localeCompare(b.sku),
  );

  const groups = new Map<string, DraftPoSuggestion>();
  for (const row of rows) {
    const key = row.preferredSupplierCode ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        supplierCode: row.preferredSupplierCode,
        skuCount: 0,
        lines: [],
        estimatedTotalMinor: 0,
      };
      groups.set(key, group);
    }
    const estimatedValueMinor =
      row.lastPurchaseUnitPriceMinor !== null
        ? Math.round(row.suggestedOrderQty * row.lastPurchaseUnitPriceMinor)
        : null;
    group.lines.push({
      sku: row.sku,
      quantity: row.suggestedOrderQty,
      estimatedUnitPrice: row.lastPurchaseUnitPrice,
      estimatedUnitPriceMinor: row.lastPurchaseUnitPriceMinor,
      estimatedValueMinor,
    });
    group.skuCount += 1;
    if (estimatedValueMinor !== null) group.estimatedTotalMinor += estimatedValueMinor;
  }
  for (const group of groups.values()) {
    group.lines.sort((a, b) => a.sku.localeCompare(b.sku));
  }
  const draftPoSuggestions = [...groups.values()].sort((a, b) =>
    (a.supplierCode ?? "~").localeCompare(b.supplierCode ?? "~"),
  );

  return {
    asOf: input.asOf,
    policiesCount: activePolicies.length,
    lowStockCount: rows.length,
    rows,
    draftPoSuggestions,
    totals: {
      onHandQty: roundQty(rows.reduce((sum, row) => sum + row.onHandQty, 0)),
      inTransitQty: roundQty(rows.reduce((sum, row) => sum + row.inTransitQty, 0)),
      onOrderQty: roundQty(rows.reduce((sum, row) => sum + row.onOrderQty, 0)),
      suggestedOrderQty: roundQty(rows.reduce((sum, row) => sum + row.suggestedOrderQty, 0)),
      estimatedValueMinor: draftPoSuggestions.reduce(
        (sum, group) => sum + group.estimatedTotalMinor,
        0,
      ),
    },
  };
}
