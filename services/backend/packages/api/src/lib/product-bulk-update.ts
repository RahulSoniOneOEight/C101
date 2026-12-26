import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  updateInventoryLevelsWorkflow,
} from "@medusajs/core-flows";
import { MercurModules, ProductChangeActionType } from "@mercurjs/types";
import { recordProductAuditChangeWorkflow } from "@mercurjs/core/workflows";
import {
  loadB2bPricing,
  saveB2bPricing,
  validateB2bPricing,
  type B2bPricingInput,
} from "./b2b-pricing";
import {
  loadOfferPricing,
  updateOfferCodAllowed,
  updateOfferPricing,
  validateOfferPrices,
  type OfferPriceInput,
} from "./offer-pricing";
import {
  StudioError,
  loadStudioProduct,
  saveStudioProduct,
  type StudioSaveInput,
} from "./product-studio";
import { parseImportB2bPricing, parseImportTiers } from "./product-import-b2b";
import {
  parseImportStock,
  productHandlePreview,
  resolveImportChannels,
  type SalesChannelOption,
} from "./product-import-channels";
import {
  VIDEO_REMOVE_TOKEN,
  effectiveVariantImages,
  effectiveVariantVideo,
  isHttpUrl,
  uniqueMediaUrls,
} from "./product-media";
import { decodeSpecificationsCell, decodeTagsCell } from "./product-csv-cells";
import { parseProductFulfilmentMetadata } from "./product-fulfilment";
import {
  fulfilmentSnapshotFromMetadata,
  planFulfilmentRow,
  type ExistingFulfilmentSnapshot,
  type FulfilmentRowPlan,
} from "./product-import-fulfilment";
import type { PickupPointRecord } from "./pickup-points";
import type { CoveredPickupAddress } from "./product-import-routing-context";

/**
 * Bulk-update-by-SKU for the admin CSV import.
 *
 * The import template historically created one product per row and rejected any SKU that already
 * existed. Download master exports every live SKU in the same column shape (plus status columns),
 * and this module turns an existing-SKU row into a safe update:
 *
 * - blank cells keep the current value, provided cells replace it;
 * - prices are validated against the effective ladder before anything is written;
 * - a changed seller moves the existing offer (same offer id, order history kept), the inventory
 *   item seller link and the stock level to the new seller's stock location.
 */

export type BulkImportRow = Record<string, string | undefined>;

export interface ExistingOfferB2bSnapshot {
  configured: boolean;
  amount: number | null;
  listPriceMinor: number | null;
  moq: number | null;
  tiers: Array<{ min_quantity: number; max_quantity: number | null; amount: number }>;
  gstInclusive: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export interface ExistingOfferSnapshot {
  offerId: string;
  sellerId: string;
  sellerName: string;
  variantId: string;
  sku: string;
  listPriceMinor: number | null;
  gstInclusive: boolean;
  codAllowed: boolean;
  prices: OfferPriceInput[];
  b2b: ExistingOfferB2bSnapshot;
}

export interface ExistingVariantSnapshot {
  id: string;
  title: string;
  sku: string;
  details: string;
  imageUrl: string;
  images: string[];
  videoUrl: string | null;
  videoDurationSeconds: number | null;
  sellerId: string;
  ean: string;
  upc: string;
  barcode: string;
  options: Record<string, string>;
}

export interface ExistingProductSnapshot {
  productId: string;
  variantId: string;
  sku: string;
  title: string;
  subtitle: string;
  description: string;
  categoryId: string;
  categoryName: string;
  brand: string;
  manufacturer: string;
  modelNumber: string;
  productType: string;
  hsnCode: string;
  unitOfMeasure: string;
  deliveryNote?: string | null;
  thumbnail: string;
  tags: string[];
  specifications: Array<{ name: string; value: string; unit: string }>;
  options: Array<{ name: string; values: string[] }>;
  salesChannelIds: string[];
  variants: ExistingVariantSnapshot[];
  variantOffers: ExistingOfferSnapshot[];
  /** Current product fulfilment policy (parsed from metadata). */
  fulfilment?: ExistingFulfilmentSnapshot;
  /** Pickup points for the product's sellers, loaded from the pickup register. */
  pickupPoints?: PickupPointRecord[];
  pickupCoverageMode?: "legacy" | "pilot" | "enforced" | null;
}

export interface UpdatePlanContext {
  categoryIdByName: Map<string, string>;
  sellerIdByName: Map<string, string>;
  sellerIdByLowerId: Map<string, string>;
  sellersWithStockLocation: Set<string>;
  channels: SalesChannelOption[];
  configuredStorefrontId: string | null;
  b2bConfigured: boolean;
  /** Seller ids that already have a live offer with this SKU (across the whole catalogue). */
  offerSellerIdsForSku: Set<string>;
  /** True when this row's SKU × seller is governed by pickup pincode routing. */
  routingActive?: boolean;
  /** Seller whose single pickup pin must be cleared when routing is active. */
  routingSellerId?: string | null;
  /** Active pickup points already covered by the seller's routing (match set). */
  routingCoveredPoints?: CoveredPickupAddress[];
  /** True when the product row itself supplies pickup_service_pincodes (including inactive). */
  routingExplicit?: boolean;
}

export interface PlannedSkuUpdate {
  errors: string[];
  /** Preview handle of the effective title; the route checks collisions against it. */
  previewHandle: string;
  effectiveTitle: string;
  productInput: StudioSaveInput | null;
  matchedOfferId: string | null;
  sellerChange: {
    offerId: string;
    fromSellerId: string;
    toSellerId: string;
    toSellerName: string;
  } | null;
  b2cPricing: {
    prices: OfferPriceInput[];
    listPriceMinor: number;
    gstInclusive: boolean;
  } | null;
  b2bPricing: B2bPricingInput | null;
  /** Per-offer COD-allowed flag; null keeps the current value. */
  codAllowed: boolean | null;
  stockQuantity: number | null;
  /** Fulfilment cell plan for conflict checks and readiness validation. */
  fulfilmentPlan?: FulfilmentRowPlan | null;
}

const clean = (value: unknown) => String(value ?? "").trim();

const moneyMinor = (value: string): number | null => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
};

