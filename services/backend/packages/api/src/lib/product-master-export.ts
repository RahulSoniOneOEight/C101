import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { experienceAdminFetch } from "./experience-admin";
import {
  VARIANT_DETAILS_KEY,
  effectiveVariantImages,
  effectiveVariantVideo,
} from "./product-media";
import { encodeSpecificationsCell, encodeTagsCell } from "./product-csv-cells";
import {
  PICKUP_CSV_COLUMNS,
  parseProductFulfilmentMetadata,
} from "./product-fulfilment";
import {
  fetchAllPickupCoverage,
  fetchAllPickupPoints,
  type PickupCoverageRowRecord,
  type PickupPointRecord,
} from "./pickup-points";
import {
  buildPickupRoutingExportRows,
  pickupRoutingRowsToCsv,
  type RoutingExportRow,
} from "./product-import-routing";
import { PRODUCT_PICKUP_ROUTING_COLUMNS } from "./product-import-single-csv";

/**
 * "Download master" CSV: one row per live SKU (per seller offer) in the same column shape the
 * bulk import template uses, followed by status columns. Editing prices/seller/etc. in this file
 * and re-uploading it updates the existing SKUs (blank cells keep the current value).
 *
 * Keep MASTER_DATA_COLUMNS in sync with TEMPLATE_COLUMNS in the admin import page.
 */
export const MASTER_DATA_COLUMNS = [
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
  "image_url_1",
  "image_url_2",
  "image_url_3",
  "video_url",
  "tags",
  "specifications",
  "variant_name",
  "variant_sku",
  "variant_description",
  "seller",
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
  ...PICKUP_CSV_COLUMNS,
  ...PRODUCT_PICKUP_ROUTING_COLUMNS,
  "image_file_1",
  "image_file_2",
  "image_file_3",
  "video_file",
] as const;

export const MASTER_STATUS_COLUMNS = [
  "product_status",
  "lifecycle_state",
  "b2c_live",
  "b2b_live",
  "readiness_blockers",
  "status_note",
  "image_count",
  "has_video",
] as const;

export const MASTER_COLUMNS = [...MASTER_DATA_COLUMNS, ...MASTER_STATUS_COLUMNS] as const;

const B2B_TITLE_PREFIX = "BuildKart B2B Studio ";
const READINESS_BATCH_SIZE = 50;

export function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Format minor units (paise) as a major-unit CSV cell (e.g. 32500 -> "325"). */
export function majorString(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || !Number.isFinite(Number(minor))) return "";
  const major = Number(minor) / 100;
  return Number.isInteger(major) ? String(major) : String(Number(major.toFixed(2)));
}

/** Format a major-unit number stored in a price-list row. */
function majorValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export function specificationsCell(
  specs: Array<{ name?: string | null; value?: string | null; unit?: string | null }>,
): string {
  return encodeSpecificationsCell(specs);
}

export function tiersCell(
  tiers: Array<{ min_quantity: number; amount: number }> | null | undefined,
): string {
  return (tiers ?? [])
    .map((tier) => `${tier.min_quantity}:${majorString(tier.amount)}`)
    .join("|");
}

