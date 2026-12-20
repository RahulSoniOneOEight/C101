export type PickupCoverageSource =
  | "exact"
  | "sku_default"
  | "pincode_default"
  | "seller_default";

export type CoverageRow = Record<string, unknown>;

export type PickupCoverageIndex = {
  /** (SKU upper | customer pincode) -> coverage row. */
  exact: Map<string, CoverageRow>;
  /** SKU upper -> SKU default row (customer_pincode NULL). */
  skuDefault: Map<string, CoverageRow>;
  /** customer pincode -> seller pincode default row (sku NULL). */
  pincodeDefault: Map<string, CoverageRow>;
  /** seller global default row (sku NULL, customer_pincode NULL). */
  sellerDefault: CoverageRow | null;
};

function rowText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function buildPickupCoverageIndex(
  rows: CoverageRow[],
): PickupCoverageIndex {
  const exact = new Map<string, CoverageRow>();
  const skuDefault = new Map<string, CoverageRow>();
  const pincodeDefault = new Map<string, CoverageRow>();
  let sellerDefault: CoverageRow | null = null;
  for (const raw of rows) {
    const sku = rowText(raw.sku)?.toUpperCase() ?? null;
    const customerPincode = rowText(raw.customer_pincode);
    if (sku && customerPincode) {
      exact.set(`${sku}|${customerPincode}`, raw);
    } else if (sku && !customerPincode) {
      skuDefault.set(sku, raw);
    } else if (!sku && customerPincode) {
      pincodeDefault.set(customerPincode, raw);
    } else if (!sku && !customerPincode) {
      sellerDefault = raw;
    }
  }
  return { exact, skuDefault, pincodeDefault, sellerDefault };
}

/**
 * Pickup coverage precedence for one cart line:
 * 1. SKU + buyer pincode (explicit route)
 * 2. seller + buyer pincode (seller pincode default)
 * 3. SKU default (sku set, customer_pincode NULL)
 * 4. seller default (sku NULL, customer_pincode NULL)
 *
 * The first existing row wins even when inactive, so an explicit inactive rule
 * blocks fallback to a lower-priority route.
 */
export function pickPickupCoverageRow(
  index: PickupCoverageIndex,
  input: { sku: string | null; customerPincode: string },
): { row: CoverageRow; source: PickupCoverageSource } | null {
  const sku = input.sku?.trim().toUpperCase() ?? "";
  if (sku) {
    const exactRow = index.exact.get(`${sku}|${input.customerPincode}`);
    if (exactRow) return { row: exactRow, source: "exact" };
  }
  const pincodeRow = index.pincodeDefault.get(input.customerPincode);
  if (pincodeRow) return { row: pincodeRow, source: "pincode_default" };
  if (sku) {
    const skuDefaultRow = index.skuDefault.get(sku);
    if (skuDefaultRow) return { row: skuDefaultRow, source: "sku_default" };
  }
  if (index.sellerDefault) {
    return { row: index.sellerDefault, source: "seller_default" };
  }
  return null;
}