/** "yes"/"no" only -> boolean; blank -> null (keep current on updates; new rows default yes). */
export function parseCodAllowedFlag(raw: unknown): {
  value: boolean | null;
  error: string | null;
} {
  const text = clean(raw).toLowerCase();
  if (!text) return { value: null, error: null };
  if (text === "yes") return { value: true, error: null };
  if (text === "no") return { value: false, error: null };
  return {
    value: null,
    error: `cod_allowed "${text}" must be yes or no`,
  };
}

/** "yes"/"no"/"true"/"false"/"1"/"0" -> boolean; blank -> null (keep current). */
export function parseGstFlag(raw: unknown): { value: boolean | null; error: string | null } {
  const text = clean(raw).toLowerCase();
  if (!text) return { value: null, error: null };
  if (["yes", "true", "1", "y"].includes(text)) return { value: true, error: null };
  if (["no", "false", "0", "n"].includes(text)) return { value: false, error: null };
  return {
    value: null,
    error: `b2c_gst_inclusive "${text}" must be yes or no`,
  };
}

/** "Name=Value=Unit|Name2=Value2" -> studio specifications. Mirrors the CSV import format. */
export function parseSpecsCell(raw: string): Array<{ name: string; value: string; unit: string }> {
  return decodeSpecificationsCell(raw);
}

export function parseTagsCell(raw: string): string[] {
  return decodeTagsCell(raw);
}

function baseInrPrice(prices: OfferPriceInput[]): OfferPriceInput | null {
  return (
    prices.find(
      (price) =>
        price.currency_code === "inr" &&
        (price.min_quantity === null || price.min_quantity === undefined),
    ) ?? null
  );
}

/**
 * Pure decision step for one existing-SKU CSV row. Does not write anything: the route runs this in
 * Validate and again in Apply before executing the planned changes.
 */
