import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { deleteProductsWorkflow, updateProductsWorkflow } from "@medusajs/core-flows";
import {
  StudioError,
  saveStudioProduct,
  studioErrorResponse,
  type StudioSaveInput,
} from "../../../../lib/product-studio";
import { updateOfferPricing } from "../../../../lib/offer-pricing";
import { isB2bPricingConfigured, saveB2bPricing } from "../../../../lib/b2b-pricing";
import { parseImportB2bPricing } from "../../../../lib/product-import-b2b";
import {
  duplicateSkuIndexes,
  parseImportStock,
  productHandlePreview,
  resolveImportChannels,
  type SalesChannelOption,
} from "../../../../lib/product-import-channels";
import {
  applyPlannedSkuUpdate,
  loadExistingUpdateSnapshot,
  parseCodAllowedFlag,
  parseGstFlag,
  planExistingSkuUpdate,
  preflightSellerTransfer,
  preflightSetSellerStock,
  setSellerStock,
  type UpdatePlanContext,
} from "../../../../lib/product-bulk-update";
import {
  VIDEO_REMOVE_TOKEN,
  isHttpUrl,
  uniqueMediaUrls,
} from "../../../../lib/product-media";
import { validateProductVideoUrl } from "../../../../lib/product-video-url";
import { decodeSpecificationsCell, decodeTagsCell } from "../../../../lib/product-csv-cells";
import { hasPermission } from "../../../../lib/rbac";
import {
  PENDING_PICKUP_POINT,
  PRODUCT_FULFILMENT_METADATA_KEY,
  parseFulfilmentModeCell,
  parseProductFulfilmentMetadata,
  serializeProductFulfilmentConfig,
  validatePickupAddress,
  type PickupAddressInput,
  type ProductFulfilmentMode,
} from "../../../../lib/product-fulfilment";
import {
  planFulfilmentRow,
  removedPickupColumnsInRows,
  type FulfilmentRowPlan,
} from "../../../../lib/product-import-fulfilment";
import {
  resolveImportRoutingContext,
  type CoveredPickupAddress,
} from "../../../../lib/product-import-routing-context";
import {
  compressPincodeRanges,
  routingScopeKey,
  validateRoutingRows,
  type RoutingImportRow,
  type RoutingPlanResult,
} from "../../../../lib/product-import-routing";
import {
  hasPickupServiceCell,
  routeOnlyPickupRowIndexes,
  routingRowFromProductRow,
} from "../../../../lib/product-import-single-csv";
import {
  bulkUpsertPickupRouting,
  checkPickupFulfilment,
  fetchPickupCoverage,
  fetchPickupPointsForSeller,
  rollbackPickupRoutingBatch,
  type BulkRoutingEntryInput,
  type PickupCoverageResult,
  type PickupPointRecord,
} from "../../../../lib/pickup-points";

type ImportRow = {
  product_title?: string;
  card_subtitle?: string;
  description?: string;
  category?: string;
  brand?: string;
  manufacturer?: string;
  model_number?: string;
  product_type?: string;
  hsn_code?: string;
  unit_of_measure?: string;
  image_url?: string;
  image_url_1?: string;
  image_url_2?: string;
  image_url_3?: string;
  video_url?: string;
  video_duration_seconds?: string;
  tags?: string;
  specifications?: string;
  variant_name?: string;
  variant_sku?: string;
  variant_description?: string;
  variant_image_url?: string;
  seller?: string;
  b2c_list_price?: string;
  b2c_selling_price?: string;
  b2c_gst_inclusive?: string;
  b2b_list_price?: string;
  b2b_selling_price?: string;
  b2b_moq?: string;
  b2b_tiers?: string;
  stock_quantity?: string;
  channel?: string;
  cod_allowed?: string;
  fulfilment_mode?: string;
  pickup_point_name?: string;
  pickup_address_1?: string;
  pickup_address_2?: string;
  pickup_city?: string;
  pickup_state?: string;
  pickup_pincode?: string;
  pickup_phone?: string;
  pickup_hours?: string;
  pickup_service_pincodes?: string;
  image_file?: string;
  variant_image_file?: string;
  image_file_1?: string;
  image_file_2?: string;
  image_file_3?: string;
  video_file?: string;
};

const PICKUP_ROW_KEYS = [
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
] as const;

function rowHasPickupCells(row: ImportRow): boolean {
  return PICKUP_ROW_KEYS.some((key) => clean(row[key]));
}

/**
 * Only rows that actually need pickup address resolution query the pickup
 * register. `delivery_only` (explicit or the existing effective mode when the
 * mode cell is blank) ignores pickup cells and never needs it.
 */
function rowNeedsPickupRegister(
  row: ImportRow,
  currentMode: ProductFulfilmentMode,
): boolean {
  if (!rowHasPickupCells(row)) return false;
  const mode = parseFulfilmentModeCell(row.fulfilment_mode);
  if (mode.error) return false;
  return (mode.value ?? currentMode) !== "delivery_only";
}

function groupSellerSkus(
  entries: Array<{ seller_id: string; sku: string }>,
): Array<{ seller_id: string; skus: string[] }> {
  const map = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.seller_id) continue;
    const set = map.get(entry.seller_id) ?? new Set<string>();
    if (entry.sku) set.add(entry.sku);
    map.set(entry.seller_id, set);
  }
  return [...map.entries()].map(([sellerId, skus]) => ({
    seller_id: sellerId,
    skus: [...skus],
  }));
}

async function pickupReadinessErrors(input: {
  mode: ProductFulfilmentMode;
  pins: Record<string, string>;
  sellers: Array<{ seller_id: string; skus: string[] }>;
  actorId: string;
}): Promise<string[]> {
  if (input.mode !== "pickup_only") return [];
  try {
    const result = await checkPickupFulfilment(
      {
        mode: "pickup_only",
        pickup_point_by_seller: input.pins,
        sellers: input.sellers,
      },
      input.actorId,
    );
    if (result.ok) return [];
    return result.blockers.map(
      (blocker) => `Pickup-only product cannot be published: ${blocker.message}`,
    );
  } catch (error) {
    return [
      `Pickup-only product cannot be published: unable to verify pickup coverage (${(error as Error).message})`,
    ];
  }
}

type ImportBody = {
  mode?: "validate" | "apply";
  rows?: ImportRow[];
  /** CSV row numbers (header = line 1) that passed Validate and may be applied. */
  approved_rows?: number[];
  /** Legacy optional companion routing rows; the admin UI now sends routing in product rows. */
  routing_rows?: RoutingImportRow[];
  routing_mode?: "merge" | "replace";
  routing_filename?: string;
  routing_sha256?: string;
};

type RoutingRowResponse = {
  row: number;
  seller: string;
  seller_id: string | null;
  sku: string;
  service_pincodes: string;
  pincodes: number;
  default_route: boolean;
  active: boolean;
  pickup_point: string;
  status: "ready" | "applied" | "failed";
  errors: string[];
};

type RoutingResponse = {
  provided: boolean;
  mode: "merge" | "replace";
  totals: {
    rows: number;
    valid: number;
    invalid: number;
    route_rows: number;
    default_rows: number;
    pincodes: number;
  };
  results: RoutingRowResponse[];
  errors: Array<{ row: number; column: string; message: string }>;
  warnings: string[];
  applied: {
    batch_id: string;
    points_created: number;
    points_reused: number;
    coverage_upserted: number;
    coverage_removed: number;
    pins_cleared: number;
  } | null;
};

type RowResult = {
  row: number;
  sku: string;
  /** ready = validated; created = new product; updated = existing SKU updated in place. */
  status: "ready" | "created" | "updated" | "failed";
  /** create/update a product, or route = pickup-routing-only repeat row. */
  action?: "create" | "update" | "route";
  product_id?: string;
  errors: string[];
  /** True when an apply failure happened after media could already have been saved. */
  media_committed?: boolean;
  /** True when the row's seller/SKU pickup is governed by pickup pincode routing. */
  routing_governed?: boolean;
  /** Operator-facing note about routing governance for this row. */
  routing_note?: string;
};

const clean = (value: unknown) => String(value ?? "").trim();
const moneyMinor = (value: string) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
};

function parseSpecs(raw: string) {
  return decodeSpecificationsCell(raw);
}