export function masterRowsToCsv(rows: Array<Record<string, string>>): string {
  const header = MASTER_COLUMNS.join(",");
  const body = rows.map((row) =>
    MASTER_COLUMNS.map((column) => csvEscape(String(row[column] ?? ""))).join(","),
  );
  return `${[header, ...body].join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// Bulk data loading (few set-based queries + batched readiness instead of the
// per-product Product Studio loader, which made the export take ~9 seconds).
// ---------------------------------------------------------------------------

type GraphReader = {
  graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
};

type ProductRow = {
  id: string;
  title?: string | null;
  subtitle?: string | null;
  description?: string | null;
  status?: string | null;
  thumbnail?: string | null;
  hs_code?: string | null;
  metadata?: Record<string, any> | null;
  categories?: Array<{ id?: string; name?: string }>;
  tags?: Array<{ value?: string }>;
  sales_channels?: Array<{ id?: string; name?: string }>;
  product_attribute_values?: Array<{
    name?: string;
    attribute?: { id?: string };
  }>;
};

type AttributeRow = {
  id: string;
  product_id?: string;
  name?: string;
  metadata?: Record<string, any> | null;
  rank?: number;
};

type VariantRow = {
  id: string;
  product_id?: string;
  title?: string | null;
  sku?: string | null;
  metadata?: Record<string, any> | null;
};

type OfferRow = {
  id: string;
  seller_id: string;
  variant_id: string;
  product_id?: string | null;
  sku?: string | null;
  metadata?: Record<string, any> | null;
  prices?: Array<{
    amount?: number | string | null;
    currency_code?: string | null;
    min_quantity?: number | null;
    max_quantity?: number | null;
  }>;
};

type PriceListRow = {
  id: string;
  title?: string | null;
  metadata?: Record<string, any> | null;
  prices?: Array<{
    amount?: number | string | null;
    currency_code?: string | null;
    min_quantity?: number | null;
    max_quantity?: number | null;
  }>;
};

export interface StockMaps {
  locationBySeller: Map<string, string>;
  itemBySku: Map<string, string>;
  levelByItemLocation: Map<string, number>;
}

export interface ReadinessChannels {
  b2c?: { evaluated?: boolean; visible?: boolean; enabled?: boolean; blocker?: { message?: string } | null };
  b2b?: { evaluated?: boolean; visible?: boolean; enabled?: boolean; blocker?: { message?: string } | null };
}

export interface MasterBulkData {
  products: ProductRow[];
  attributes: AttributeRow[];
  variants: VariantRow[];
  offers: OfferRow[];
  sellerNames: Map<string, string>;
  b2bLists: Map<string, PriceListRow>;
  stock: StockMaps;
  readiness: Map<string, ReadinessChannels>;
  /** Pickup register points, used to export each seller's assigned point + address. */
  pickupPoints?: PickupPointRecord[];
  /** Explicit SKU-level pickup coverage exported as pickup routing rows. */
  pickupCoverage?: PickupCoverageRowRecord[];
}

async function graphAll(
  q: GraphReader,
  entity: string,
  fields: string[],
  pageSize = 500,
  maxPages = 1000,
): Promise<any[]> {
  const rows: any[] = [];
  for (let page = 0; page <= maxPages; page += 1) {
    const { data } = await q.graph({
      entity,
      fields,
      pagination: { take: pageSize, skip: page * pageSize },
    });
    const batch = data ?? [];
    if (page === maxPages) {
      if (batch.length > 0) {
        throw new Error(
          `${entity} exceeded ${pageSize * maxPages} rows; refusing to return an incomplete export.`,
        );
      }
      return rows;
    }
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  return rows;
}

export async function loadStockMaps(q: GraphReader): Promise<StockMaps> {
  const sellers = await graphAll(q, "seller", ["id", "stock_locations.id"]);
  const locationBySeller = new Map<string, string>();
  for (const seller of sellers) {
    const locationId = seller?.stock_locations?.[0]?.id;
    if (seller?.id && locationId) locationBySeller.set(seller.id, locationId);
  }

  const itemBySku = new Map<string, string>();
  for (const item of await graphAll(q, "inventory_item", ["id", "sku"])) {
    if (item?.id && item?.sku) itemBySku.set(String(item.sku), item.id);
  }

  const levelByItemLocation = new Map<string, number>();
  for (const level of await graphAll(
    q,
    "inventory_level",
    ["inventory_item_id", "location_id", "stocked_quantity"],
  )) {
    if (!level?.inventory_item_id || !level?.location_id) continue;
    levelByItemLocation.set(
      `${level.inventory_item_id}:${level.location_id}`,
      Number(level.stocked_quantity ?? 0),
    );
  }
  return { locationBySeller, itemBySku, levelByItemLocation };
}

/** One readiness call per 50 products instead of one HTTP request per product. */
export async function loadReadinessByProduct(
  productIds: string[],
): Promise<Map<string, ReadinessChannels>> {
  const result = new Map<string, ReadinessChannels>();
  const batches: string[][] = [];
  for (let i = 0; i < productIds.length; i += READINESS_BATCH_SIZE) {
    batches.push(productIds.slice(i, i + READINESS_BATCH_SIZE));
  }
  const fetchBatch = async (ids: string[]): Promise<Map<string, any>> => {
    let lastError = "readiness request failed";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await experienceAdminFetch("/v1/internal/catalogue/readiness", {
          method: "POST",
          body: { product_ids: ids },
        });
        if (response.status === 200) {
          const items = Array.isArray(response.body.items) ? (response.body.items as any[]) : [];
          const byId = new Map<string, any>();
          for (const item of items) {
            if (!item?.product_id) continue;
            byId.set(String(item.product_id), item);
          }
          const missing = ids.filter((id) => !byId.has(id));
          if (missing.length === 0) return byId;
          lastError = `missing ${missing.length} product readiness result(s)`;
          continue;
        }
        lastError = `HTTP ${response.status}`;
      } catch (error) {
        lastError = forReadinessError(error);
      }
    }
    throw new Error(
      `Readiness lookup failed (${lastError}); master export was not generated so status columns cannot be trusted.`,
    );
  };
  // Bound concurrent batch requests so a large catalogue cannot fan out hundreds of calls.
  const concurrency = 4;
  for (let index = 0; index < batches.length; index += concurrency) {
    const window = batches.slice(index, index + concurrency);
    const responses = await Promise.all(window.map((ids) => fetchBatch(ids)));
    for (const byId of responses) {
      for (const [productId, item] of byId) {
        result.set(productId, (item.channels ?? {}) as ReadinessChannels);
      }
    }
  }
  return result;
}

function forReadinessError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function channelCell(channelNames: string[]): string {
  // Exact channel names keep custom/multiple assignments reversible on import; an
  // unassigned product exports blank (not b2c) so re-import does not attach a channel.
  const names = Array.from(
    new Set(
      channelNames
        .map((name) => String(name ?? "").trim())
        .filter(Boolean),
    ),
  );
  return names.join(";");
}

function specificationsForProduct(
  product: ProductRow,
  attributes: AttributeRow[],
): Array<{ name: string; value: string; unit: string }> {
  const valueMap = new Map<string, string[]>();
  for (const value of product.product_attribute_values ?? []) {
    const attributeId = value?.attribute?.id;
    if (!attributeId || !value?.name) continue;
    const list = valueMap.get(attributeId) ?? [];
    list.push(String(value.name));
    valueMap.set(attributeId, list);
  }
  return attributes
    .filter((attribute) => attribute?.metadata?.buildkart_studio === true)
    .map((attribute) => ({
      name: String(attribute.name ?? ""),
      value: (valueMap.get(attribute.id) ?? []).join(", "),
      unit: String(attribute.metadata?.unit ?? ""),
      rank: Number(attribute.rank ?? 0),
      studio_order: Number(attribute.metadata?.studio_order ?? 0),
    }))
    .sort((a, b) => a.studio_order - b.studio_order || a.rank - b.rank)
    .map((spec) => ({ name: spec.name, value: spec.value, unit: spec.unit }));
}

/**
 * Pure row builder used by the export route and unit tests. Mirrors the previous Product Studio
 * loader output (same columns, order, formats and readiness blockers).
 */
export function buildMasterRows(data: MasterBulkData): Array<Record<string, string>> {
  const storesMajorUnits =
    (process.env.MEDUSA_MONEY_UNITS ?? "minor").trim().toLowerCase() === "major";
  const b2cBaseMinor = (price: { amount?: number | string | null }): number => {
    const amount = Number(price.amount ?? 0);
    return storesMajorUnits ? Math.round(amount * 100) : amount;
  };

  const variantsByProduct = new Map<string, VariantRow[]>();
  for (const variant of data.variants) {
    if (!variant?.product_id) continue;
    const list = variantsByProduct.get(variant.product_id) ?? [];
    list.push(variant);
    variantsByProduct.set(variant.product_id, list);
  }
  const offersByProduct = new Map<string, OfferRow[]>();
  for (const offer of data.offers) {
    if (!offer?.product_id) continue;
    const list = offersByProduct.get(offer.product_id) ?? [];
    list.push(offer);
    offersByProduct.set(offer.product_id, list);
  }
  const attributesByProduct = new Map<string, AttributeRow[]>();
  for (const attribute of data.attributes) {
    if (!attribute?.product_id) continue;
    const list = attributesByProduct.get(attribute.product_id) ?? [];
    list.push(attribute);
    attributesByProduct.set(attribute.product_id, list);
  }
  const pointById = new Map(
    (data.pickupPoints ?? []).map((point) => [point.id, point]),
  );

  // Explicit SKU-level coverage (including SKU defaults) becomes pickup cells/
  // repeat rows on the product master. Inherited seller-wide routes are not
  // duplicated onto every SKU row; leaving those cells blank keeps them intact.
  const routesBySellerSku = new Map<string, RoutingExportRow[]>();
  // Only active explicit SKU routes are exported. Inactive coverage is managed
  // in the routing console; exporting it without an active column would
  // reactivate it on re-import.
  const explicitCoverage = (data.pickupCoverage ?? []).filter(
    (row) =>
      Boolean(String(row.sku ?? "").trim()) &&
      row.point &&
      row.active === true &&
      row.point.active === true,
  );
  if (explicitCoverage.length > 0) {
    const exportRows = buildPickupRoutingExportRows({
      coverage: explicitCoverage,
      sellerLabels: data.sellerNames,
    });
    for (const routeRow of exportRows) {
      if (!routeRow.variant_sku) continue;
      const key = `${routeRow.seller.trim().toLowerCase()}|${routeRow.variant_sku.trim().toUpperCase()}`;
      const list = routesBySellerSku.get(key) ?? [];
      list.push(routeRow);
      routesBySellerSku.set(key, list);
    }
  }
  const routeCells = (route: RoutingExportRow): Record<string, string> => ({
    pickup_point_name: route.pickup_point_name,
    pickup_address_1: route.pickup_address_1,
    pickup_address_2: route.pickup_address_2,
    pickup_city: route.pickup_city,
    pickup_state: route.pickup_state,
    pickup_pincode: route.pickup_pincode,
    pickup_phone: route.pickup_phone,
    pickup_hours: route.pickup_hours,
    pickup_service_pincodes: route.pickup_service_pincodes || "ALL",
  });

  const rows: Array<Record<string, string>> = [];
  for (const product of data.products) {
    if (!product?.id) continue;
    const meta = (product.metadata ?? {}) as Record<string, any>;
    const channels = data.readiness.get(product.id) ?? {};
    const variants = variantsByProduct.get(product.id) ?? [];
    const parsedFulfilment = parseProductFulfilmentMetadata(meta);
    const fulfilmentMode = parsedFulfilment.ok ? parsedFulfilment.config.mode : "";
    const fulfilmentPins = parsedFulfilment.ok
      ? parsedFulfilment.config.pickup_point_by_seller
      : {};

    // Blockers mirror the Product Studio readiness issues that count as blockers.
    const blockers: string[] = [];
    if (!String(product.title ?? "").trim()) blockers.push("Product title is required.");
    if (!product.categories?.[0]?.id) blockers.push("Category is required.");
    if (!parsedFulfilment.ok) {
      blockers.push(`Fulfilment configuration is invalid: ${parsedFulfilment.error}`);
    } else {
      for (const [sellerId, pointId] of Object.entries(fulfilmentPins)) {
        const point = pointById.get(pointId);
        if (!point || point.seller_id !== sellerId || !point.active) {
          blockers.push(
            `Assigned pickup point for seller ${sellerId} is missing, inactive or not owned by the seller.`,
          );
        }
      }
    }
    for (const variant of variants) {
      const label = `${variant.title || "Unnamed variant"}${variant.sku ? ` / ${variant.sku}` : ""}`;
      const vmeta = (variant.metadata ?? {}) as Record<string, any>;
      if (!String(variant.title ?? "").trim()) {
        blockers.push(`${label} needs a customer-facing name.`);
      }
      if (!String(vmeta[VARIANT_DETAILS_KEY] ?? "").trim()) {
        blockers.push(`${label} is missing customer-facing details.`);
      }
      if (!String(variant.sku ?? "").trim()) blockers.push(`${label} needs a SKU.`);
    }
    if (channels.b2c?.evaluated && !channels.b2c?.visible) {
      blockers.push(
        channels.b2c?.blocker?.message ?? "Product is not commercially ready for B2C.",
      );
    }
    const statusNote = blockers.join("; ").slice(0, 400);

    const baseCells: Record<string, string> = {
      product_title: product.title ?? "",
      card_subtitle: product.subtitle ?? "",
      description: product.description ?? "",
      category: product.categories?.[0]?.name ?? "",
      brand: meta.brand ?? "",
      manufacturer: meta.manufacturer ?? "",
      model_number: meta.model_number ?? "",
      product_type: meta.product_type ?? "",
      hsn_code: meta.hsn_code ?? product.hs_code ?? "",
      unit_of_measure: meta.unit_of_measure ?? "",
      image_url: product.thumbnail ?? "",
      tags: encodeTagsCell(
        (product.tags ?? [])
          .map((tag) => tag?.value)
          .filter((value: unknown): value is string => Boolean(value)),
      ),
      specifications: specificationsCell(
        specificationsForProduct(product, attributesByProduct.get(product.id) ?? []),
      ),
      channel: channelCell(
        (product.sales_channels ?? []).map((entry) => entry?.name ?? entry?.id ?? ""),
      ),
      // Products needing a pickup point (both/pickup_only) without one pinned for
      // the row export a blank mode (effective unchanged on re-import); offer rows
      // with a pinned point restore the mode below. `delivery_only` always exports.
      fulfilment_mode: fulfilmentMode === "delivery_only" ? fulfilmentMode : "",
      pickup_point_name: "",
      pickup_address_1: "",
      pickup_address_2: "",
      pickup_city: "",
      pickup_state: "",
      pickup_pincode: "",
      pickup_phone: "",
      pickup_hours: "",
      pickup_service_pincodes: "",
      image_file_1: "",
      image_file_2: "",
      image_file_3: "",
      video_file: "",
      product_status: product.status ?? "draft",
      lifecycle_state: typeof meta.lifecycle_state === "string" ? meta.lifecycle_state : "",
      b2c_live: channels.b2c?.visible ? "yes" : "no",
      b2b_live: channels.b2b?.visible ? "yes" : "no",
      readiness_blockers: String(blockers.length),
      status_note: statusNote,
    };

    const productOffers = offersByProduct.get(product.id) ?? [];
    for (const variant of variants) {
      const vmeta = (variant.metadata ?? {}) as Record<string, any>;
      const images = effectiveVariantImages(vmeta, { thumbnail: product.thumbnail ?? null });
      const video = effectiveVariantVideo(vmeta);
      const variantCells: Record<string, string> = {
        variant_name: variant.title ?? "",
        variant_sku: variant.sku ?? "",
        variant_description: String(vmeta[VARIANT_DETAILS_KEY] ?? ""),
        image_url_1: images[0] ?? "",
        image_url_2: images[1] ?? "",
        image_url_3: images[2] ?? "",
        video_url: video.url ?? "",
        image_count: String(images.length),
        has_video: video.url ? "yes" : "no",
      };
      const offers = productOffers.filter((offer) => offer.variant_id === variant.id);
      if (offers.length === 0) {
        rows.push({ ...baseCells, ...variantCells });
        continue;
      }
      for (const offer of offers) {
        const ometa = (offer.metadata ?? {}) as Record<string, any>;
        const listCandidate = Number(ometa.list_price_minor);
        const listMinor =
          Number.isInteger(listCandidate) && listCandidate > 0 ? listCandidate : null;
        const inrPrices = (offer.prices ?? []).filter((price) => price && price.currency_code === "inr");
        const basePrice = inrPrices.find(
          (price) => price.min_quantity === null || price.min_quantity === undefined,
        );
        const baseMinor = basePrice ? b2cBaseMinor(basePrice) : null;

        const b2bList = data.b2bLists.get(offer.id);
        let b2bListPrice = "";
        let b2bSelling = "";
        let b2bMoq = "";
        let b2bTiers = "";
        if (b2bList) {
          const bmeta = (b2bList.metadata ?? {}) as Record<string, any>;
          const b2bPrices = (b2bList.prices ?? []).filter(
            (price) => price && (price.currency_code ?? "inr") === "inr",
          );
          const b2bBase = b2bPrices.find(
            (price) => price.min_quantity === null || price.min_quantity === undefined,
          );
          // Re-import requires a B2B selling price whenever any B2B column is filled;
          // an incomplete price list must export blank rather than fail round-trip.
          if (b2bBase) {
            const b2bTierRows = b2bPrices
              .filter((price) => price.min_quantity !== null && price.min_quantity !== undefined)
              .map((price) => ({
                min: Number(price.min_quantity),
                max:
                  price.max_quantity === null || price.max_quantity === undefined
                    ? null
                    : Number(price.max_quantity),
                amount: majorValue(price.amount),
              }))
              .sort((a, b) => a.min - b.min);
            const listMinorCandidate = Number(bmeta.list_price_minor);
            b2bListPrice =
              Number.isInteger(listMinorCandidate) && listMinorCandidate > 0
                ? majorString(listMinorCandidate)
                : "";
            b2bSelling = majorValue(b2bBase.amount);
            const moqCandidate = Number(bmeta.moq);
            const moq =
              Number.isInteger(moqCandidate) && moqCandidate > 0 ? moqCandidate : null;
            b2bMoq = String(moq ?? 1);
            b2bTiers = b2bTierRows
              .map((tier, index) => {
                const next = b2bTierRows[index + 1];
                const implicitMax =
                  next !== undefined ? next.min - 1 : null;
                if (
                  tier.max !== null &&
                  tier.max !== implicitMax
                ) {
                  return `${tier.min}:${tier.amount}:${tier.max}`;
                }
                return `${tier.min}:${tier.amount}`;
              })
              .join("|");
          }
        }

        const sellerLocation = data.stock.locationBySeller.get(offer.seller_id) ?? "";
        const inventoryItemId =
          data.stock.itemBySku.get(variant.sku ?? offer.sku ?? "") ?? "";
        const level =
          sellerLocation && inventoryItemId
            ? data.stock.levelByItemLocation.get(`${inventoryItemId}:${sellerLocation}`)
            : undefined;
        const assignedPointId = fulfilmentPins[offer.seller_id] ?? null;
        const assignedPoint = assignedPointId
          ? pointById.get(assignedPointId) ?? null
          : null;
        const sellerLabel = data.sellerNames.get(offer.seller_id) ?? offer.seller_id;
        const routeKey = `${String(sellerLabel).trim().toLowerCase()}|${String(variant.sku ?? offer.sku ?? "").trim().toUpperCase()}`;
        // delivery_only ignores pickup entirely; stale SKU coverage rows must not
        // be exported as routing cells that would contradict fulfilment_mode.
        const explicitRoutes =
          fulfilmentMode === "delivery_only"
            ? []
            : routesBySellerSku.get(routeKey) ?? [];

        rows.push({
          ...baseCells,
          ...variantCells,
          seller: sellerLabel,
          // Legacy offers may have a selling price without list_price_minor metadata.
          // Fall back to the selling price so the exported row validates on re-import.
          b2c_list_price:
            baseMinor === null ? "" : majorString(listMinor ?? baseMinor),
          b2c_selling_price: baseMinor === null ? "" : majorString(baseMinor),
          b2c_gst_inclusive:
            baseMinor === null ? "" : ometa.gst_inclusive !== false ? "yes" : "no",
          b2b_list_price: b2bListPrice,
          b2b_selling_price: b2bSelling,
          b2b_moq: b2bMoq,
          b2b_tiers: b2bTiers,
          stock_quantity: level === undefined ? "" : String(level),
          cod_allowed: ometa.cod_allowed === false ? "no" : "yes",
          fulfilment_mode:
            (fulfilmentMode === "both" || fulfilmentMode === "pickup_only") &&
            !assignedPoint &&
            explicitRoutes.length === 0
              ? ""
              : fulfilmentMode,
          pickup_point_name: assignedPoint?.name ?? "",
          pickup_address_1: assignedPoint?.address_1 ?? "",
          pickup_address_2: assignedPoint?.address_2 ?? "",
          pickup_city: assignedPoint?.city ?? "",
          pickup_state: assignedPoint?.state ?? "",
          pickup_pincode: assignedPoint?.pincode ?? "",
          pickup_phone: assignedPoint?.phone ?? "",
          pickup_hours: assignedPoint?.hours ?? "",
          ...(explicitRoutes[0] ? routeCells(explicitRoutes[0]) : {}),
        });
        // Extra pickup points for the same SKU repeat only identity + routing;
        // blank product/commerce cells mean "keep current" on import.
        for (const route of explicitRoutes.slice(1)) {
          rows.push({
            variant_sku: variantCells.variant_sku,
            seller: sellerLabel,
            ...routeCells(route),
          });
        }
      }
    }
  }

  rows.sort((left, right) => {
    const bySku = String(left.variant_sku ?? "").localeCompare(String(right.variant_sku ?? ""));
    if (bySku !== 0) return bySku;
    return String(left.seller ?? "").localeCompare(String(right.seller ?? ""));
  });
  return rows;
}

/** Builds the complete master CSV for every live SKU in the catalogue. */
export async function buildProductMasterCsv(scope: MedusaContainer): Promise<string> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as GraphReader;

  const [products, attributes, variants, offers, sellerRows, stock, priceLists] =
    await Promise.all([
      graphAll(q, "product", [
        "id",
        "title",
        "subtitle",
        "description",
        "status",
        "thumbnail",
        "hs_code",
        "metadata",
        "categories.id",
        "categories.name",
        "tags.value",
        "sales_channels.id",
        "sales_channels.name",
        "product_attribute_values.id",
        "product_attribute_values.name",
        "product_attribute_values.attribute.id",
      ]),
      graphAll(q, "product_attribute", ["id", "product_id", "name", "metadata", "rank"]),
      graphAll(q, "variant", ["id", "product_id", "title", "sku", "metadata"]),
      graphAll(q, "offer", [
        "id",
        "seller_id",
        "variant_id",
        "product_id",
        "sku",
        "metadata",
        "prices.amount",
        "prices.currency_code",
        "prices.min_quantity",
      ]),
      graphAll(q, "seller", ["id", "name"]),
      loadStockMaps(q),
      graphAll(q, "price_list", [
        "id",
        "title",
        "metadata",
        "prices.amount",
        "prices.currency_code",
        "prices.min_quantity",
        "prices.max_quantity",
      ]),
    ]);

  const productIds = products.map((product) => String(product.id)).filter(Boolean);
  const [readiness, pickupPoints, pickupCoverage] = await Promise.all([
    loadReadinessByProduct(productIds),
    fetchAllPickupPoints()
      .then((result) => result.points)
      .catch(() => [] as PickupPointRecord[]),
    // Explicit SKU routes must be complete in the master; fail export rather
    // than emit a product CSV missing pickup routing that an operator edits.
    fetchAllPickupCoverage(),
  ]);

  const sellerNames = new Map<string, string>();
  for (const seller of sellerRows) {
    if (seller?.id) sellerNames.set(String(seller.id), String(seller.name ?? seller.id));
  }
  const b2bLists = new Map<string, PriceListRow>();
  for (const list of priceLists as PriceListRow[]) {
    const title = String(list?.title ?? "");
    if (!title.startsWith(B2B_TITLE_PREFIX)) continue;
    const offerId = title.slice(B2B_TITLE_PREFIX.length).trim();
    if (offerId && !b2bLists.has(offerId)) b2bLists.set(offerId, list);
  }

  const rows = buildMasterRows({
    products: products as ProductRow[],
    attributes: attributes as AttributeRow[],
    variants: variants as VariantRow[],
    offers: offers as OfferRow[],
    sellerNames,
    b2bLists,
    stock,
    readiness,
    pickupPoints,
    pickupCoverage,
  });
  return masterRowsToCsv(rows);
}

/**
 * Companion "Pickup pincode routing master" CSV: grouped from pickup_coverage with
 * the same routing columns the routing CSV upload accepts. Product master rows are
 * never duplicated per pincode; SKU defaults export with blank service pincodes.
 */
export async function buildPickupRoutingMasterCsv(
  scope: MedusaContainer,
): Promise<string> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as GraphReader;
  const [sellerRows, coverage] = await Promise.all([
    graphAll(q, "seller", ["id", "name"]),
    fetchAllPickupCoverage(),
  ]);
  const sellerLabels = new Map<string, string>();
  for (const seller of sellerRows) {
    if (seller?.id) {
      sellerLabels.set(String(seller.id), String(seller.name ?? seller.id));
    }
  }
  const rows = buildPickupRoutingExportRows({ coverage, sellerLabels });
  return pickupRoutingRowsToCsv(rows);
}