export function planExistingSkuUpdate(
  row: BulkImportRow,
  snapshot: ExistingProductSnapshot,
  ctx: UpdatePlanContext,
): PlannedSkuUpdate {
  const errors: string[] = [];
  const pick = (raw: unknown, current: string) => clean(raw) || current;

  const title = pick(row.product_title, snapshot.title);
  if (!title) errors.push("product_title is required");
  const previewHandle = title ? productHandlePreview(title) : "";

  // ---- category ----
  const categoryRaw = clean(row.category);
  let categoryId = snapshot.categoryId;
  if (categoryRaw) {
    const resolved = ctx.categoryIdByName.get(categoryRaw.toLowerCase());
    if (!resolved) errors.push(`category "${categoryRaw}" was not found`);
    else categoryId = resolved;
  }
  if (!categoryId) errors.push("category is required");

  // ---- seller / target offer ----
  const sellerRaw = clean(row.seller);
  let requestedSellerId: string | null = null;
  if (sellerRaw) {
    requestedSellerId =
      ctx.sellerIdByName.get(sellerRaw.toLowerCase()) ??
      ctx.sellerIdByLowerId.get(sellerRaw.toLowerCase()) ??
      null;
    if (!requestedSellerId) errors.push(`seller "${sellerRaw}" was not found`);
  }

  const offers = snapshot.variantOffers;
  let targetOffer: ExistingOfferSnapshot | null = null;
  let sellerChange: PlannedSkuUpdate["sellerChange"] = null;
  if (offers.length === 0) {
    const offerBoundCellProvided = Boolean(
      sellerRaw ||
        clean(row.b2c_list_price) ||
        clean(row.b2c_selling_price) ||
        clean(row.b2c_gst_inclusive) ||
        clean(row.b2b_list_price) ||
        clean(row.b2b_selling_price) ||
        clean(row.b2b_moq) ||
        clean(row.b2b_tiers) ||
        clean(row.cod_allowed) ||
        clean(row.stock_quantity),
    );
    // Offerless variants still round-trip descriptive/media edits from master export;
    // only offer-bound cells need an existing seller offer.
    if (offerBoundCellProvided) {
      errors.push(`SKU "${snapshot.sku}" has no seller offer to update`);
    }
  } else if (!sellerRaw) {
    if (offers.length === 1) targetOffer = offers[0];
    else
      errors.push(
        `seller is required to update SKU "${snapshot.sku}" because it has ${offers.length} seller offers`,
      );
  } else if (requestedSellerId) {
    const match = offers.find((offer) => offer.sellerId === requestedSellerId);
    if (match) {
      targetOffer = match;
    } else if (offers.length === 1) {
      targetOffer = offers[0];
      if (ctx.offerSellerIdsForSku.has(requestedSellerId)) {
        errors.push(`SKU "${snapshot.sku}" is already listed by this seller`);
      } else if (!ctx.sellersWithStockLocation.has(requestedSellerId)) {
        errors.push(
          `seller "${sellerRaw}" has no stock location, so SKU "${snapshot.sku}" cannot move to them`,
        );
      } else {
        sellerChange = {
          offerId: offers[0].offerId,
          fromSellerId: offers[0].sellerId,
          toSellerId: requestedSellerId,
          toSellerName: sellerRaw,
        };
      }
    } else {
      errors.push(
        `SKU "${snapshot.sku}" is listed by ${offers.length} sellers; changing to a new seller is only supported for a SKU with one offer`,
      );
    }
  }

  // ---- B2C pricing ----
  const listRaw = clean(row.b2c_list_price);
  const sellingRaw = clean(row.b2c_selling_price);
  const gstFlag = parseGstFlag(row.b2c_gst_inclusive);
  if (gstFlag.error) errors.push(gstFlag.error);
  const codFlag = parseCodAllowedFlag(row.cod_allowed);
  if (codFlag.error) errors.push(codFlag.error);
  const codAllowed = targetOffer && codFlag.value !== null ? codFlag.value : null;

  let b2cPricing: PlannedSkuUpdate["b2cPricing"] = null;
  if (targetOffer) {
    const existingPrices: OfferPriceInput[] = targetOffer.prices.map((price) => ({
      ...(price.id ? { id: price.id } : {}),
      amount: price.amount,
      currency_code: price.currency_code,
      min_quantity: price.min_quantity ?? null,
      max_quantity: price.max_quantity ?? null,
      ...(price.rules && Object.keys(price.rules).length > 0 ? { rules: price.rules } : {}),
    }));
    const existingBase = baseInrPrice(existingPrices);
    let listMinor: number | null = targetOffer.listPriceMinor;
    let sellingMinor: number | null = existingBase?.amount ?? null;
    let priceInputInvalid = false;

    if (listRaw) {
      const parsed = moneyMinor(listRaw);
      if (parsed === null) {
        errors.push("b2c_list_price must be a positive number");
        priceInputInvalid = true;
      } else if (parsed < 1) {
        errors.push("b2c_list_price must be at least 0.01");
        priceInputInvalid = true;
      } else listMinor = parsed;
    }
    if (sellingRaw) {
      const parsed = moneyMinor(sellingRaw);
      if (parsed === null) {
        errors.push("b2c_selling_price must be a positive number");
        priceInputInvalid = true;
      } else if (parsed < 1) {
        errors.push("b2c_selling_price must be at least 0.01");
        priceInputInvalid = true;
      } else sellingMinor = parsed;
    }
    const gstInclusive = gstFlag.value ?? targetOffer.gstInclusive;

    if (listRaw || sellingRaw || gstFlag.value !== null) {
      if (listMinor === null) errors.push("b2c_list_price is required");
      if (sellingMinor === null) errors.push("b2c_selling_price is required");
      if (listMinor !== null && sellingMinor !== null && sellingMinor > listMinor) {
        errors.push("b2c_selling_price cannot exceed b2c_list_price");
      }
      if (!priceInputInvalid && listMinor !== null && sellingMinor !== null && sellingMinor <= listMinor) {
        const nextPrices = existingPrices.map((price) => ({ ...price }));
        if (existingBase) {
          const index = nextPrices.findIndex((price) => price.id === existingBase.id);
          if (index >= 0) nextPrices[index].amount = sellingMinor;
          else {
            const fallback = baseInrPrice(nextPrices);
            if (fallback) fallback.amount = sellingMinor;
          }
        } else {
          nextPrices.push({
            amount: sellingMinor,
            currency_code: "inr",
            min_quantity: null,
            max_quantity: null,
          });
        }
        const priceErrors = validateOfferPrices(nextPrices);
        for (const message of priceErrors) {
          if (!errors.includes(message)) errors.push(message);
        }
        b2cPricing = {
          prices: nextPrices,
          listPriceMinor: listMinor,
          gstInclusive,
        };
      }
    }
  }

  // ---- B2B pricing ----
  const b2bKeys = ["b2b_list_price", "b2b_selling_price", "b2b_moq", "b2b_tiers"] as const;
  const b2bProvided = b2bKeys.some((key) => clean(row[key]));
  let b2bPricing: B2bPricingInput | null = null;
  if (b2bProvided && targetOffer) {
    if (!ctx.b2bConfigured) {
      errors.push(
        "B2B Trade Customers group is not configured. Create it under Settings -> Customer groups before importing B2B pricing.",
      );
    } else if (!targetOffer.b2b.configured) {
      const parsed = parseImportB2bPricing(row);
      for (const message of parsed.errors) errors.push(message);
      if (parsed.pricing) {
        b2bPricing = { ...parsed.pricing, gst_inclusive: true, starts_at: null, ends_at: null };
      }
    } else {
      const current = targetOffer.b2b;
      let amount = current.amount;
      if (clean(row.b2b_selling_price)) {
        const parsed = moneyMinor(clean(row.b2b_selling_price));
        if (parsed === null) errors.push("b2b_selling_price must be a positive number.");
        else amount = parsed;
      }
      let list = current.listPriceMinor;
      if (clean(row.b2b_list_price)) {
        const parsed = moneyMinor(clean(row.b2b_list_price));
        if (parsed === null) errors.push("b2b_list_price must be a positive number.");
        else list = parsed;
      }
      if (list === null) list = amount;
      let moq = current.moq ?? 1;
      if (clean(row.b2b_moq)) moq = Number(clean(row.b2b_moq));
      let tiers = current.tiers.map((tier) => ({
        min_quantity: tier.min_quantity,
        max_quantity: tier.max_quantity ?? null,
        amount: tier.amount,
      }));
      if (clean(row.b2b_tiers)) {
        const parsedTiers = parseImportTiers(clean(row.b2b_tiers));
        for (const message of parsedTiers.errors) errors.push(message);
        tiers = parsedTiers.tiers.map((tier) => ({
          min_quantity: tier.min_quantity,
          max_quantity: tier.max_quantity ?? null,
          amount: tier.amount,
        }));
      }
      if (amount === null) {
        errors.push("b2b_selling_price must be a positive number.");
      } else if (list !== null) {
        const candidate: B2bPricingInput = {
          amount,
          list_price_minor: list,
          moq,
          tiers,
          gst_inclusive: current.gstInclusive,
          starts_at: current.startsAt,
          ends_at: current.endsAt,
        };
        try {
          validateB2bPricing(candidate);
          b2bPricing = candidate;
        } catch (error) {
          const message = (error as Error).message;
          if (!errors.includes(message)) errors.push(message);
        }
      }
    }
  }

  // ---- stock & channel ----
  const stock = parseImportStock(row.stock_quantity);
  if (stock.error) errors.push(stock.error);

  const channelRaw = clean(row.channel);
  let channelIds = snapshot.salesChannelIds;
  if (channelRaw) {
    const channelPlan = resolveImportChannels({
      requested: channelRaw,
      channels: ctx.channels,
      configuredStorefrontId: ctx.configuredStorefrontId,
    });
    if (!channelPlan.ok) errors.push(channelPlan.error);
    else channelIds = channelPlan.ids;
  }

  // ---- descriptive fields (blank keeps current) ----
  const subtitle = pick(row.card_subtitle, snapshot.subtitle);
  const description = pick(row.description, snapshot.description);
  const brand = pick(row.brand, snapshot.brand);
  const manufacturer = pick(row.manufacturer, snapshot.manufacturer);
  const modelNumber = pick(row.model_number, snapshot.modelNumber);
  const productType = pick(row.product_type, snapshot.productType);
  const hsnCode = pick(row.hsn_code, snapshot.hsnCode);
  const unitOfMeasure = pick(row.unit_of_measure, snapshot.unitOfMeasure);
  const thumbnail = pick(row.image_url, snapshot.thumbnail);
  const tags = clean(row.tags) ? parseTagsCell(clean(row.tags)) : snapshot.tags;
  const specifications = clean(row.specifications)
    ? parseSpecsCell(clean(row.specifications))
    : snapshot.specifications;

  const matchedVariant = snapshot.variants.find((variant) => variant.id === snapshot.variantId);
  const variantTitle = pick(row.variant_name, matchedVariant?.title ?? "");
  const variantDetails = pick(row.variant_description, matchedVariant?.details ?? "");

  // ---- per-SKU media (optional; up to 3 images + 1 video) ----
  const newImageColumns = [row.image_url_1, row.image_url_2, row.image_url_3].map(clean);
  const hasNewImageColumn = newImageColumns.some(Boolean);
  const legacyCover = clean(row.image_url);
  const legacyVariantImage = clean(row.variant_image_url);
  const hasLegacyImageColumn = Boolean(legacyCover || legacyVariantImage);

  let effectiveImages = matchedVariant?.images ?? [];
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
    effectiveImages = uniqueMediaUrls(candidate);
  } else if (hasLegacyImageColumn) {
    if (legacyCover && !isHttpUrl(legacyCover)) {
      errors.push("image_url must be an http(s) URL");
    }
    if (legacyVariantImage && !isHttpUrl(legacyVariantImage)) {
      errors.push("variant_image_url must be an http(s) URL");
    }
    effectiveImages = uniqueMediaUrls([legacyCover, legacyVariantImage]);
  }

  const videoRaw = clean(row.video_url);
  let effectiveVideoUrl = matchedVariant?.videoUrl ?? null;
  let effectiveVideoDuration = matchedVariant?.videoDurationSeconds ?? null;
  if (videoRaw) {
    if (videoRaw.toUpperCase() === VIDEO_REMOVE_TOKEN) {
      effectiveVideoUrl = null;
      effectiveVideoDuration = null;
    } else if (!isHttpUrl(videoRaw)) {
      errors.push(`video_url must be an http(s) URL (or ${VIDEO_REMOVE_TOKEN} to clear it)`);
    } else if (videoRaw !== matchedVariant?.videoUrl) {
      effectiveVideoUrl = videoRaw;
      const duration = Number(clean(row.video_duration_seconds));
      effectiveVideoDuration = Number.isFinite(duration) && duration > 0 ? duration : null;
    }
  }

  // Raw local filenames must be uploaded by the page before reaching the API (same rule as create).
  for (const column of ["image_file", "variant_image_file", "image_file_1", "image_file_2", "image_file_3"] as const) {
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

  const effectiveSellerId =
    sellerChange?.toSellerId ?? targetOffer?.sellerId ?? matchedVariant?.sellerId ?? "";
  const fulfilmentPlan = planFulfilmentRow({
    row,
    sellerId: effectiveSellerId || null,
    current:
      snapshot.fulfilment ??
      {
        mode: "both",
        pickup_point_by_seller: {},
        configuration_error: null,
      },
    points: snapshot.pickupPoints ?? [],
    routingActive: ctx.routingActive === true,
    routingSellerId: ctx.routingSellerId ?? (effectiveSellerId || null),
    coveredPoints: ctx.routingCoveredPoints ?? [],
    routingExplicit: ctx.routingExplicit === true,
  });
  for (const message of fulfilmentPlan.errors) {
    if (!errors.includes(message)) errors.push(message);
  }
  const builtVariants: NonNullable<StudioSaveInput["variants"]> = snapshot.variants.map(
    (variant) => ({
      id: variant.id,
      title: variant.id === snapshot.variantId ? variantTitle || variant.title : variant.title,
      sku: variant.sku,
      details:
        variant.id === snapshot.variantId ? variantDetails || variant.details : variant.details,
      image_url:
        variant.id === snapshot.variantId
          ? effectiveImages[0] ?? null
          : variant.images[0] ?? variant.imageUrl ?? null,
      images: variant.id === snapshot.variantId ? effectiveImages : variant.images,
      video_url: variant.id === snapshot.variantId ? effectiveVideoUrl : variant.videoUrl,
      video_duration_seconds:
        variant.id === snapshot.variantId ? effectiveVideoDuration : variant.videoDurationSeconds,
      ean: variant.ean || null,
      upc: variant.upc || null,
      barcode: variant.barcode || null,
      options: variant.options,
      seller_id:
        variant.id === snapshot.variantId ? effectiveSellerId || null : variant.sellerId || null,
    }),
  );
  const coverImage =
    builtVariants.flatMap((variant) => variant.images ?? []).find(Boolean) ??
    (hasNewImageColumn || hasLegacyImageColumn ? null : thumbnail || null);

  const productInput: StudioSaveInput = {
    title,
    subtitle: subtitle || null,
    description: description || null,
    category_id: categoryId || null,
    brand: brand || null,
    manufacturer: manufacturer || null,
    model_number: modelNumber || null,
    product_type: productType || null,
    hsn_code: hsnCode || null,
    unit_of_measure: unitOfMeasure || null,
    ...(snapshot.deliveryNote !== undefined
      ? { delivery_note: snapshot.deliveryNote }
      : {}),
    thumbnail: coverImage,
    tags,
    specifications,
    options: snapshot.options.map((option) => ({ name: option.name, values: option.values })),
    variants: builtVariants,
    sales_channel_ids: channelIds,
    seller_id: null,
    seller_provision_reason: null,
    ...(fulfilmentPlan.saveInput ? { fulfilment: fulfilmentPlan.saveInput } : {}),
  };

  return {
    errors,
    previewHandle,
    effectiveTitle: title,
    productInput,
    matchedOfferId: targetOffer?.offerId ?? null,
    sellerChange,
    b2cPricing,
    b2bPricing,
    codAllowed,
    stockQuantity: stock.value,
    fulfilmentPlan,
  };
}

