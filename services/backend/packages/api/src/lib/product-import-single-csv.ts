import type { RoutingImportRow } from "./product-import-routing";

/** Buyer-pincode routing column carried by the single product master CSV. */
export const PRODUCT_PICKUP_ROUTING_COLUMNS = [
  "pickup_service_pincodes",
] as const;

/**
 * Product/commerce cells that make a row a product row rather than a
 * pickup-routing-only repeat for the same seller + SKU. Identity cells
 * (variant_sku, seller), pickup address cells and routing cells are excluded.
 */
const NON_PICKUP_PRODUCT_FIELDS = [
  "product_title",
  "card_subtitle",
  "description",
  "category",
  "brand",
  "manufacturer",
  "model_number",
  "product_type",
  "hsn_code",
  "unit_of_measure",
  "image_url",
  "image_url_1",
  "image_url_2",
  "image_url_3",
  "video_url",
  "video_duration_seconds",
  "tags",
  "specifications",
  "variant_name",
  "variant_description",
  "variant_image_url",
  "fulfilment_mode",
  "b2c_list_price",
  "b2c_selling_price",
  "b2c_gst_inclusive",
  "b2b_list_price",
  "b2b_selling_price",
  "b2b_moq",
  "b2b_tiers",
  "stock_quantity",
  "channel",
  "cod_allowed",
  "image_file",
  "variant_image_file",
  "image_file_1",
  "image_file_2",
  "image_file_3",
  "video_file",
] as const;

const clean = (value: unknown) => String(value ?? "").trim();

export function hasNonPickupProductFields(
  row: Record<string, unknown>,
): boolean {
  return NON_PICKUP_PRODUCT_FIELDS.some((key) => clean(row[key]) !== "");
}

/** `ALL` (or `*`) explicitly requests the SKU default fallback route. */
export function isDefaultPickupServiceToken(raw: unknown): boolean {
  return /^(?:all|\*)$/i.test(clean(raw));
}

export function hasPickupServiceCell(row: Record<string, unknown>): boolean {
  return clean(row.pickup_service_pincodes) !== "";
}

/**
 * Converts a product-CSV row that carries buyer service pincodes into the
 * routing-row shape consumed by validateRoutingRows / bulkUpsertPickupRouting.
 *
 * Blank `pickup_service_pincodes` means "keep current serviceability" and
 * returns null. `ALL` / `*` is translated to blank service pincodes, which the
 * routing parser treats as a default fallback route.
 */
export function routingRowFromProductRow(
  row: Record<string, unknown>,
): RoutingImportRow | null {
  const service = clean(row.pickup_service_pincodes);
  const sku = clean(row.variant_sku);
  // Product CSV routing is SKU-specific only. Never let a blank variant_sku
  // turn a product row into a seller-wide route (legacy routing_rows keeps
  // its own seller-wide support).
  if (!service || !sku) return null;
  // A legacy sheet cell disabling a route is not supported by the single-CSV
  // template; route the row error separately instead of silently activating.
  const legacyActive = clean(row.pickup_routing_active);
  if (
    legacyActive &&
    !["yes", "true", "1", "active"].includes(legacyActive.toLowerCase())
  ) {
    return null;
  }
  const defaultRoute = isDefaultPickupServiceToken(service);
  return {
    seller: clean(row.seller),
    variant_sku: sku,
    pickup_service_pincodes: defaultRoute ? "" : service,
    pickup_point_name: clean(row.pickup_point_name),
    pickup_address_1: clean(row.pickup_address_1),
    pickup_address_2: clean(row.pickup_address_2),
    pickup_city: clean(row.pickup_city),
    pickup_state: clean(row.pickup_state),
    pickup_pincode: clean(row.pickup_pincode),
    pickup_phone: clean(row.pickup_phone),
    pickup_hours: clean(row.pickup_hours),
    // Product CSV routing rows are always active. Deactivation/removal is an
    // ops-console operation; the removed pickup_routing_active sheet column is
    // not part of the single-CSV template.
    active: "yes",
  };
}

/**
 * Indexes of rows that repeat a seller + SKU after its primary row and are
 * allowed only as pickup-routing-only rows: all product/commerce cells blank
 * and `pickup_service_pincodes` filled. Everything else keeps the existing
 * duplicate-row errors.
 */
export function routeOnlyPickupRowIndexes(
  rows: Array<Record<string, unknown>>,
  sellerKeyFor: (rawSeller: unknown) => string,
): Set<number> {
  const firstRowByKey = new Map<string, number>();
  const routeOnly = new Set<number>();
  rows.forEach((row, index) => {
    const sku = clean(row.variant_sku).toUpperCase();
    if (!sku) return;
    const sellerRaw = clean(row.seller);
    const sellerKey = sellerRaw ? sellerKeyFor(row.seller) : "*";
    const key = `${sellerKey}|${sku}`;
    if (!firstRowByKey.has(key)) {
      firstRowByKey.set(key, index);
      return;
    }
    if (hasPickupServiceCell(row) && !hasNonPickupProductFields(row)) {
      routeOnly.add(index);
    }
  });
  return routeOnly;
}