/**
 * CSV import for Product Studio. One row = one product with one variant.
 * The imported product travels through the same save path as the studio, so publication,
 * channel assignment, offer provisioning, starter stock and audit are identical.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }
  const body = (req.body ?? {}) as ImportBody;
  const mode = body.mode === "apply" ? "apply" : "validate";
  const incomingRows = Array.isArray(body.rows) ? body.rows : [];
  const MAX_IMPORT_ROWS = 500;
  if (incomingRows.length > MAX_IMPORT_ROWS) {
    res.status(422).json({
      message: `Import at most ${MAX_IMPORT_ROWS} rows per file; split this file and import the rest separately.`,
    } as never);
    return;
  }
  const rows = incomingRows;
  const approvedRows =
    mode === "apply" && Array.isArray(body.approved_rows)
      ? new Set(
          body.approved_rows
            .map((value) => Number(value))
            .filter((value) => Number.isInteger(value) && value >= 2),
        )
      : null;
  const legacyRoutingIncoming = Array.isArray(body.routing_rows)
    ? (body.routing_rows as RoutingImportRow[])
    : [];
  const routingMode = body.routing_mode === "replace" ? "replace" : "merge";
  const routingIncoming: RoutingImportRow[] = [];
  const routingLineNumbers: number[] = [];
  const routingSources: Array<
    { kind: "legacy" } | { kind: "product"; rowIndex: number }
  > = [];
  legacyRoutingIncoming.forEach((row, index) => {
    routingIncoming.push(row);
    routingLineNumbers.push(index + 2);
    routingSources.push({ kind: "legacy" });
  });
  // Product CSV rows with pickup_service_pincodes drive SKU routing directly.
  // In Apply, only rows approved by Validate may contribute routing entries.
  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    if (mode === "apply" && approvedRows && !approvedRows.has(rowNumber)) return;
    const converted = routingRowFromProductRow(
      row as unknown as Record<string, unknown>,
    );
    if (!converted) return;
    routingIncoming.push(converted);
    routingLineNumbers.push(rowNumber);
    routingSources.push({ kind: "product", rowIndex: index });
  });
  const productSourcedRoutingCount = routingSources.filter(
    (source) => source.kind === "product",
  ).length;
  if (mode === "apply" && productSourcedRoutingCount > 0 && !approvedRows) {
    res.status(422).json({
      message:
        "Run Validate first and send approved_rows before importing pickup routing from the product CSV.",
    } as never);
    return;
  }
  if (productSourcedRoutingCount > 0 && routingMode === "replace") {
    res.status(422).json({
      message:
        "routing_mode replace is not supported for pickup routing in product CSV rows; existing seller-wide routes must not be replaced from the product CSV.",
    } as never);
    return;
  }
  const routingProvided = routingIncoming.length > 0;
  if (legacyRoutingIncoming.length > MAX_IMPORT_ROWS) {
    res.status(422).json({
      message: `Import at most ${MAX_IMPORT_ROWS} pickup routing rows per file; split this file and import the rest separately.`,
    } as never);
    return;
  }
  if (rows.length === 0 && legacyRoutingIncoming.length === 0) {
    res.status(422).json({ message: "No rows supplied." } as never);
    return;
  }
  const removedColumns = removedPickupColumnsInRows(rows as Array<Record<string, unknown>>);
  if (removedColumns.length > 0) {
    res.status(422).json({
      message: `${removedColumns.join(" and ")} ${
        removedColumns.length === 1 ? "is" : "are"
      } no longer supported - remove ${removedColumns.length === 1 ? "it" : "them"} and provide the pickup address columns for fulfilment_mode both or pickup_only`,
    } as never);
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const loadAll = async (
    entity: string,
    fields: string[],
    pageSize = 500,
  ): Promise<any[]> => {
    const rows: any[] = [];
    for (let page = 0; page < 1000; page += 1) {
      const { data } = await query.graph({
        entity,
        fields,
        pagination: { take: pageSize, skip: page * pageSize },
      });
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < pageSize) return rows;
    }
    throw new StudioError(
      500,
      `Import preflight could not load all ${entity} rows; split the catalogue lookup before importing.`,
    );
  };
  const [categories, sellers, channels] = await Promise.all([
    loadAll("product_category", ["id", "name"]),
    loadAll("seller", ["id", "name", "handle", "stock_locations.id"], 200),
    loadAll("sales_channel", ["id", "name", "is_disabled"], 100),
  ]);

  const categoryIdByName = new Map<string, string>(
    (categories ?? []).map((row: any) => [
      String(row.name ?? "").trim().toLowerCase(),
      String(row.id),
    ]),
  );
  const sellerIdByName = new Map<string, string>(
    (sellers ?? []).map((row: any) => [
      String(row.name ?? "").trim().toLowerCase(),
      String(row.id),
    ]),
  );
  const sellerIdByLowerId = new Map<string, string>(
    (sellers ?? []).map((row: any) => [String(row.id ?? "").toLowerCase(), String(row.id)]),
  );
  const sellerIdByHandle = new Map<string, string>(
    (sellers ?? [])
      .map((row: any) => [
        String(row.handle ?? "").trim().toLowerCase(),
        String(row.id ?? ""),
      ] as [string, string])
      .filter(([handle, id]) => handle !== "" && id !== ""),
  );
  const sellersWithStockLocation = new Set<string>(
    (sellers ?? [])
      .filter((row: any) => (row.stock_locations ?? []).some((location: any) => location?.id))
      .map((row: any) => String(row.id)),
  );
  const actorId =
    (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
    "admin_console";

  const pickupRegisterCache = new Map<
    string,
    { coverage_mode: "legacy" | "pilot" | "enforced"; points: PickupPointRecord[] }
  >();
  const pickupPointsForSeller = async (sellerId: string) => {
    const cached = pickupRegisterCache.get(sellerId);
    if (cached) return cached;
    const loaded = await fetchPickupPointsForSeller(sellerId, actorId);
    pickupRegisterCache.set(sellerId, loaded);
    return loaded;
  };
  // Existing pickup coverage in the register governs rows exactly like an uploaded
  // routing CSV does, so Validate and Apply must see the same routing state (R1).
  const coverageCache = new Map<string, Promise<PickupCoverageResult>>();
  const coverageForSeller = (sellerId: string): Promise<PickupCoverageResult> => {
    let pending = coverageCache.get(sellerId);
    if (!pending) {
      pending = fetchPickupCoverage({ sellerId }, actorId);
      coverageCache.set(sellerId, pending);
    }
    return pending;
  };
  const resolveSellerIdByRaw = (raw: unknown): string | null => {
    const key = clean(raw).toLowerCase();
    if (!key) return null;
    return (
      sellerIdByName.get(key) ??
      sellerIdByLowerId.get(key) ??
      sellerIdByHandle.get(key) ??
      null
    );
  };

  const routeOnlyRowIndexes = routeOnlyPickupRowIndexes(
    rows as unknown as Array<Record<string, unknown>>,
    (raw) => resolveSellerIdByRaw(raw) ?? clean(raw).toLowerCase(),
  );
  const routeOnlyPrimaryRowIndex = new Map<number, number>();
  {
    const firstRowByGroup = new Map<string, number>();
    rows.forEach((row, index) => {
      const sku = clean(row.variant_sku).toUpperCase();
      if (!sku) return;
      const sellerRaw = clean(row.seller);
      const sellerKey = sellerRaw
        ? resolveSellerIdByRaw(row.seller) ?? sellerRaw.toLowerCase()
        : "*";
      const key = `${sellerKey}|${sku}`;
      if (!firstRowByGroup.has(key)) {
        firstRowByGroup.set(key, index);
        return;
      }
      if (routeOnlyRowIndexes.has(index)) {
        routeOnlyPrimaryRowIndex.set(index, firstRowByGroup.get(key)!);
      }
    });
  }
  const productRoutingErrorsByRow = new Map<number, string[]>();
  const addProductRoutingError = (rowNumber: number, message: string) => {
    const list = productRoutingErrorsByRow.get(rowNumber) ?? [];
    if (!list.includes(message)) list.push(message);
    productRoutingErrorsByRow.set(rowNumber, list);
  };
  rows.forEach((row, index) => {
    if (
      hasPickupServiceCell(row as unknown as Record<string, unknown>) &&
      parseFulfilmentModeCell(row.fulfilment_mode).value === "delivery_only"
    ) {
      addProductRoutingError(
        index + 2,
        "pickup_service_pincodes requires fulfilment_mode both or pickup_only, not delivery_only",
      );
    }
    const legacyActive = clean(
      (row as unknown as Record<string, unknown>).pickup_routing_active,
    );
    if (
      legacyActive &&
      !["yes", "true", "1", "active"].includes(legacyActive.toLowerCase())
    ) {
      addProductRoutingError(
        index + 2,
        "pickup_routing_active is no longer supported in the product CSV; deactivate routes in the routing console. Remove the column or set it to yes.",
      );
    }
  });

  // ---- Pickup pincode routing from the single product CSV ----
  // Product-row pickup addresses validate conflicts with explicit routing defaults.
  // They never become coverage unless the row explicitly carries pickup_service_pincodes.
  const routingProductAddresses = new Map<string, PickupAddressInput>();
  let routingPlan: RoutingPlanResult | null = null;
  const routingScopes = new Set<string>();
  const sellerWideRoutingSellers = new Set<string>();
  const routingEntries: BulkRoutingEntryInput[] = [];
  /** Product CSV row number behind each routingEntries item; null = legacy/companion. */
  const routingEntrySourceRows: Array<number | null> = [];
  const failedRoutingSourceRows = new Set<number>();
  const routingSourceRowByPlanRow = new Map<object, number>();
  const firstProductRoutingSourceByScope = new Map<string, number>();
  const productRoutingSourceRowsByOfferKey = new Map<string, Set<number>>();
  const routingAffectedOffers: Array<{
    sellerId: string;
    sku: string;
    productId: string;
    sourceRows: number[];
  }> = [];
  const routingWarnings: string[] = [];
  let routingAppliedSummary: {
    batch_id: string;
    points_created: number;
    points_reused: number;
    coverage_upserted: number;
    coverage_removed: number;
    pins_cleared: number;
  } | null = null;

  const buildRoutingResponse = (applyMode: boolean): RoutingResponse => {
    if (!routingPlan) {
      return {
        provided: false,
        mode: routingMode,
        totals: {
          rows: 0,
          valid: 0,
          invalid: 0,
          route_rows: 0,
          default_rows: 0,
          pincodes: 0,
        },
        results: [],
        errors: [],
        warnings: [],
        applied: null,
      };
    }
    const results: RoutingRowResponse[] = routingPlan.rows.map((row, planIndex) => {
      const source = routingSources[planIndex];
      const sourceFailed =
        source?.kind === "product" &&
        failedRoutingSourceRows.has(source.rowIndex + 2);
      const failed = row.errors.length > 0 || sourceFailed;
      return {
        row: row.line,
        seller: row.sellerName,
        seller_id: row.sellerId,
        sku: row.sku ?? "",
        service_pincodes: row.defaultRoute
          ? ""
          : compressPincodeRanges(row.pincodes),
        pincodes: row.pincodes.length,
        default_route: row.defaultRoute,
        active: row.active,
        pickup_point: row.address
          ? `${row.address.point_name}, ${row.address.city} ${row.address.pincode}`
          : "",
        status: failed
          ? "failed"
          : applyMode && routingAppliedSummary
            ? "applied"
            : "ready",
        errors: row.errors.map((issue) => issue.message),
      };
    });
    const valid = routingPlan.rows.filter((row) => row.errors.length === 0).length;
    return {
      provided: true,
      mode: routingMode,
      totals: {
        rows: routingPlan.rows.length,
        valid,
        invalid: routingPlan.rows.length - valid,
        route_rows: routingPlan.routeRows,
        default_rows: routingPlan.defaultRows,
        pincodes: routingPlan.totalPincodes,
      },
      results,
      errors: routingPlan.errors,
      warnings: [...routingPlan.warnings, ...routingWarnings],
      applied: applyMode ? routingAppliedSummary : null,
    };
  };

  if (routingProvided) {
    // Product-row pickup addresses only feed conflict validation against explicit
    // routing default rows. They must never synthesize SKU-default coverage.
    for (const row of rows) {
      if (hasPickupServiceCell(row as unknown as Record<string, unknown>)) continue;
      const modeCell = parseFulfilmentModeCell(row.fulfilment_mode);
      if (modeCell.value === "delivery_only") continue;
      if (!rowHasPickupCells(row)) continue;
      const sku = clean(row.variant_sku).toUpperCase();
      const sellerId = resolveSellerIdByRaw(row.seller);
      if (!sku || !sellerId) continue;
      const validated = validatePickupAddress({
        point_name: row.pickup_point_name,
        address_1: row.pickup_address_1,
        address_2: row.pickup_address_2,
        city: row.pickup_city,
        state: row.pickup_state,
        pincode: row.pickup_pincode,
        phone: row.pickup_phone,
        hours: row.pickup_hours,
      });
      if (!validated.value) continue;
      routingProductAddresses.set(
        routingScopeKey(sellerId, sku),
        validated.value,
      );
    }
    const routingOffers = await loadAll(
      "offer",
      ["id", "sku", "seller_id", "product_id"],
      500,
    );
    // SKUs created by the product CSV in this same upload do not have an offer
    // yet (offers are provisioned on Apply), so treat those product rows as known
    // seller SKUs for routing validation.
    const productRowOffers = rows
      .map((row) => {
        const sku = clean(row.variant_sku).toUpperCase();
        const sellerId = resolveSellerIdByRaw(row.seller);
        return sku && sellerId
          ? { sku, seller_id: sellerId, product_id: null as string | null }
          : null;
      })
      .filter(
        (entry): entry is { sku: string; seller_id: string; product_id: null } =>
          Boolean(entry),
      );
    routingPlan = validateRoutingRows({
      rows: routingIncoming,
      sellers: (sellers ?? []).map((seller: any) => ({
        id: String(seller.id),
        name: String(seller.name ?? seller.id),
        handle: seller.handle ?? null,
      })),
      offers: [
        ...(routingOffers ?? []).map((offer: any) => ({
          sku: offer.sku ?? null,
          seller_id: offer.seller_id ?? null,
          product_id: offer.product_id ?? null,
        })),
        ...productRowOffers,
      ],
      productPickupAddresses: routingProductAddresses,
      lineNumbers: routingLineNumbers,
    });

    routingPlan.rows.forEach((planRow, planIndex) => {
      const source = routingSources[planIndex];
      if (source?.kind !== "product") return;
      const rowNumber = source.rowIndex + 2;
      routingSourceRowByPlanRow.set(planRow, rowNumber);
      for (const issue of planRow.errors) {
        addProductRoutingError(rowNumber, issue.message);
      }
      if (
        planRow.errors.length === 0 &&
        planRow.sellerId &&
        planRow.sku
      ) {
        const scopeKey = routingScopeKey(planRow.sellerId, planRow.sku);
        if (!firstProductRoutingSourceByScope.has(scopeKey)) {
          firstProductRoutingSourceByScope.set(scopeKey, rowNumber);
        }
        const sourceRows =
          productRoutingSourceRowsByOfferKey.get(scopeKey) ?? new Set<number>();
        sourceRows.add(rowNumber);
        productRoutingSourceRowsByOfferKey.set(scopeKey, sourceRows);
      }
    });

    if (mode === "apply" && routingPlan.errors.length > 0) {
      res.status(422).json({
        message:
          "Pickup routing in this product CSV has errors - fix the failed rows and run Validate again before importing.",
        routing: buildRoutingResponse(false),
      } as never);
      return;
    }

    const validRoutingRows = routingPlan.rows.filter(
      (row) => row.errors.length === 0 && row.sellerId && row.address,
    );
    for (const row of validRoutingRows) {
      if (row.sku) {
        routingScopes.add(routingScopeKey(row.sellerId as string, row.sku));
      } else {
        sellerWideRoutingSellers.add(row.sellerId as string);
      }
    }

    for (const offer of routingOffers ?? []) {
      const sellerId = clean(offer?.seller_id);
      const sku = clean(offer?.sku).toUpperCase();
      const productId = clean(offer?.product_id);
      if (!sellerId || !sku || !productId) continue;
      if (
        routingScopes.has(routingScopeKey(sellerId, sku)) ||
        sellerWideRoutingSellers.has(sellerId)
      ) {
        routingAffectedOffers.push({
          sellerId,
          sku,
          productId,
          sourceRows: [
            ...(productRoutingSourceRowsByOfferKey.get(
              routingScopeKey(sellerId, sku),
            ) ?? []),
          ],
        });
      }
    }
    let productMetadataById = new Map<
      string,
      Record<string, unknown> | null
    >();
    if (routingAffectedOffers.length > 0) {
      const productRows = await loadAll("product", ["id", "metadata"], 500);
      productMetadataById = new Map(
        (productRows ?? []).map((product: any) => [
          String(product.id),
          (product.metadata ?? null) as Record<string, unknown> | null,
        ]),
      );
    }

    type DefaultPlan = {
      active: boolean;
      address?: PickupAddressInput;
      pointId?: string;
      sourceRow: number | null;
    };
    const defaults = new Map<string, DefaultPlan>();
    for (const row of validRoutingRows) {
      if (!row.defaultRoute) continue;
      defaults.set(`${row.sellerId}|${row.sku ?? "*"}`, {
        active: row.active,
        address: row.address as PickupAddressInput,
        sourceRow: routingSourceRowByPlanRow.get(row) ?? null,
      });
    }
    // Carry an existing active product pin into an explicit default only when
    // companion routing starts governing this offer and names no default itself.
    // This preserves current serviceability instead of dropping it at pin-clear.
    for (const offer of routingAffectedOffers) {
      const scopeKey = routingScopeKey(offer.sellerId, offer.sku);
      if (defaults.has(scopeKey)) continue;
      const metadata = productMetadataById.get(offer.productId) ?? null;
      const parsed = parseProductFulfilmentMetadata(metadata);
      const pinId = parsed.ok
        ? parsed.config.pickup_point_by_seller[offer.sellerId]
        : undefined;
      if (!pinId) continue;
      let register: Awaited<ReturnType<typeof pickupPointsForSeller>>;
      try {
        register = await pickupPointsForSeller(offer.sellerId);
      } catch (error) {
        // A lookup outage must not look like an inactive pin: that would drop
        // the preserved default while still writing routes and clearing the pin.
        res.status(502).json({
          message: `Pickup routing register unavailable: ${(error as Error).message}. Run Validate again before importing.`,
        } as never);
        return;
      }
      const pinActive = register.points.some(
        (point) =>
          point.id === pinId &&
          point.active === true &&
          point.seller_id === offer.sellerId,
      );
      if (pinActive) {
        defaults.set(scopeKey, {
          active: true,
          pointId: pinId,
          sourceRow: firstProductRoutingSourceByScope.get(scopeKey) ?? null,
        });
      }
    }

    for (const row of validRoutingRows) {
      if (row.defaultRoute) continue;
      const address = row.address as PickupAddressInput;
      routingEntries.push({
        seller_id: row.sellerId as string,
        sku: row.sku,
        pincodes: row.pincodes,
        active: row.active,
        address: {
          point_name: address.point_name,
          address_1: address.address_1,
          address_2: address.address_2,
          city: address.city,
          state: address.state,
          pincode: address.pincode,
          phone: address.phone,
          hours: address.hours,
        },
      });
      routingEntrySourceRows.push(routingSourceRowByPlanRow.get(row) ?? null);
    }
    for (const [scopeKey, plan] of defaults) {
      const separator = scopeKey.indexOf("|");
      const sellerId = scopeKey.slice(0, separator);
      const skuOrStar = scopeKey.slice(separator + 1);
      routingEntries.push({
        seller_id: sellerId,
        sku: skuOrStar === "*" ? null : skuOrStar,
        pincodes: [],
        active: plan.active,
        ...(plan.address
          ? {
              address: {
                point_name: plan.address.point_name,
                address_1: plan.address.address_1,
                address_2: plan.address.address_2,
                city: plan.address.city,
                state: plan.address.state,
                pincode: plan.address.pincode,
                phone: plan.address.phone,
                hours: plan.address.hours,
              },
            }
          : { point_id: plan.pointId ?? null }),
      });
      routingEntrySourceRows.push(plan.sourceRow);
    }

  }

  const routingActiveFor = async (
    sellerId: string | null,
    sku: string,
  ): Promise<{
    active: boolean;
    sellerId: string | null;
    coveredPoints: CoveredPickupAddress[];
  }> => {
    if (!sellerId || !sku) {
      return { active: false, sellerId: null, coveredPoints: [] };
    }
    const coverageRows = (await coverageForSeller(sellerId)).rows;
    const needsPointIds = routingEntries.some(
      (entry) => entry.seller_id === sellerId && entry.point_id,
    );
    const points = needsPointIds ? (await pickupPointsForSeller(sellerId)).points : [];
    const resolved = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: coverageRows,
      entries: routingEntries,
      mode: routingProvided ? routingMode : "merge",
      points,
    });
    return {
      ...resolved,
      sellerId: resolved.active ? sellerId : null,
    };
  };

  // Resolve the register before applying any routing batch or product row. An
  // unavailable register must never be mistaken for "no routing" at Validate.
  const coverageSellers = new Set(
    rows.map((row) => resolveSellerIdByRaw(row.seller)).filter((id): id is string => Boolean(id)),
  );
  if (routingProvided) {
    for (const sellerId of routingPlan?.sellerIds ?? []) coverageSellers.add(sellerId);
  }
  try {
    for (const row of rows) {
      if (clean(row.seller) || !clean(row.variant_sku)) continue;
      const { data: offers } = await query.graph({
        entity: "offer",
        fields: ["seller_id"],
        filters: { sku: clean(row.variant_sku) },
        pagination: { take: 50, skip: 0 },
      });
      for (const offer of offers ?? []) {
        if (clean(offer.seller_id)) coverageSellers.add(clean(offer.seller_id));
      }
    }
    await Promise.all([...coverageSellers].map(coverageForSeller));
    await Promise.all(
      [...coverageSellers]
        .filter((sellerId) =>
          routingEntries.some((entry) => entry.seller_id === sellerId && entry.point_id),
        )
        .map((sellerId) => pickupPointsForSeller(sellerId)),
    );
  } catch (error) {
    res.status(502).json({
      message: `Pickup routing register unavailable: ${(error as Error).message}. Run Validate again before importing.`,
    } as never);
    return;
  }

  const plannedPickupReadinessErrors = async (
    sellersToCheck: Array<{ seller_id: string; skus: string[] }>,
    pins: Record<string, string>,
  ): Promise<string[]> => {
    const errors: string[] = [];
    const remaining: typeof sellersToCheck = [];
    for (const seller of sellersToCheck) {
      const skusToCheck = seller.skus.length ? seller.skus : [""];
      const contexts = await Promise.all(
        skusToCheck.map((skuToCheck) => routingActiveFor(seller.seller_id, skuToCheck)),
      );
      if (!contexts.some((context) => context.active)) {
        if (
          routingMode === "replace" &&
          routingEntries.some((entry) => entry.seller_id === seller.seller_id)
        ) {
          errors.push(
            `Pickup-only product cannot be published: replacement routing leaves seller ${seller.seller_id} without an active route for ${skusToCheck.join(", ") || "this product"}.`,
          );
        } else {
          remaining.push(seller);
        }
        continue;
      }
      const coverageMode = (await coverageForSeller(seller.seller_id)).coverage_mode;
      if (coverageMode === "legacy") {
        errors.push(
          `Pickup-only product cannot be published: pickup coverage is in legacy mode for seller ${seller.seller_id}.`,
        );
      }
      for (const [index, context] of contexts.entries()) {
        if (context.active && context.coveredPoints.length > 0) continue;
        errors.push(
          `Pickup-only product cannot be published: SKU ${skusToCheck[index] || "(default)"} has no active pickup route for seller ${seller.seller_id}.`,
        );
      }
    }
    if (remaining.length) {
      errors.push(...await pickupReadinessErrors({
        mode: "pickup_only",
        pins: Object.fromEntries(
          remaining
            .filter((seller) => pins[seller.seller_id])
            .map((seller) => [seller.seller_id, pins[seller.seller_id]]),
        ),
        sellers: remaining,
        actorId,
      }));
    }
    return errors;
  };

  const fulfilmentModeClaims = new Map<
    string,
    { signature: ProductFulfilmentMode; row: number }
  >();
  const fulfilmentPickupClaims = new Map<
    string,
    { signature: string; row: number }
  >();
  // Per-row operator note when pickup pincode routing governs the row's seller/SKU.
  const pendingValidateReadinessChecks: Array<{
    rowNumber: number;
    sellers: Array<{ seller_id: string; skus: string[] }>;
    pins: Record<string, string>;
  }> = [];
  const routingNotes = new Map<number, string>();
  const ROUTING_GOVERNED_NOTE =
    "Pickup for this seller/SKU is governed by pincode routing; single pickup pins are never written. Add or edit pickup rows with pickup_service_pincodes in this product CSV to change serviceability.";

  const results: RowResult[] = [];
  // Validate used to mark both copies of a repeated SKU "ready"; apply then
  // failed the second one, so the button promised more than the file could make.
  // Existing-SKU rows are handled per offer below: one row per SKU + seller is allowed
  // (master export emits one row per seller offer), while create rows stay unique by SKU.
  const duplicateRows = new Set(duplicateSkuIndexes(rows));
  const offerRowKeys = new Map<string, number>();
  const createdSkus = new Set<string>();

  // Medusa derives the product handle from the title and rejects a duplicate. Titles that
  // differ only by punctuation ("2.5 µF" vs "25 µF") collide, which used to surface only
  // at apply. Check the same preview here, against the catalogue and within the file.
  const handleRows = await loadAll("product", ["id", "handle", "title"]);
  const handleOwners = new Map<string, { id: string; title: string }>(
    (handleRows ?? []).map((row: any) => [
      String(row.handle ?? "").toLowerCase(),
      { id: String(row.id ?? ""), title: String(row.title ?? row.handle ?? "") },
    ]),
  );
  const fileHandles = new Map<string, { row: number; productId: string | null }>();

  // Configuration preflight: a missing B2B group is a batch-level problem, so
  // fail the rows that need it before anything is written. Otherwise the error
  // surfaces only after the product has been created and published.
  const b2bConfigured = await isB2bPricingConfigured(req.scope);

  // Apply the pickup routing layer only after every catalogue preflight read has
  // succeeded and immediately before the product row loop (pickup-only readiness
  // runs against this coverage). If the product CSV yields no applied rows at
  // all, the batch is rolled back below so routing never lands on its own.
  if (
    routingProvided &&
    mode === "apply" &&
    routingPlan &&
    routingPlan.errors.length === 0 &&
    routingEntries.length > 0
  ) {
    try {
      const applied = await bulkUpsertPickupRouting(
        {
          mode: routingMode,
          sellers: [
            ...new Set([
              ...routingPlan.sellerIds,
              ...sellerWideRoutingSellers,
            ]),
          ],
          entries: routingEntries,
          rows_total: routingIncoming.length,
          rows_error: 0,
          filename: clean(body.routing_filename) || null,
          sha256: clean(body.routing_sha256) || null,
          source: "product_import",
        },
        actorId,
      );
      routingAppliedSummary = {
        batch_id: applied.batch_id,
        points_created: applied.points_created,
        points_reused: applied.points_reused,
        coverage_upserted: applied.coverage_upserted,
        coverage_removed: applied.coverage_removed,
        pins_cleared: 0,
      };
    } catch (error) {
      const failure = error as Error & { statusCode?: number };
      res.status(failure.statusCode === 422 ? 422 : 502).json({
        message: `Pickup pincode routing could not be applied: ${failure.message}`,
        routing: buildRoutingResponse(false),
      } as never);
      return;
    }
  }

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2; // header is line 1
    const sku = clean(row.variant_sku);
    const errors: string[] = [...(productRoutingErrorsByRow.get(rowNumber) ?? [])];
    let createFulfilmentPlan: FulfilmentRowPlan | null = null;

    if (approvedRows && !approvedRows.has(rowNumber)) {
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        errors: ["Row was not validated as ready - run Validate again before importing."],
      });
      continue;
    }
    if (routeOnlyRowIndexes.has(index)) {
      const routeErrors = [...(productRoutingErrorsByRow.get(rowNumber) ?? [])];
      const primaryIndex = routeOnlyPrimaryRowIndex.get(index);
      const primaryRowNumber =
        primaryIndex !== undefined ? primaryIndex + 2 : null;
      const primaryResult =
        primaryRowNumber !== null
          ? results.find((entry) => entry.row === primaryRowNumber)
          : undefined;
      if (primaryResult?.status === "failed") {
        routeErrors.push(
          `Primary product row ${primaryRowNumber} for this SKU failed; fix it before this pickup-routing row can be applied.`,
        );
      }
      if (routeErrors.length === 0 && sku) {
        // The primary row in this same file may change the mode (including new
        // product creation or a switch to delivery_only). Use its explicit mode
        // first so Validate/Apply agree before the primary write happens.
        const primaryRow =
          primaryIndex !== undefined ? rows[primaryIndex] : undefined;
        let effectiveMode: ProductFulfilmentMode | null = primaryRow
          ? parseFulfilmentModeCell(primaryRow.fulfilment_mode).value
          : null;
        if (!effectiveMode) {
          const { data: existingRows } = await query.graph({
            entity: "variant",
            fields: ["id", "product_id"],
            filters: { sku },
            pagination: { take: 1, skip: 0 },
          });
          const existingProductId = (existingRows ?? [])[0]?.product_id;
          if (existingProductId) {
            const { data: productRows } = await query.graph({
              entity: "product",
              fields: ["id", "metadata"],
              filters: { id: existingProductId },
              pagination: { take: 1, skip: 0 },
            });
            const product =
              (productRows ?? []).find(
                (entry: any) => String(entry.id) === String(existingProductId),
              ) ?? (productRows ?? [])[0];
            const parsed = parseProductFulfilmentMetadata(
              product?.metadata ?? null,
            );
            if (parsed.ok) effectiveMode = parsed.config.mode;
          }
        }
        if ((effectiveMode ?? "both") === "delivery_only") {
          routeErrors.push(
            "pickup_service_pincodes requires fulfilment_mode both or pickup_only, not delivery_only",
          );
        }
      }
      results.push({
        row: rowNumber,
        sku,
        status:
          routeErrors.length > 0
            ? "failed"
            : mode === "apply"
              ? "updated"
              : "ready",
        action: "route",
        errors: routeErrors,
      });
      routingNotes.set(
        rowNumber,
        routeErrors.length > 0
          ? ROUTING_GOVERNED_NOTE
          : "Pickup routing row from this CSV; product fields are blank so the product is not changed.",
      );
      continue;
    }
    if (!sku) errors.push("variant_sku is required");
    if (sku && createdSkus.has(sku)) {
      errors.push(`SKU "${sku}" appears more than once in this file - keep one row per SKU`);
    }

    // Existing live variant -> update the SKU in place instead of rejecting it.
    let existingVariant: { id?: string; product_id?: string | null } | null = null;
    if (sku) {
      const { data: existing } = await query.graph({
        entity: "variant",
        fields: ["id", "sku", "product_id"],
        filters: { sku },
        pagination: { take: 1, skip: 0 },
      });
      existingVariant = (existing ?? [])[0] ?? null;
    }
    if (existingVariant?.id && existingVariant.product_id) {
      const variantId = String(existingVariant.id);
      const productId = String(existingVariant.product_id);
      const sellerRaw = clean(row.seller);
      const sellerKey = sellerRaw
        ? sellerIdByName.get(sellerRaw.toLowerCase()) ??
          sellerIdByLowerId.get(sellerRaw.toLowerCase()) ??
          sellerRaw.toLowerCase()
        : "*";
      const compositeKey = `${sku.toLowerCase()}||${sellerKey}`;
      const duplicateRow = offerRowKeys.get(compositeKey);
      if (duplicateRow) {
        results.push({
          row: rowNumber,
          sku,
          status: "failed",
          action: "update",
          errors: [
            ...errors,
            `SKU "${sku}" appears more than once in this file for the same seller (row ${duplicateRow}) - keep one row per SKU and seller`,
          ],
        });
        continue;
      }
      offerRowKeys.set(compositeKey, rowNumber);
      let snapshot: Awaited<ReturnType<typeof loadExistingUpdateSnapshot>> | null = null;
      try {
        snapshot = await loadExistingUpdateSnapshot(req.scope, {
          variantId,
          productId,
          sku,
        });
      } catch (error) {
        results.push({
          row: rowNumber,
          sku,
          status: "failed",
          action: "update",
          errors: [...errors, (error as Error).message],
        });
        continue;
      }

      if (
        hasPickupServiceCell(row as unknown as Record<string, unknown>) &&
        (parseFulfilmentModeCell(row.fulfilment_mode).value ??
          snapshot.fulfilment?.mode ??
          "both") === "delivery_only"
      ) {
        const message =
          "pickup_service_pincodes requires fulfilment_mode both or pickup_only, not delivery_only";
        if (!errors.includes(message)) errors.push(message);
      }

      const providedTitle = clean(row.product_title);
      const titleChanged = Boolean(providedTitle && providedTitle !== snapshot.title);
      const effectiveTitle = providedTitle || snapshot.title;
      const previewHandle = effectiveTitle ? productHandlePreview(effectiveTitle) : "";
      // Only a changed title can create a new handle collision. Two live products may already
      // share a preview handle while carrying distinct real handles ("2.5 µF" vs "25 µF");
      // re-importing their unchanged titles must not be blocked as a collision.
      if (previewHandle && titleChanged) {
        const owner = handleOwners.get(previewHandle);
        if (owner && owner.id !== productId) {
          errors.push(
            `product title produces the handle "${previewHandle}", already used by "${owner.title}" - change the title`,
          );
        }
        const previous = fileHandles.get(previewHandle);
        if (previous && previous.productId !== productId) {
          errors.push(
            `product title produces the same handle as row ${previous.row} ("${previewHandle}")`,
          );
        } else if (!previous) {
          fileHandles.set(previewHandle, { row: rowNumber, productId });
        }
      }

      const { data: offerRowsForSku } = await query.graph({
        entity: "offer",
        fields: ["seller_id"],
        filters: { sku },
        pagination: { take: 50, skip: 0 },
      });
      const rowSellerCandidate =
        resolveSellerIdByRaw(row.seller) ??
        snapshot.variantOffers.find(
          (offer) =>
            clean(offer.sku).toUpperCase() === sku.trim().toUpperCase(),
        )?.sellerId ??
        snapshot.variantOffers[0]?.sellerId ??
        snapshot.variants.find(
          (variant) => variant.id === snapshot.variantId,
        )?.sellerId ??
        null;
      const rowRouting = await routingActiveFor(rowSellerCandidate, sku);
      if (rowRouting.active) routingNotes.set(rowNumber, ROUTING_GOVERNED_NOTE);
      const context: UpdatePlanContext = {
        categoryIdByName,
        sellerIdByName,
        sellerIdByLowerId,
        sellersWithStockLocation,
        channels: (channels ?? []) as SalesChannelOption[],
        configuredStorefrontId: process.env.MEDUSA_B2C_SALES_CHANNEL_ID?.trim() || null,
        b2bConfigured,
        offerSellerIdsForSku: new Set(
          (offerRowsForSku ?? []).map((offer: any) => String(offer.seller_id)),
        ),
        routingActive: rowRouting.active,
        routingSellerId: rowRouting.sellerId,
        routingCoveredPoints: rowRouting.coveredPoints,
        routingExplicit: hasPickupServiceCell(
          row as unknown as Record<string, unknown>,
        ),
      };
      const requestedVideoUrl = clean(row.video_url);
      const currentVariantVideo =
        snapshot.variants.find((variant) => variant.id === snapshot.variantId)?.videoUrl ?? null;
      if (
        requestedVideoUrl &&
        requestedVideoUrl.toUpperCase() !== VIDEO_REMOVE_TOKEN &&
        isHttpUrl(requestedVideoUrl) &&
        requestedVideoUrl !== currentVariantVideo
      ) {
        try {
          const validated = await validateProductVideoUrl(requestedVideoUrl);
          row.video_duration_seconds = String(validated.durationSeconds);
        } catch (error) {
          errors.push((error as Error).message);
        }
      }
      if (
        !rowRouting.active &&
        rowNeedsPickupRegister(row, snapshot.fulfilment?.mode ?? "both")
      ) {
        const sellerRawForPickup = clean(row.seller);
        const requestedSellerForPickup = sellerRawForPickup
          ? sellerIdByName.get(sellerRawForPickup.toLowerCase()) ??
            sellerIdByLowerId.get(sellerRawForPickup.toLowerCase()) ??
            null
          : null;
        const sellerIdsToLoad = [
          ...new Set(
            [
              ...snapshot.variantOffers.map((offer) => offer.sellerId),
              ...snapshot.variants.map((variant) => variant.sellerId),
              requestedSellerForPickup,
            ].filter((value): value is string => Boolean(value)),
          ),
        ];
        try {
          const points: PickupPointRecord[] = [];
          let coverageMode: "legacy" | "pilot" | "enforced" | null = null;
          for (const sellerIdToLoad of sellerIdsToLoad) {
            const register = await pickupPointsForSeller(sellerIdToLoad);
            points.push(...register.points);
            coverageMode = register.coverage_mode;
          }
          snapshot.pickupPoints = points;
          snapshot.pickupCoverageMode = coverageMode;
        } catch (error) {
          errors.push(
            `Pickup register unavailable: ${(error as Error).message}`,
          );
        }
      }
      const plan = planExistingSkuUpdate(row, snapshot, context);
      for (const message of plan.errors) {
        if (!errors.includes(message)) errors.push(message);
      }
      const fulfilmentPlan = plan.fulfilmentPlan ?? null;
      if (
        rowRouting.active &&
        errors.length === 0 &&
        fulfilmentPlan?.errors.length === 0 &&
        rowHasPickupCells(row) &&
        fulfilmentPlan.effectiveMode !== "delivery_only"
      ) {
        routingNotes.set(
          rowNumber,
          hasPickupServiceCell(row as unknown as Record<string, unknown>)
            ? `Pickup routing from this CSV row ${mode === "apply" ? "was applied" : "will be applied"} for this SKU; no single pin is written.`
            : "Pickup address matched an active covered point; serviceability is governed by the SKU routing table and no single pin is written.",
        );
      }
      if (errors.length === 0 && fulfilmentPlan) {
        if (fulfilmentPlan.modeSignature) {
          const existingClaim = fulfilmentModeClaims.get(productId);
          if (
            existingClaim &&
            existingClaim.signature !== fulfilmentPlan.modeSignature
          ) {
            errors.push(
              `fulfilment_mode "${fulfilmentPlan.modeSignature}" conflicts with row ${existingClaim.row} for this product - keep fulfilment columns identical for every row of the same product`,
            );
          }
        }
        if (fulfilmentPlan.pickupSignature && fulfilmentPlan.assignmentSellerId) {
          const key = `${productId}|${fulfilmentPlan.assignmentSellerId}`;
          const existingClaim = fulfilmentPickupClaims.get(key);
          if (
            existingClaim &&
            existingClaim.signature !== fulfilmentPlan.pickupSignature
          ) {
            errors.push(
              `Pickup point/address values conflict with row ${existingClaim.row} for the same product and seller - keep one consistent pickup setting`,
            );
          }
        }
        if (
          errors.length === 0 &&
          fulfilmentPlan.effectiveMode === "pickup_only"
        ) {
          const currentFulfilment = snapshot.fulfilment ?? {
            mode: "both" as const,
            pickup_point_by_seller: {},
            configuration_error: null,
          };
          const pins = { ...currentFulfilment.pickup_point_by_seller };
          if (fulfilmentPlan.assignmentSellerId) {
            const pinSeller = fulfilmentPlan.assignmentSellerId;
            if (fulfilmentPlan.routingActive) {
              delete pins[pinSeller];
            } else if (fulfilmentPlan.matchedPointId) {
              pins[pinSeller] = fulfilmentPlan.matchedPointId;
            } else if (fulfilmentPlan.pendingAddress) {
              pins[pinSeller] = PENDING_PICKUP_POINT;
            } else if (fulfilmentPlan.cleared) {
              delete pins[pinSeller];
            }
          }
          const effectiveSellerForVariant =
            plan.sellerChange?.toSellerId ??
            snapshot.variantOffers.find(
              (offer) => offer.offerId === plan.matchedOfferId,
            )?.sellerId ??
            snapshot.variants.find(
              (variant) => variant.id === snapshot.variantId,
            )?.sellerId ??
            "";
          const sellersForReadiness = groupSellerSkus(
            snapshot.variants.map((variant) => ({
              seller_id:
                variant.id === snapshot.variantId
                  ? effectiveSellerForVariant
                  : variant.sellerId,
              sku: variant.sku,
            })),
          );
          // Validate predicts the routing CSV's coverage effect before it is
          // written; Apply checks the committed register after the routing batch.
          if (mode === "validate" && routingProvided) {
            pendingValidateReadinessChecks.push({
              rowNumber,
              sellers: sellersForReadiness,
              pins,
            });
          } else {
            const readinessErrors = await pickupReadinessErrors({
              mode: "pickup_only",
              pins,
              sellers: sellersForReadiness,
              actorId,
            });
            errors.push(...readinessErrors);
          }
        }
      }
      if (plan.sellerChange && errors.length === 0) {
        const transferProblem = await preflightSellerTransfer(req.scope, {
          sku,
          fromSellerId: plan.sellerChange.fromSellerId,
          toSellerId: plan.sellerChange.toSellerId,
        });
        if (transferProblem) errors.push(transferProblem);
      } else if (
        !plan.sellerChange &&
        plan.stockQuantity !== null &&
        plan.matchedOfferId &&
        errors.length === 0
      ) {
        const stockSellerId =
          snapshot.variantOffers.find((offer) => offer.offerId === plan.matchedOfferId)
            ?.sellerId ??
          snapshot.variants.find((variant) => variant.id === snapshot.variantId)?.sellerId ??
          "";
        if (stockSellerId) {
          const stockProblem = await preflightSetSellerStock(req.scope, stockSellerId, sku);
          if (stockProblem) errors.push(stockProblem);
        }
      }
      if (errors.length > 0) {
        results.push({ row: rowNumber, sku, status: "failed", action: "update", errors });
        continue;
      }
      if (fulfilmentPlan?.modeSignature && !fulfilmentModeClaims.has(productId)) {
        fulfilmentModeClaims.set(productId, {
          signature: fulfilmentPlan.modeSignature,
          row: rowNumber,
        });
      }
      if (
        fulfilmentPlan?.pickupSignature &&
        fulfilmentPlan.assignmentSellerId
      ) {
        const key = `${productId}|${fulfilmentPlan.assignmentSellerId}`;
        if (!fulfilmentPickupClaims.has(key)) {
          fulfilmentPickupClaims.set(key, {
            signature: fulfilmentPlan.pickupSignature,
            row: rowNumber,
          });
        }
      }
      if (mode === "validate") {
        results.push({ row: rowNumber, sku, status: "ready", action: "update", errors: [] });
        continue;
      }
      try {
        const applied = await applyPlannedSkuUpdate(req.scope, plan, snapshot, actorId);
        results.push({
          row: rowNumber,
          sku,
          status: "updated",
          action: "update",
          product_id: applied.productId,
          errors: [],
        });
      } catch (error) {
        const { body: failure } = studioErrorResponse(error);
        results.push({
          row: rowNumber,
          sku,
          status: "failed",
          action: "update",
          errors: [failure.message],
          media_committed: true,
        });
      }
      continue;
    }
    if (existingVariant?.id) {
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        errors: [...errors, `SKU "${sku}" already exists - edit that product in the studio`],
      });
      continue;
    }
    if (duplicateRows.has(index)) {
      errors.push(`SKU "${sku}" appears more than once in this file - keep one row per SKU`);
    }

    const title = clean(row.product_title);
    const previewHandle = title ? productHandlePreview(title) : "";
    if (previewHandle) {
      const owner = handleOwners.get(previewHandle);
      if (owner) {
        errors.push(
          `product title produces the handle "${previewHandle}", already used by "${owner.title}" - change the title`,
        );
      }
      const previousRow = fileHandles.get(previewHandle);
      if (previousRow) {
        errors.push(
          `product title produces the same handle as row ${previousRow.row} ("${previewHandle}")`,
        );
      } else {
        fileHandles.set(previewHandle, { row: rowNumber, productId: null });
      }
    }
    const variantName = clean(row.variant_name) || "Default";
    const categoryName = clean(row.category);
    const sellerName = clean(row.seller);
    const listMajor = clean(row.b2c_list_price);
    const sellingMajor = clean(row.b2c_selling_price);

    if (!title) errors.push("product_title is required");
    if (!variantName) errors.push("variant_name is required");
    if (!categoryName) errors.push("category is required");
    if (!sellerName) errors.push("seller is required");
    if (!listMajor) errors.push("b2c_list_price is required");
    if (!sellingMajor) errors.push("b2c_selling_price is required");

    const categoryId = categoryIdByName.get(categoryName.toLowerCase());
    const sellerId =
      sellerIdByName.get(sellerName.toLowerCase()) ??
      ((sellers ?? []).find(
        (row: any) => String(row.id).toLowerCase() === sellerName.toLowerCase(),
      )?.id as string | undefined);
    const listMinor = moneyMinor(listMajor);
    const sellingMinor = moneyMinor(sellingMajor);

    if (categoryName && !categoryId) {
      errors.push(`category "${categoryName}" was not found`);
    }
    if (sellerName && !sellerId) {
      errors.push(`seller "${sellerName}" was not found`);
    }
    if (listMajor && listMinor === null) {
      errors.push("b2c_list_price must be a positive number");
    }
    if (sellingMajor && sellingMinor === null) {
      errors.push("b2c_selling_price must be a positive number");
    }
    // Prices below one paisa round to zero minor units and are rejected later
    // by the pricing guard, after the product exists. Fail them in preflight.
    if (listMinor !== null && listMinor < 1) {
      errors.push("b2c_list_price must be at least 0.01");
    }
    if (sellingMinor !== null && sellingMinor < 1) {
      errors.push("b2c_selling_price must be at least 0.01");
    }
    if (listMinor !== null && sellingMinor !== null && sellingMinor > listMinor) {
      errors.push("b2c_selling_price cannot exceed b2c_list_price");
    }

    // Resolve the channel in preflight (apply reuses the same answer). A row
    // that cannot be placed in a channel must fail here: creating it anyway
    // publishes a product that no storefront page can open.
    const channelPlan = resolveImportChannels({
      requested: row.channel,
      channels: (channels ?? []) as SalesChannelOption[],
      configuredStorefrontId:
        process.env.MEDUSA_B2C_SALES_CHANNEL_ID?.trim() || null,
    });
    if (!channelPlan.ok) errors.push(channelPlan.error);

    // A blank cell means "keep the starter stock"; only an explicit number
    // overrides it. Reading a blank as 0 imported every product as out of
    // stock while the row still reported success.
    const stock = parseImportStock(row.stock_quantity);
    if (stock.error) errors.push(stock.error);

    // Per-SKU media: up to 3 images + 1 video. New canonical columns win; legacy
    // image_url / variant_image_url map to images 1 and 2.
    const newImageColumns = [row.image_url_1, row.image_url_2, row.image_url_3].map(clean);
    const hasNewImageColumn = newImageColumns.some(Boolean);
    const legacyCover = clean(row.image_url);
    const legacyVariantImage = clean(row.variant_image_url);
    let images: string[] = [];
    if (hasNewImageColumn) {
      const candidate: string[] = [];
      newImageColumns.forEach((value, index) => {
        if (!value) return;
        if (!isHttpUrl(value)) {
          errors.push(`image_url_${index + 1} must be an http(s) URL`);
          return;
        }
        candidate.push(value);
      });
      images = uniqueMediaUrls(candidate);
    } else {
      if (legacyCover && !isHttpUrl(legacyCover)) {
        errors.push("image_url must be an http(s) URL");
      }
      if (legacyVariantImage && !isHttpUrl(legacyVariantImage)) {
        errors.push("variant_image_url must be an http(s) URL");
      }
      images = uniqueMediaUrls([legacyCover, legacyVariantImage]);
    }
    const videoRaw = clean(row.video_url);
    let videoUrl: string | null = null;
    let videoDurationSeconds: number | null = null;
    if (videoRaw && videoRaw.toUpperCase() !== VIDEO_REMOVE_TOKEN) {
      if (!isHttpUrl(videoRaw)) {
        errors.push(`video_url must be an http(s) URL (or ${VIDEO_REMOVE_TOKEN} to clear it)`);
      } else {
        videoUrl = videoRaw;
        try {
          const validated = await validateProductVideoUrl(videoRaw);
          videoDurationSeconds = validated.durationSeconds;
        } catch (error) {
          errors.push((error as Error).message);
        }
      }
    }

    // Local file references are resolved by the admin page before import. A
    // raw filename reaching the API means the upload step was skipped; storing
    // it as a URL would produce a broken product image.
    for (const column of [
      "image_file",
      "variant_image_file",
      "image_file_1",
      "image_file_2",
      "image_file_3",
    ] as const) {
      const file = clean(row[column]);
      if (file) {
        errors.push(
          `${column} "${file}" must be uploaded before import; select it in the Images step.`,
        );
      }
    }
    const videoFile = clean(row.video_file);
    if (videoFile) {
      errors.push(
        `video_file "${videoFile}" must be uploaded before import; select it in the Images step.`,
      );
    }

    const gstFlag = parseGstFlag(row.b2c_gst_inclusive);
    if (gstFlag.error) errors.push(gstFlag.error);
    const codFlag = parseCodAllowedFlag(row.cod_allowed);
    if (codFlag.error) errors.push(codFlag.error);
    const createCodAllowed = codFlag.value ?? true;

    // Validate B2B columns before any write. Apply mode must fail here too, or a bad tier would
    // throw after the product and B2C price were already created.
    const b2b = parseImportB2bPricing(row);
    errors.push(...b2b.errors);
    if (b2b.pricing && !b2bConfigured) {
      errors.push(
        "B2B Trade Customers group is not configured. Create it under Settings -> Customer groups before importing B2B pricing.",
      );
    }

    // Fulfilment columns for a new product (defaults to both when blank).
    let createPickupPoints: PickupPointRecord[] = [];
    const createRouting = sellerId
      ? await routingActiveFor(sellerId, sku)
      : { active: false, sellerId: null, coveredPoints: [] as CoveredPickupAddress[] };
    if (createRouting.active) routingNotes.set(rowNumber, ROUTING_GOVERNED_NOTE);
    if (sellerId && !createRouting.active && rowNeedsPickupRegister(row, "both")) {
      try {
        createPickupPoints = (await pickupPointsForSeller(sellerId)).points;
      } catch (error) {
        errors.push(`Pickup register unavailable: ${(error as Error).message}`);
      }
    }
    createFulfilmentPlan = planFulfilmentRow({
      row: row as unknown as Record<string, string | undefined>,
      sellerId: sellerId ?? null,
      current: null,
      points: createPickupPoints,
      routingActive: createRouting.active,
      routingSellerId: createRouting.sellerId,
      coveredPoints: createRouting.coveredPoints,
      routingExplicit: hasPickupServiceCell(
        row as unknown as Record<string, unknown>,
      ),
    });
    if (
      createRouting.active &&
      errors.length === 0 &&
      createFulfilmentPlan.errors.length === 0 &&
      rowHasPickupCells(row) &&
      createFulfilmentPlan.effectiveMode !== "delivery_only"
    ) {
      routingNotes.set(
        rowNumber,
        hasPickupServiceCell(row as unknown as Record<string, unknown>)
          ? `Pickup routing from this CSV row ${mode === "apply" ? "was applied" : "will be applied"} for this SKU; no single pin is written.`
          : "Pickup address matched an active covered point; serviceability is governed by the SKU routing table and no single pin is written.",
      );
    }
    for (const message of createFulfilmentPlan.errors) {
      if (!errors.includes(message)) errors.push(message);
    }
    if (errors.length === 0 && createFulfilmentPlan.effectiveMode === "pickup_only") {
      const pins: Record<string, string> = {};
      if (sellerId && !createFulfilmentPlan.routingActive) {
        if (createFulfilmentPlan.matchedPointId) {
          pins[sellerId] = createFulfilmentPlan.matchedPointId;
        } else if (createFulfilmentPlan.pendingAddress) {
          pins[sellerId] = PENDING_PICKUP_POINT;
        }
      }
      if (mode === "validate" && routingProvided) {
        pendingValidateReadinessChecks.push({
          rowNumber,
          sellers: sellerId ? [{ seller_id: sellerId, skus: sku ? [sku] : [] }] : [],
          pins,
        });
      } else {
        const readinessErrors = await pickupReadinessErrors({
          mode: "pickup_only",
          pins,
          sellers: sellerId ? [{ seller_id: sellerId, skus: sku ? [sku] : [] }] : [],
          actorId,
        });
        errors.push(...readinessErrors);
      }
    }

    if (sku) {
      // Soft-deleted products keep their inventory item and offer. A new variant
      // can pass the variant check above and still fail during offer provisioning on the
      // unique inventory SKU, leaving a created product behind.
      const { data: inventoryRows } = await query.graph({
        entity: "inventory_item",
        fields: ["id", "sku"],
        filters: { sku },
        pagination: { take: 1, skip: 0 },
      });
      if ((inventoryRows ?? []).length > 0) {
        errors.push(
          `SKU "${sku}" is still held by an existing inventory item - remove the old offer or use a new SKU`,
        );
      }

      if (sellerId) {
        const { data: offerRows } = await query.graph({
          entity: "offer",
          fields: ["id", "sku"],
          filters: { sku, seller_id: sellerId },
          pagination: { take: 1, skip: 0 },
        });
        if ((offerRows ?? []).length > 0) {
          errors.push(`SKU "${sku}" is already listed by this seller`);
        }
      }
    }

    if (errors.length > 0) {
      results.push({ row: rowNumber, sku, status: "failed", action: "create", errors });
      continue;
    }
    if (mode === "validate") {
      results.push({ row: rowNumber, sku, status: "ready", action: "create", errors: [] });
      continue;
    }

    let createdProductId: string | null = null;
    try {
      const input: StudioSaveInput = {
        title,
        subtitle: clean(row.card_subtitle) || null,
        description: clean(row.description) || null,
        category_id: categoryId ?? null,
        brand: clean(row.brand) || null,
        manufacturer: clean(row.manufacturer) || null,
        model_number: clean(row.model_number) || null,
        product_type: clean(row.product_type) || null,
        hsn_code: clean(row.hsn_code) || null,
        unit_of_measure: clean(row.unit_of_measure) || null,
        thumbnail: images[0] ?? null,
        // A seller-created product is linked at product level, so the seller portal can find it.
        // CSV import is admin-run and must set the same link explicitly, with an audit reason.
        seller_id: sellerId,
        seller_provision_reason: `CSV import (${sku})`,
        tags: clean(row.tags) ? decodeTagsCell(clean(row.tags)) : [],
        specifications: parseSpecs(clean(row.specifications)),
        variants: [
          {
            title: variantName,
            sku,
            details: clean(row.variant_description) || variantName,
            image_url: images[0] ?? null,
            images,
            video_url: videoUrl,
            video_duration_seconds: videoDurationSeconds,
            seller_id: sellerId,
          },
        ],
        // Resolved in preflight so validate and apply agree. Never empty:
        // a product with no channel is published but invisible.
        sales_channel_ids: channelPlan.ok ? channelPlan.ids : [],
        ...(createFulfilmentPlan?.saveInput
          ? { fulfilment: createFulfilmentPlan.saveInput }
          : {}),
      };

      const saved = await saveStudioProduct(
        req.scope,
        "admin",
        actorId,
        null,
        null,
        input,
      );
      const productId = saved.product.id;
      createdProductId = productId;
      const offer = (saved.product.offers ?? []).find(
        (candidate: { sku?: string; id?: string }) =>
          candidate.sku === sku && candidate.id,
      );

      if (!offer?.id) {
        throw new StudioError(
          500,
          "Product was created but its seller offer was not provisioned.",
        );
      }

      // Price rows store major units (Medusa money contract); this API's boundary
      // is minor units, so pass the paise value and let updateOfferPricing convert.
      await updateOfferPricing(req.scope, offer.id, [
        { amount: sellingMinor!, currency_code: "inr" },
      ], {
        list_price_minor: listMinor!,
        gst_inclusive: gstFlag.value ?? true,
        cod_allowed: createCodAllowed,
        enforce_policy: true,
        starts_at: null,
        ends_at: null,
      });

      if (b2b.pricing) {
        await saveB2bPricing(req.scope, offer.id, {
          ...b2b.pricing,
          starts_at: null,
          ends_at: null,
          gst_inclusive: true,
          reason: `CSV import (${sku})`,
        });
      }

      if (stock.value !== null) {
        // An explicit stock cell (including 0) must be committed; otherwise the row must fail
        // and roll back instead of silently reporting success with the starter stock.
        await setSellerStock(req.scope, sellerId!, sku, stock.value);
      }

      createdSkus.add(sku);
      results.push({
        row: rowNumber,
        sku,
        status: "created",
        action: "create",
        product_id: productId,
        errors: [],
      });
    } catch (error) {
      const { body: failure } = studioErrorResponse(error);
      // A row that reports "failed" must not leave a published product behind.
      // Delete the partial product so the operator can correct the row and
      // retry with the same SKU instead of hunting for an orphan in the studio.
      let rollbackNote = "";
      if (createdProductId) {
        const createdId = createdProductId;
        try {
          await deleteProductsWorkflow(req.scope).run({
            input: { ids: [createdId] },
          } as never);
          createdProductId = null;
          rollbackNote =
            " The partially created product was unpublished and removed from the storefront. Its variant, offer and inventory item remain, so the SKU is still reserved - use a new SKU to retry this row.";
        } catch (rollbackError) {
          console.warn(
            "[product-import] rollback failed:",
            (rollbackError as Error).message,
          );
          rollbackNote = ` The product ${createdId} was created before this step failed and could not be rolled back - review it in Product Studio.`;
        }
      }
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        action: "create",
        ...(createdProductId ? { product_id: createdProductId } : {}),
        errors: [`${failure.message}${rollbackNote}`],
        media_committed: true,
      });
    }
  }

  // Validate must not promise pickup-only readiness from routing rows that
  // belong to a product row that failed validation in this same file. Apply
  // filters routing input by approved rows; mirror that subset before final
  // pickup-only readiness checks.
  if (
    mode === "validate" &&
    routingProvided &&
    pendingValidateReadinessChecks.length > 0
  ) {
    for (
      let pass = 0;
      pass <= pendingValidateReadinessChecks.length;
      pass += 1
    ) {
      const readyRows = new Set(
        results.filter((row) => row.status === "ready").map((row) => row.row),
      );
      const keptEntries: BulkRoutingEntryInput[] = [];
      const keptSources: Array<number | null> = [];
      routingEntries.forEach((entry, entryIndex) => {
        const sourceRow = routingEntrySourceRows[entryIndex];
        if (
          sourceRow === null ||
          sourceRow === undefined ||
          readyRows.has(sourceRow)
        ) {
          keptEntries.push(entry);
          keptSources.push(sourceRow ?? null);
        }
      });
      routingEntries.splice(0, routingEntries.length, ...keptEntries);
      routingEntrySourceRows.splice(0, routingEntrySourceRows.length, ...keptSources);
      let changed = false;
      for (const check of pendingValidateReadinessChecks) {
        const result = results.find((entry) => entry.row === check.rowNumber);
        if (!result || result.status !== "ready") continue;
        const readinessErrors = await plannedPickupReadinessErrors(
          check.sellers,
          check.pins,
        );
        if (readinessErrors.length > 0) {
          result.status = "failed";
          for (const message of readinessErrors) {
            if (!result.errors.includes(message)) result.errors.push(message);
          }
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  const failedResultRows = new Set(
    results.filter((row) => row.status === "failed").map((row) => row.row),
  );
  const failedProductRoutingRows = new Set<number>();
  for (const rowNumber of new Set(routingSourceRowByPlanRow.values())) {
    if (failedResultRows.has(rowNumber)) {
      failedProductRoutingRows.add(rowNumber);
      failedRoutingSourceRows.add(rowNumber);
    }
  }

  // A row approved at Validate can still fail during Apply (DB/runtime errors).
  // Remove its routing writes before reporting it skipped: roll the batch back
  // and re-apply only entries whose product row succeeded (or legacy rows).
  if (
    mode === "apply" &&
    routingAppliedSummary &&
    failedProductRoutingRows.size > 0
  ) {
    const failedBatchId = routingAppliedSummary.batch_id;
    try {
      await rollbackPickupRoutingBatch(failedBatchId, actorId);
      const remainingEntries = routingEntries.filter((_, index) => {
        const sourceRow = routingEntrySourceRows[index];
        return sourceRow === null || sourceRow === undefined || !failedProductRoutingRows.has(sourceRow);
      });
      if (remainingEntries.length > 0) {
        const reapplied = await bulkUpsertPickupRouting(
          {
            mode: "merge",
            sellers: [
              ...new Set([
                ...routingPlan?.sellerIds ?? [],
                ...sellerWideRoutingSellers,
              ]),
            ],
            entries: remainingEntries,
            rows_total: routingIncoming.length,
            rows_error: 0,
            filename: clean(body.routing_filename) || null,
            sha256: clean(body.routing_sha256) || null,
            source: "product_import",
          },
          actorId,
        );
        routingAppliedSummary = {
          batch_id: reapplied.batch_id,
          points_created: reapplied.points_created,
          points_reused: reapplied.points_reused,
          coverage_upserted: reapplied.coverage_upserted,
          coverage_removed: reapplied.coverage_removed,
          pins_cleared: 0,
        };
        routingWarnings.push(
          `Pickup routing batch ${failedBatchId} was rolled back and re-applied without failed product row(s) ${[...failedProductRoutingRows].join(", ")}.`,
        );
      } else {
        routingAppliedSummary = null;
        routingWarnings.push(
          `Pickup routing batch ${failedBatchId} was rolled back because its product row(s) failed: ${[...failedProductRoutingRows].join(", ")}.`,
        );
      }
    } catch (error) {
      routingWarnings.push(
        `Pickup routing batch ${failedBatchId} could not be rolled back/re-applied after failed product row(s) ${[...failedProductRoutingRows].join(", ")}: ${(error as Error).message}`,
      );
    }
  }

  // Safety net: when a product CSV was supplied and every product row failed,
  // roll the routing batch back so coverage is never left applied on its own.
  if (
    mode === "apply" &&
    routingAppliedSummary &&
    rows.length > 0 &&
    results.filter(
      (row) => row.status === "created" || row.status === "updated",
    ).length === 0
  ) {
    const batchId = routingAppliedSummary.batch_id;
    try {
      await rollbackPickupRoutingBatch(batchId, actorId);
      routingWarnings.push(
        `Pickup routing batch ${batchId} was rolled back because no product rows were applied.`,
      );
      routingAppliedSummary = null;
    } catch (error) {
      routingWarnings.push(
        `Pickup routing batch ${batchId} could not be rolled back after all product rows failed: ${(error as Error).message}`,
      );
    }
  }

  // Clear single product pins for every existing SKU × seller now governed by
  // pincode routing (default coverage rows were written before the row loop).
  if (
    mode === "apply" &&
    routingProvided &&
    routingPlan &&
    routingPlan.errors.length === 0 &&
    routingAppliedSummary &&
    routingAffectedOffers.length > 0
  ) {
    const affectedByProduct = new Map<string, Set<string>>();
    for (const offer of routingAffectedOffers) {
      if (
        offer.sourceRows.length > 0 &&
        offer.sourceRows.every((rowNumber) =>
          failedProductRoutingRows.has(rowNumber),
        )
      ) {
        continue;
      }
      const set = affectedByProduct.get(offer.productId) ?? new Set<string>();
      set.add(offer.sellerId);
      affectedByProduct.set(offer.productId, set);
    }
    let pinsCleared = 0;
    for (const [productId, sellerIds] of affectedByProduct) {
      try {
        const { data: productData } = await query.graph({
          entity: "product",
          fields: ["id", "metadata"],
          filters: { id: productId },
          pagination: { take: 1, skip: 0 },
        });
        const product = (productData ?? [])[0] as
          | { id?: string; metadata?: Record<string, unknown> | null }
          | undefined;
        if (!product) continue;
        const metadata = (product.metadata ?? {}) as Record<string, unknown>;
        const parsed = parseProductFulfilmentMetadata(metadata);
        if (!parsed.ok) continue;
        const pins = { ...parsed.config.pickup_point_by_seller };
        let changed = false;
        for (const sellerId of sellerIds) {
          if (pins[sellerId]) {
            delete pins[sellerId];
            changed = true;
            pinsCleared += 1;
          }
        }
        if (!changed) continue;
        await updateProductsWorkflow(req.scope).run({
          input: {
            selector: { id: productId },
            update: {
              metadata: {
                ...metadata,
                [PRODUCT_FULFILMENT_METADATA_KEY]: serializeProductFulfilmentConfig({
                  ...parsed.config,
                  pickup_point_by_seller: pins,
                }),
              },
            },
          },
        } as never);
      } catch (error) {
        routingWarnings.push(
          `Could not clear single pickup pin on product ${productId}: ${(error as Error).message}`,
        );
      }
    }
    routingAppliedSummary = { ...routingAppliedSummary, pins_cleared: pinsCleared };
  }

  const created = results.filter((row) => row.status === "created").length;
  const updated = results.filter((row) => row.status === "updated").length;
  const ready = results.filter((row) => row.status === "ready").length;
  const failed = results.filter((row) => row.status === "failed").length;
  for (const result of results) {
    const info = routingNotes.get(result.row);
    if (info) {
      result.routing_governed = true;
      result.routing_note = info;
    }
  }
  res.json({
    mode,
    totals: { rows: results.length, created, updated, ready, failed },
    results,
    ...(routingProvided ? { routing: buildRoutingResponse(mode === "apply") } : {}),
  } as never);
}