/** Loads the snapshot of an existing live SKU for planning/updating. */
export async function loadExistingUpdateSnapshot(
  scope: MedusaContainer,
  input: { variantId: string; productId: string; sku: string },
): Promise<ExistingProductSnapshot> {
  const loaded = await loadStudioProduct(scope, "admin", null, input.productId);
  const product = loaded.product;
  const variant = (product.variants ?? []).find(
    (row: { id?: string }) => row.id === input.variantId,
  );
  if (!variant) throw new StudioError(404, `Variant for SKU "${input.sku}" was not found.`);

  const offersForVariant = (product.offers ?? []).filter(
    (offer: { variant_id?: string }) => offer.variant_id === input.variantId,
  );
  const variantOffers: ExistingOfferSnapshot[] = [];
  for (const offer of offersForVariant) {
    const pricing = await loadOfferPricing(scope, offer.id);
    const b2b = await loadB2bPricing(scope, offer.id);
    variantOffers.push({
      offerId: offer.id,
      sellerId: offer.seller_id,
      sellerName: offer.seller_name,
      variantId: offer.variant_id,
      sku: offer.sku,
      listPriceMinor: pricing.list_price_minor,
      gstInclusive: pricing.gst_inclusive,
      codAllowed: pricing.cod_allowed !== false,
      prices: pricing.prices.map((price) => ({
        ...(price.id ? { id: price.id } : {}),
        amount: price.amount,
        currency_code: price.currency_code,
        min_quantity: price.min_quantity ?? null,
        max_quantity: price.max_quantity ?? null,
        ...(price.rules && Object.keys(price.rules).length > 0 ? { rules: price.rules } : {}),
      })),
      b2b: {
        configured: b2b.configured,
        amount: b2b.amount,
        listPriceMinor: b2b.list_price_minor,
        moq: b2b.moq,
        tiers: b2b.tiers.map((tier) => ({
          min_quantity: tier.min_quantity,
          max_quantity: tier.max_quantity ?? null,
          amount: tier.amount,
        })),
        gstInclusive: b2b.gst_inclusive,
        startsAt: b2b.starts_at,
        endsAt: b2b.ends_at,
      },
    });
  }

  return {
    productId: product.id,
    variantId: variant.id,
    sku: variant.sku,
    title: product.title,
    subtitle: product.subtitle,
    description: product.description,
    categoryId: product.category_id,
    categoryName: product.category_name,
    brand: product.brand,
    manufacturer: product.manufacturer,
    modelNumber: product.model_number,
    productType: product.product_type,
    hsnCode: product.hsn_code,
    unitOfMeasure: product.unit_of_measure,
    deliveryNote:
      typeof product.metadata?.delivery_note === "string"
        ? product.metadata.delivery_note
        : null,
    thumbnail: product.thumbnail,
    tags: product.tags,
    specifications: (product.specifications ?? []).map(
      (spec: { name: string; value: string; unit?: string }) => ({
        name: spec.name,
        value: spec.value,
        unit: spec.unit ?? "",
      }),
    ),
    options: (product.options ?? []).map((option: { name: string; values: string[] }) => ({
      name: option.name,
      values: option.values,
    })),
    fulfilment: fulfilmentSnapshotFromMetadata(
      parseProductFulfilmentMetadata(product.metadata),
    ),
    salesChannelIds: (product.sales_channels ?? []).map((channel: { id: string }) => channel.id),
    variants: (product.variants ?? []).map(
      (row: {
        id: string;
        title?: string;
        sku?: string;
        details?: string;
        image_url?: string;
        images?: string[];
        video_url?: string;
        video_duration_seconds?: number | null;
        seller_id?: string;
        ean?: string;
        upc?: string;
        barcode?: string;
        options?: Record<string, string>;
      }) => {
        const images = Array.isArray(row.images)
          ? row.images
          : effectiveVariantImages(
              { buildkart_variant_images: undefined },
              { thumbnail: product.thumbnail ?? null, imageUrl: row.image_url ?? null },
            );
        const video = effectiveVariantVideo({
          buildkart_variant_video_url: row.video_url,
          buildkart_variant_video_duration_seconds: row.video_duration_seconds,
        });
        return {
          id: row.id,
          title: row.title ?? "",
          sku: row.sku ?? "",
          details: row.details ?? "",
          imageUrl: images[0] ?? row.image_url ?? "",
          images,
          videoUrl: video.url,
          videoDurationSeconds: video.durationSeconds,
          sellerId: row.seller_id ?? "",
          ean: row.ean ?? "",
          upc: row.upc ?? "",
          barcode: row.barcode ?? "",
          options: row.options ?? {},
        };
      },
    ),
    variantOffers,
  };
}

