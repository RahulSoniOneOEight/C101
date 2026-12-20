import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { deleteProductsWorkflow } from "@medusajs/core-flows";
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
  parseFulfilmentModeCell,
  type ProductFulfilmentMode,
} from "../../../../lib/product-fulfilment";
import {
  planFulfilmentRow,
  removedPickupColumnsInRows,
  type FulfilmentRowPlan,
} from "../../../../lib/product-import-fulfilment";
import {
  checkPickupFulfilment,
  fetchPickupPointsForSeller,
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
};

type RowResult = {
  row: number;
  sku: string;
  /** ready = validated; created = new product; updated = existing SKU updated in place. */
  status: "ready" | "created" | "updated" | "failed";
  /** Whether the row creates a new product or updates the existing SKU. */
  action?: "create" | "update";
  product_id?: string;
  errors: string[];
  /** True when an apply failure happened after media could already have been saved. */
  media_committed?: boolean;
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
  if (rows.length === 0) {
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
  const approvedRows =
    mode === "apply" && Array.isArray(body.approved_rows)
      ? new Set(
          body.approved_rows
            .map((value) => Number(value))
            .filter((value) => Number.isInteger(value) && value >= 2),
        )
      : null;
  const [categories, sellers, channels] = await Promise.all([
    loadAll("product_category", ["id", "name"]),
    loadAll("seller", ["id", "name", "stock_locations.id"], 200),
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
  const fulfilmentModeClaims = new Map<
    string,
    { signature: ProductFulfilmentMode; row: number }
  >();
  const fulfilmentPickupClaims = new Map<
    string,
    { signature: string; row: number }
  >();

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

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2; // header is line 1
    const sku = clean(row.variant_sku);
    const errors: string[] = [];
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
      if (rowNeedsPickupRegister(row, snapshot.fulfilment?.mode ?? "both")) {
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
            if (fulfilmentPlan.matchedPointId) {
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
          const readinessErrors = await pickupReadinessErrors({
            mode: "pickup_only",
            pins,
            sellers: sellersForReadiness,
            actorId,
          });
          errors.push(...readinessErrors);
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
    if (sellerId && rowNeedsPickupRegister(row, "both")) {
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
    });
    for (const message of createFulfilmentPlan.errors) {
      if (!errors.includes(message)) errors.push(message);
    }
    if (errors.length === 0 && createFulfilmentPlan.effectiveMode === "pickup_only") {
      const pins: Record<string, string> = {};
      if (sellerId && createFulfilmentPlan.matchedPointId) {
        pins[sellerId] = createFulfilmentPlan.matchedPointId;
      } else if (sellerId && createFulfilmentPlan.pendingAddress) {
        pins[sellerId] = PENDING_PICKUP_POINT;
      }
      const readinessErrors = await pickupReadinessErrors({
        mode: "pickup_only",
        pins,
        sellers: sellerId ? [{ seller_id: sellerId, skus: sku ? [sku] : [] }] : [],
        actorId,
      });
      errors.push(...readinessErrors);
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

  const created = results.filter((row) => row.status === "created").length;
  const updated = results.filter((row) => row.status === "updated").length;
  const ready = results.filter((row) => row.status === "ready").length;
  const failed = results.filter((row) => row.status === "failed").length;
  res.json({
    mode,
    totals: { rows: results.length, created, updated, ready, failed },
    results,
  } as never);
}