/** Sets the stocked quantity for a SKU at the seller's (first) stock location. */
export async function setSellerStock(
  scope: MedusaContainer,
  sellerId: string,
  sku: string,
  quantity: number,
): Promise<void> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: sellerId },
    pagination: { take: 1, skip: 0 },
  });
  const locationId =
    ((sellers?.[0] as { stock_locations?: Array<{ id?: string }> } | undefined)
      ?.stock_locations ?? [])[0]?.id ?? null;
  if (!locationId) {
    throw new StudioError(422, "The seller has no stock location for this SKU.");
  }
  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku },
    pagination: { take: 1, skip: 0 },
  });
  const inventoryItemId = (items?.[0] as { id?: string } | undefined)?.id;
  if (!inventoryItemId) {
    throw new StudioError(422, `No inventory item exists for SKU "${sku}".`);
  }
  const { data: levels } = await q.graph({
    entity: "inventory_level",
    fields: ["id"],
    filters: { inventory_item_id: inventoryItemId, location_id: locationId },
    pagination: { take: 1, skip: 0 },
  });
  const levelId = (levels?.[0] as { id?: string } | undefined)?.id;
  if (levelId) {
    await updateInventoryLevelsWorkflow(scope).run({
      input: {
        updates: [
          {
            inventory_item_id: inventoryItemId,
            location_id: locationId,
            stocked_quantity: quantity,
          },
        ],
      },
    });
  } else {
    await createInventoryLevelsWorkflow(scope).run({
      input: {
        inventory_levels: [
          {
            inventory_item_id: inventoryItemId,
            location_id: locationId,
            stocked_quantity: quantity,
          },
        ],
      },
    });
  }
}

/** Accurate error text for a bulk update that failed after zero or more committed steps. */
export function formatPartialUpdateFailure(input: {
  failedStep: string;
  message: string;
  committedSteps: string[];
  rollbackNote?: string | null;
}): string {
  const committed = input.committedSteps.filter(Boolean);
  const rollback = input.rollbackNote?.trim() ? ` ${input.rollbackNote.trim()}` : "";
  const partial =
    committed.length > 0
      ? ` Partial changes committed: ${committed.join(", ")}.`
      : " No earlier steps remained committed.";
  return `Update failed during ${input.failedStep}: ${input.message}.${rollback}${partial} Review the product before retrying.`;
}

/** Read-only check that a non-transfer stock update has a seller location and inventory item. */
export async function preflightSetSellerStock(
  scope: MedusaContainer,
  sellerId: string,
  sku: string,
): Promise<string | null> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: sellerId },
    pagination: { take: 1, skip: 0 },
  });
  const locationId =
    ((sellers?.[0] as { stock_locations?: Array<{ id?: string }> } | undefined)
      ?.stock_locations ?? [])[0]?.id ?? null;
  if (!locationId) {
    return "The seller has no stock location for this SKU.";
  }
  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku },
    pagination: { take: 1, skip: 0 },
  });
  if (!(items?.[0] as { id?: string } | undefined)?.id) {
    return `No inventory item exists for SKU "${sku}".`;
  }
  return null;
}

async function sellerStockAtLocation(
  scope: MedusaContainer,
  sellerId: string,
  sku: string,
): Promise<number | null> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: sellerId },
    pagination: { take: 1, skip: 0 },
  });
  const locationId =
    ((sellers?.[0] as { stock_locations?: Array<{ id?: string }> } | undefined)
      ?.stock_locations ?? [])[0]?.id ?? null;
  if (!locationId) return null;
  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku },
    pagination: { take: 1, skip: 0 },
  });
  const itemId = (items?.[0] as { id?: string } | undefined)?.id;
  if (!itemId) return null;
  const { data: levels } = await q.graph({
    entity: "inventory_level",
    fields: ["stocked_quantity"],
    filters: { inventory_item_id: itemId, location_id: locationId },
    pagination: { take: 1, skip: 0 },
  });
  const stocked = (levels?.[0] as { stocked_quantity?: number } | undefined)?.stocked_quantity;
  return stocked === undefined || stocked === null ? null : Number(stocked);
}

/**
 * Read-only preflight mirroring transferOfferToSeller's blocking conditions so Validate reports
 * reserved stock / missing inventory item before Apply starts mutating anything.
 */
export async function preflightSellerTransfer(
  scope: MedusaContainer,
  input: { sku: string; fromSellerId: string; toSellerId: string },
): Promise<string | null> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: [input.fromSellerId, input.toSellerId] },
    pagination: { take: 10, skip: 0 },
  });
  const locationOf = (sellerId: string) =>
    ((sellers ?? []).find((seller: any) => seller.id === sellerId) as
      | { stock_locations?: Array<{ id?: string }> }
      | undefined)?.stock_locations?.[0]?.id ?? null;
  const toLocationId = locationOf(input.toSellerId);
  if (!toLocationId) {
    return `The new seller has no stock location, so SKU "${input.sku}" cannot move to them.`;
  }
  const fromLocationId = locationOf(input.fromSellerId);
  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku: input.sku },
    pagination: { take: 1, skip: 0 },
  });
  const inventoryItemId = (items?.[0] as { id?: string } | undefined)?.id;
  if (!inventoryItemId) {
    return `No inventory item exists for SKU "${input.sku}".`;
  }
  const { data: levels } = await q.graph({
    entity: "inventory_level",
    fields: ["id", "location_id", "reserved_quantity"],
    filters: { inventory_item_id: inventoryItemId },
    pagination: { take: 10, skip: 0 },
  });
  const oldLevel = fromLocationId
    ? (levels ?? []).find((level: any) => level.location_id === fromLocationId)
    : undefined;
  const newLevel = (levels ?? []).find((level: any) => level.location_id === toLocationId);
  if (
    Number(oldLevel?.reserved_quantity ?? 0) > 0 ||
    Number(newLevel?.reserved_quantity ?? 0) > 0
  ) {
    return `SKU "${input.sku}" has reserved stock; it cannot change seller until reservations are cleared.`;
  }
  return null;
}

/**
 * Moves an existing offer (same offer id) to another seller:
 * offer seller, inventory-item seller link, stock level at the new seller's location and the
 * product's seller links. Reserved stock blocks the move instead of being silently dropped.
 */
export async function transferOfferToSeller(
  scope: MedusaContainer,
  input: {
    offerId: string;
    productId: string;
    sku: string;
    fromSellerId: string;
    toSellerId: string;
    stockQuantity: number | null;
  },
): Promise<void> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: [input.fromSellerId, input.toSellerId] },
    pagination: { take: 10, skip: 0 },
  });
  const locationOf = (sellerId: string) =>
    ((sellers ?? []).find((seller: any) => seller.id === sellerId) as
      | { stock_locations?: Array<{ id?: string }> }
      | undefined)?.stock_locations?.[0]?.id ?? null;
  const fromLocationId = locationOf(input.fromSellerId);
  const toLocationId = locationOf(input.toSellerId);
  if (!toLocationId) {
    throw new StudioError(
      422,
      `The new seller has no stock location, so SKU "${input.sku}" cannot move to them.`,
    );
  }

  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id", "sku"],
    filters: { sku: input.sku },
    pagination: { take: 1, skip: 0 },
  });
  const inventoryItemId = (items?.[0] as { id?: string } | undefined)?.id;
  if (!inventoryItemId) {
    throw new StudioError(422, `No inventory item exists for SKU "${input.sku}".`);
  }

  const { data: levels } = await q.graph({
    entity: "inventory_level",
    fields: ["id", "location_id", "stocked_quantity", "reserved_quantity"],
    filters: { inventory_item_id: inventoryItemId },
    pagination: { take: 10, skip: 0 },
  });
  const oldLevel =
    fromLocationId !== null
      ? (levels ?? []).find((level: any) => level.location_id === fromLocationId)
      : undefined;
  const newLevel = (levels ?? []).find((level: any) => level.location_id === toLocationId);
  if (
    Number(oldLevel?.reserved_quantity ?? 0) > 0 ||
    Number(newLevel?.reserved_quantity ?? 0) > 0
  ) {
    throw new StudioError(
      409,
      `SKU "${input.sku}" has reserved stock; it cannot change seller until reservations are cleared.`,
    );
  }
  const nextStock =
    input.stockQuantity ??
    Number(oldLevel?.stocked_quantity ?? newLevel?.stocked_quantity ?? 0);

  if (newLevel) {
    await updateInventoryLevelsWorkflow(scope).run({
      input: {
        updates: [
          {
            inventory_item_id: inventoryItemId,
            location_id: toLocationId,
            stocked_quantity: nextStock,
          },
        ],
      },
    });
  } else {
    await createInventoryLevelsWorkflow(scope).run({
      input: {
        inventory_levels: [
          {
            inventory_item_id: inventoryItemId,
            location_id: toLocationId,
            stocked_quantity: nextStock,
          },
        ],
      },
    });
  }

  // Move the offer itself. updateOffersWorkflow does not carry seller_id, so use the offer service.
  const offerService = scope.resolve(MercurModules.OFFER) as {
    updateOffers: (
      data: Array<{ selector: { id: string }; data: Record<string, unknown> }>,
    ) => Promise<unknown>;
  };
  await offerService.updateOffers([
    { selector: { id: input.offerId }, data: { seller_id: input.toSellerId } },
  ]);

  const link = scope.resolve(ContainerRegistrationKeys.LINK) as {
    create: (links: unknown[]) => Promise<unknown>;
    dismiss: (links: unknown[]) => Promise<unknown>;
  };
  try {
    await link.dismiss([
      {
        [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
        [MercurModules.SELLER]: { seller_id: input.fromSellerId },
      },
    ]);
  } catch {
    // The old seller link may already be gone (for example a previous partial run).
  }
  await link.create([
    {
      [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
      [MercurModules.SELLER]: { seller_id: input.toSellerId },
    },
  ]);

  const { data: productOffers } = await q.graph({
    entity: "offer",
    fields: ["id", "seller_id"],
    filters: { product_id: input.productId },
    pagination: { take: 500, skip: 0 },
  });
  const oldSellerStillSells = (productOffers ?? []).some(
    (offer: any) => offer.seller_id === input.fromSellerId,
  );
  const { data: sellerLinks } = await q.graph({
    entity: "product_seller",
    fields: ["product_id", "seller_id"],
    filters: { product_id: input.productId },
    pagination: { take: 50, skip: 0 },
  });
  const linkedSellers = new Set(
    (sellerLinks ?? []).map((row: any) => String(row.seller_id ?? "")),
  );
  if (!oldSellerStillSells && linkedSellers.has(input.fromSellerId)) {
    try {
      await link.dismiss([
        {
          [Modules.PRODUCT]: { product_id: input.productId },
          [MercurModules.SELLER]: { seller_id: input.fromSellerId },
        },
      ]);
    } catch {
      // Link already absent.
    }
  }
  if (!linkedSellers.has(input.toSellerId)) {
    await link.create([
      {
        [Modules.PRODUCT]: { product_id: input.productId },
        [MercurModules.SELLER]: { seller_id: input.toSellerId },
      },
    ]);
  }

  if (oldLevel && fromLocationId !== toLocationId) {
    // The stock level has been copied to the new seller's location; soft-delete the old
    // seller's level so no stale stock stays attached to them. Call the inventory module
    // directly with the exact level id instead of the generic delete workflow.
    const inventoryService = scope.resolve(Modules.INVENTORY) as {
      softDeleteInventoryLevels: (ids: string[]) => Promise<unknown>;
    };
    await inventoryService.softDeleteInventoryLevels([oldLevel.id]);
  }
}

/**
 * Executes a planned update for an existing SKU: optional seller move, product/variant fields via
 * the studio save path, pricing, stock and an audit entry.
 */
export async function applyPlannedSkuUpdate(
  scope: MedusaContainer,
  plan: PlannedSkuUpdate,
  snapshot: ExistingProductSnapshot,
  actorId: string,
): Promise<{ productId: string }> {
  if (!plan.productInput) throw new StudioError(422, "The update plan is incomplete.");

  const offerId = plan.matchedOfferId;
  const sellerIdForStock =
    plan.sellerChange?.toSellerId ??
    snapshot.variantOffers.find((offer) => offer.offerId === offerId)?.sellerId ??
    snapshot.variants.find((variant) => variant.id === snapshot.variantId)?.sellerId ??
    "";

  // Preflight every failure-prone dependency before the first write. Remaining unexpected
  // failures are still compensated/reported accurately below.
  if (plan.sellerChange) {
    const transferProblem = await preflightSellerTransfer(scope, {
      sku: snapshot.sku,
      fromSellerId: plan.sellerChange.fromSellerId,
      toSellerId: plan.sellerChange.toSellerId,
    });
    if (transferProblem) throw new StudioError(409, transferProblem);
  } else if (plan.stockQuantity !== null && sellerIdForStock) {
    const stockProblem = await preflightSetSellerStock(scope, sellerIdForStock, snapshot.sku);
    if (stockProblem) throw new StudioError(422, stockProblem);
  }

  const completedSteps: string[] = [];
  let transferApplied = false;
  let originalStock: number | null = null;
  let currentStep = "seller transfer";
  try {
    if (plan.sellerChange) {
      originalStock = await sellerStockAtLocation(
        scope,
        plan.sellerChange.fromSellerId,
        snapshot.sku,
      );
      await transferOfferToSeller(scope, {
        offerId: plan.sellerChange.offerId,
        productId: snapshot.productId,
        sku: snapshot.sku,
        fromSellerId: plan.sellerChange.fromSellerId,
        toSellerId: plan.sellerChange.toSellerId,
        stockQuantity: plan.stockQuantity,
      });
      transferApplied = true;
      completedSteps.push("seller transfer");
    }

    // Reuse the Product Studio save path for product/variant presentation fields, tags, specs,
    // categories, channels and its audit record. After a seller move the offer already belongs to
    // the new seller, so ensureSellerOffers finds it and does not create a second offer.
    currentStep = "product/variant fields";
    const saved = await saveStudioProduct(
      scope,
      "admin",
      actorId,
      null,
      snapshot.productId,
      plan.productInput,
    );
    completedSteps.push("product/variant fields");

    if (offerId) {
      if (plan.b2cPricing) {
        currentStep = "B2C pricing";
        await updateOfferPricing(scope, offerId, plan.b2cPricing.prices, {
          list_price_minor: plan.b2cPricing.listPriceMinor,
          gst_inclusive: plan.b2cPricing.gstInclusive,
          ...(plan.codAllowed !== null ? { cod_allowed: plan.codAllowed } : {}),
          enforce_policy: true,
        });
        completedSteps.push("B2C pricing");
      } else if (plan.codAllowed !== null) {
        currentStep = "COD setting";
        await updateOfferCodAllowed(scope, offerId, plan.codAllowed);
        completedSteps.push("COD setting");
      }
      if (plan.b2bPricing) {
        currentStep = "B2B pricing";
        await saveB2bPricing(scope, offerId, plan.b2bPricing);
        completedSteps.push("B2B pricing");
      }
    }

    if (!transferApplied && plan.stockQuantity !== null && sellerIdForStock) {
      currentStep = "stock";
      await setSellerStock(scope, sellerIdForStock, snapshot.sku, plan.stockQuantity);
      completedSteps.push("stock");
    }

    if (plan.sellerChange) {
      currentStep = "audit record";
      await recordProductAuditChangeWorkflow(scope).run({
        input: {
          actor_id: actorId,
          changes: [
            {
              product_id: snapshot.productId,
              internal_note: "SKU updated by bulk import",
              actions: [
                {
                  product_id: snapshot.productId,
                  action: ProductChangeActionType.UPDATE,
                  details: {
                    source: "product_bulk_update",
                    actor_role: "admin",
                    sku: snapshot.sku,
                    seller_change: {
                      offer_id: plan.sellerChange.offerId,
                      from_seller_id: plan.sellerChange.fromSellerId,
                      to_seller_id: plan.sellerChange.toSellerId,
                    },
                    b2c_price_updated: Boolean(plan.b2cPricing),
                    b2b_price_updated: Boolean(plan.b2bPricing),
                    stock_quantity: plan.stockQuantity,
                  },
                },
              ],
            },
          ],
        },
      } as never);
      completedSteps.push("audit record");
    }

    return { productId: saved.product.id };
  } catch (error) {
    let rollbackNote = "";
    let remainingCommitted = [...completedSteps];
    if (transferApplied && plan.sellerChange) {
      try {
        await transferOfferToSeller(scope, {
          offerId: plan.sellerChange.offerId,
          productId: snapshot.productId,
          sku: snapshot.sku,
          fromSellerId: plan.sellerChange.toSellerId,
          toSellerId: plan.sellerChange.fromSellerId,
          stockQuantity: originalStock,
        });
        rollbackNote = "Seller transfer was rolled back.";
        remainingCommitted = remainingCommitted.filter((step) => step !== "seller transfer");
      } catch (rollbackError) {
        rollbackNote = `Seller transfer rollback failed: ${(rollbackError as Error).message}.`;
      }
    }
    const status = error instanceof StudioError ? error.statusCode : 500;
    throw new StudioError(
      status,
      formatPartialUpdateFailure({
        failedStep: currentStep,
        message: (error as Error).message || String(error),
        committedSteps: remainingCommitted,
        rollbackNote,
      }),
    );
  }
}
