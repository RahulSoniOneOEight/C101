import { createHash, randomUUID } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import {
  acquireLockStep,
  createInventoryLevelsWorkflow,
  createProductOptionsWorkflow,
  createProductTagsWorkflow,
  createProductVariantsWorkflow,
  deleteProductOptionsWorkflow,
  deleteProductVariantsWorkflow,
  deleteProductsWorkflow,

  updateProductVariantsWorkflow,
  updateProductsWorkflow,
} from "@medusajs/core-flows";
import {
  createAndLinkProductAttributesToProductWorkflow,
  createOffersWorkflow,
  createProductsWorkflow,
  OfferWorkflowEvents,
  recordProductAuditChangeWorkflow,
} from "@mercurjs/core/workflows";
import {
  AttributeType,
  ProductChangeActionType,
} from "@mercurjs/types";
import { experienceAdminFetch } from "./experience-admin";
import { medusaPriceToMinor } from "./offer-pricing";
import { recordSellerProductActivity } from "./seller-activity";
import {
  cartLineRemovalError,
  importedVariantStructureMismatch,
  isVariantAvailabilityTriggerError,
  reservationRemovalError,
  sellerProvisionReasonRequired,
  variantCommitGuardError,
  variantNameIssue,
  variantOptionsEqual,
  variantRemovalError,
  vendorSellerAssignmentConflict,
} from "./product-studio-guard";
import {
  VARIANT_DETAILS_KEY,
  VARIANT_IMAGE_KEY,
  MAX_VARIANT_IMAGES,
  effectiveVariantImages,
  effectiveVariantVideo,
  firstVariantImage,
  isHttpUrl,
  withVariantMediaMetadata,
} from "./product-media";
import { validateProductVideoUrl } from "./product-video-url";
import {
  PRODUCT_FULFILMENT_METADATA_KEY,
  PENDING_PICKUP_POINT,
  fulfilmentAllowsDelivery,
  fulfilmentAllowsPickup,
  parseProductFulfilmentMetadata,
  pickupPointMatchesAddress,
  serializeProductFulfilmentConfig,
  validatePickupAddress,
  type FulfilmentReadinessIssue,
  type ProductFulfilmentConfig,
  type ProductFulfilmentMode,
} from "./product-fulfilment";
import {
  checkPickupFulfilment,
  createStudioPickupPoint,
  fetchPickupCoverage,
  fetchPickupPointsForSeller,
  type PickupCoverageMode,
  type PickupCoverageRowRecord,
  type PickupPointRecord,
} from "./pickup-points";

export type StudioMode = "admin" | "vendor";

export type StudioFulfilmentInput = {
  mode?: ProductFulfilmentMode | null;
  /** Set (string) or clear (null/"") a seller's pickup-point assignment. */
  pickup_point_by_seller?: Record<string, string | null> | null;
  /** Create a new seller-scoped pickup point and assign it to this product. */
  pickup_address?: {
    seller_id: string;
    point_name: string;
    address_1: string;
    address_2?: string | null;
    city: string;
    state: string;
    pincode: string;
    phone?: string | null;
    hours?: string | null;
  } | null;
};

export type StudioOptionOrder = {
  name: string;
  values: string[];
  studio_order?: number;
};

export type StudioOrderableVariant = {
  options: Record<string, string>;
  title?: string;
};

/**
 * One deterministic variant order shared by Product Studio and bulk media updates:
 * option values in studio option/value order, then title.
 */
export function sortStudioVariants<T extends StudioOrderableVariant>(
  variants: T[],
  optionRows: StudioOptionOrder[],
): T[] {
  const orderedOptions = [...optionRows].sort(
    (left, right) => (left.studio_order ?? 0) - (right.studio_order ?? 0),
  );
  const valueRank = new Map<string, Map<string, number>>(
    orderedOptions.map((option) => [
      option.name,
      new Map<string, number>(option.values.map((value, index) => [value, index])),
    ]),
  );
  return [...variants].sort((left, right) => {
    for (const option of orderedOptions) {
      const leftValue = left.options[option.name] ?? "";
      const rightValue = right.options[option.name] ?? "";
      const difference =
        (valueRank.get(option.name)?.get(leftValue) ?? 999) -
        (valueRank.get(option.name)?.get(rightValue) ?? 999);
      if (difference !== 0) return difference;
    }
    return String(left.title ?? "").localeCompare(String(right.title ?? ""));
  });
}

export type StudioSpecInput = {
  name?: string | null;
  value?: string | null;
  unit?: string | null;
};

export type StudioOptionInput = {
  name?: string | null;
  values?: string[] | null;
};

export type StudioVariantInput = {
  id?: string | null;
  title?: string | null;
  details?: string | null;
  image_url?: string | null;
  /** Ordered SKU images (max 3; first is the primary/cover image). */
  images?: string[] | null;
  video_url?: string | null;
  video_duration_seconds?: number | null;
  sku?: string | null;
  ean?: string | null;
  upc?: string | null;
  barcode?: string | null;
  options?: Record<string, string> | null;
  seller_id?: string | null;
};

export type StudioSaveInput = {
  title?: string | null;
  subtitle?: string | null;
  description?: string | null;
  category_id?: string | null;
  brand?: string | null;
  manufacturer?: string | null;
  model_number?: string | null;
  product_type?: string | null;
  hsn_code?: string | null;
  unit_of_measure?: string | null;
  delivery_note?: string | null;
  thumbnail?: string | null;
  tags?: string[] | null;
  specifications?: StudioSpecInput[] | null;
  options?: StudioOptionInput[] | null;
  variants?: StudioVariantInput[] | null;
  sales_channel_ids?: string[] | null;
  seller_id?: string | null;
  seller_provision_reason?: string | null;
  fulfilment?: StudioFulfilmentInput | null;
};

type QueryLike = {
  graph: (input: {
    entity: string;
    fields: string[];
    filters?: Record<string, unknown>;
    pagination?: Record<string, unknown>;
  }) => Promise<{ data: any[]; metadata?: Record<string, unknown> }>;
};

export class StudioError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "StudioError";
  }
}

const STUDIO_ATTRIBUTE_FLAG = "buildkart_studio";

const productFields = [
  "id",
  "title",
  "subtitle",
  "description",
  "status",
  "thumbnail",
  "hs_code",
  "metadata",
  "sales_channels.id",
  "sales_channels.name",
  "categories.id",
  "categories.name",
  "tags.id",
  "tags.value",
  "options.id",
  "options.title",
  "options.metadata",
  "options.values.id",
  "options.values.value",
  "product_attribute_values.id",
  "product_attribute_values.name",
  "product_attribute_values.attribute.id",
  "product_attribute_values.attribute.name",
  "product_attribute_values.attribute.type",
];

function query(scope: MedusaContainer): QueryLike {
  return scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as QueryLike;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function attributeScalar(value: string): string | number {
  const trimmed = value.trim();
  if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
    return Number(trimmed);
  }
  return trimmed;
}

function studioAttributes(specifications: StudioSpecInput[] | null | undefined) {
  return (specifications ?? [])
    .map((spec) => ({
      name: clean(spec.name),
      value: clean(spec.value),
      unit: clean(spec.unit),
    }))
    .filter((spec): spec is { name: string; value: string; unit: string | null } =>
      Boolean(spec.name && spec.value),
    )
    .map((spec, index) => ({
      title: spec.name,
      type: spec.unit ? AttributeType.UNIT : AttributeType.TEXT,
      value: spec.unit ? attributeScalar(spec.value) : spec.value,
      metadata: {
        [STUDIO_ATTRIBUTE_FLAG]: true,
        studio_order: index,
        ...(spec.unit ? { unit: spec.unit } : {}),
      },
    }));
}

async function resolveTags(
  scope: MedusaContainer,
  values: string[] | null | undefined,
): Promise<string[]> {
  const wanted = Array.from(
    new Map(
      (values ?? [])
        .map((value) => value.trim())
        .filter(Boolean)
        .map((value) => [value.toLowerCase(), value] as const),
    ).values(),
  );
  if (wanted.length === 0) {
    return [];
  }

  const q = query(scope);
  const { data: existing } = await q.graph({
    entity: "product_tag",
    fields: ["id", "value"],
    filters: { value: wanted },
  });

  const byValue = new Map<string, string>();
  for (const tag of existing ?? []) {
    if (tag.value && tag.id) {
      byValue.set(String(tag.value).toLowerCase(), tag.id);
    }
  }

  const missing = wanted.filter((value) => !byValue.has(value.toLowerCase()));
  if (missing.length > 0) {
    const { result } = await createProductTagsWorkflow(scope).run({
      input: { product_tags: missing.map((value) => ({ value })) },
    });
    for (const tag of result ?? []) {
      if (tag.value && tag.id) {
        byValue.set(String(tag.value).toLowerCase(), tag.id);
      }
    }
  }

  return wanted
    .map((value) => byValue.get(value.toLowerCase()))
    .filter((id): id is string => Boolean(id));
}

type NormalizedOption = { name: string; values: string[] };

type NormalizedVariant = {
  id: string | null;
  title: string;
  details: string | null;
  /** Primary image = images[0]; kept for the legacy single-image field. */
  imageUrl: string | null;
  images: string[];
  videoUrl: string | null;
  videoDurationSeconds: number | null;
  sku: string | null;
  ean: string | null;
  upc: string | null;
  barcode: string | null;
  options: Record<string, string>;
  sellerId: string | null;
};

function variantMetadataFrom(
  variant: Pick<NormalizedVariant, "details" | "images" | "videoUrl" | "videoDurationSeconds">,
  previous?: Record<string, unknown> | null,
): Record<string, unknown> {
  return withVariantMediaMetadata(previous, {
    details: variant.details,
    images: variant.images,
    videoUrl: variant.videoUrl,
    videoDurationSeconds: variant.videoDurationSeconds,
  });
}

function normalizeOptions(input: StudioOptionInput[] | null | undefined): NormalizedOption[] {
  const seen = new Set<string>();
  const options = (input ?? [])
    .map((option) => {
      const name = clean(option.name);
      if (!name) return null;
      const values: string[] = [];
      const valueSeen = new Set<string>();
      for (const raw of option.values ?? []) {
        const value = clean(raw);
        if (!value) continue;
        const key = value.toLowerCase();
        if (valueSeen.has(key)) continue;
        valueSeen.add(key);
        values.push(value);
      }
      if (values.length === 0) return null;
      return { name, values };
    })
    .filter((option): option is NormalizedOption => Boolean(option))
    .filter((option) => {
      const key = option.name.toLowerCase();
      if (seen.has(key)) {
        throw new StudioError(422, `Option "${option.name}" is duplicated.`);
      }
      seen.add(key);
      return true;
    });
  if (options.length > 3) {
    throw new StudioError(422, "A product can have at most 3 options.");
  }
  return options;
}

function normalizeVariants(
  options: NormalizedOption[],
  input: StudioVariantInput[] | null | undefined,
): NormalizedVariant[] {
  const source = input ?? [];
  const optionNames = options.map((option) => option.name);
  const combinationCount = options.reduce(
    (total, option) => total * Math.max(1, option.values.length),
    1,
  );
  if (combinationCount > 100) {
    throw new StudioError(
      422,
      "A product can generate at most 100 variant combinations in this slice.",
    );
  }

  if (options.length === 0 && source.length > 100) {
    throw new StudioError(
      422,
      "A product can have at most 100 direct variants in this slice.",
    );
  }

  if (options.length === 0 && source.length === 0) {
    return [
      {
        id: null,
        title: "Default",
        details: null,
        imageUrl: null,
        images: [],
        videoUrl: null,
        videoDurationSeconds: null,
        sku: null,
        ean: null,
        upc: null,
        barcode: null,
        options: {},
        sellerId: null,
      },
    ];
  }

  if (options.length > 0 && source.length === 0) {
    throw new StudioError(422, "Generate at least one variant combination.");
  }

  const combinations = new Set<string>();
  const skus = new Map<string, number>();
  const optionValuesByName = new Map(
    options.map((option) => [
      option.name,
      new Set(option.values.map((value) => value.toLowerCase())),
    ]),
  );
  return source.map((variant, index) => {
    const values = variant.options ?? {};
    const normalizedOptions: Record<string, string> = {};
    for (const name of optionNames) {
      const value = clean(values[name]);
      if (!value) {
        throw new StudioError(
          422,
          `Variant ${index + 1} is missing a value for "${name}".`,
        );
      }
      if (!optionValuesByName.get(name)?.has(value.toLowerCase())) {
        throw new StudioError(
          422,
          `Variant ${index + 1} has an unknown value "${value}" for "${name}".`,
        );
      }
      normalizedOptions[name] = value;
    }
    const combo = optionNames
      .map((name) => `${name}:${normalizedOptions[name].toLowerCase()}`)
      .join("|");
    if (options.length > 0 && combinations.has(combo)) {
      throw new StudioError(422, "Variant combinations must be unique.");
    }
    combinations.add(combo);

    const sku = clean(variant.sku);
    if (sku) {
      const key = sku.toLowerCase();
      if (skus.has(key)) {
        throw new StudioError(422, `Duplicate SKU "${sku}".`);
      }
      skus.set(key, index);
    }

    const legacyImage = clean(variant.image_url);
    const rawImages =
      Array.isArray(variant.images) && variant.images !== null
        ? variant.images
        : legacyImage
          ? [legacyImage]
          : [];
    const images: string[] = [];
    const seenImages = new Set<string>();
    for (const raw of rawImages) {
      const value = clean(raw);
      if (!value) continue;
      if (!isHttpUrl(value)) {
        throw new StudioError(
          422,
          `Variant ${index + 1}: image URLs must start with http:// or https://.`,
        );
      }
      if (seenImages.has(value)) continue;
      seenImages.add(value);
      images.push(value);
    }
    if (images.length > MAX_VARIANT_IMAGES) {
      throw new StudioError(
        422,
        `Variant ${index + 1} can have at most ${MAX_VARIANT_IMAGES} images.`,
      );
    }
    const videoUrl = clean(variant.video_url);
    if (videoUrl && !isHttpUrl(videoUrl)) {
      throw new StudioError(
        422,
        `Variant ${index + 1}: the video URL must start with http:// or https://.`,
      );
    }
    const durationNumber = Number(variant.video_duration_seconds);
    const videoDurationSeconds =
      videoUrl && Number.isFinite(durationNumber) && durationNumber > 0
        ? durationNumber
        : null;

    return {
      id: clean(variant.id),
      title:
        clean(variant.title) ||
        (optionNames.length > 0
          ? optionNames.map((name) => normalizedOptions[name]).join(" / ")
          : source.length === 1
            ? "Default"
            : `Variant ${index + 1}`),
      details: clean(variant.details),
      imageUrl: images[0] ?? null,
      images,
      videoUrl: videoUrl || null,
      videoDurationSeconds,
      sku,
      ean: clean(variant.ean),
      upc: clean(variant.upc),
      barcode: clean(variant.barcode),
      options: options.length > 0 ? normalizedOptions : {},
      sellerId: clean(variant.seller_id),
    };
  });
}

function optionsEqual(a: NormalizedOption[], b: NormalizedOption[]): boolean {
  if (a.length !== b.length) return false;
  const normalize = (options: NormalizedOption[]) =>
    options
      .map((option) => ({
        name: option.name.toLowerCase(),
        values: [...option.values].map((value) => value.toLowerCase()).sort(),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

async function loadCurrentOptions(
  scope: MedusaContainer,
  productId: string,
): Promise<Array<{ id: string; name: string; values: string[] }>> {
  const q = query(scope);
  const { data: products } = await q.graph({
    entity: "product",
    fields: ["id", "options.id", "options.title", "options.values.id", "options.values.value"],
    filters: { id: productId },
  });
  const options = products?.[0]?.options ?? [];

  return (options ?? []).map((option: any) => ({
    id: option.id,
    name: String(option.title ?? ""),
    values: (option.values ?? [])
      .map((value: any) => value.value)
      .filter((value: unknown): value is string => Boolean(value)),
  }));
}

async function validateSkuUniqueness(
  scope: MedusaContainer,
  productId: string,
  variants: NormalizedVariant[],
) {
  const skus = variants
    .map((variant) => variant.sku)
    .filter((sku): sku is string => Boolean(sku));
  if (skus.length === 0) return;

  const q = query(scope);
  const { data: existing } = await q.graph({
    entity: "variant",
    fields: ["id", "sku", "product_id"],
    filters: { sku: skus },
    pagination: { take: 500, skip: 0 },
  });
  for (const row of existing ?? []) {
    if (productId && row.product_id === productId) {
      // The draft's own variants may be replaced; payload-level duplicate
      // checks already prevent two variants sharing the same SKU.
      continue;
    }
    // NOTE: soft-deleted products keep their variant and offer inventory item,
    // so the SKU stays reserved until that data is cleaned up. Reusing it would
    // fail later at offer provisioning with a duplicate inventory SKU.
    throw new StudioError(422, `SKU "${row.sku}" is already in use.`);
  }
}

async function replaceOptionsAndVariants(
  scope: MedusaContainer,
  productId: string,
  options: NormalizedOption[],
  variants: NormalizedVariant[],
) {
  const q = query(scope);
  const { data: currentVariants } = await q.graph({
    entity: "variant",
    fields: ["id"],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });
  const variantIds = (currentVariants ?? [])
    .map((variant: any) => variant.id)
    .filter((id: unknown): id is string => Boolean(id));
  if (variantIds.length > 0) {
    await deleteProductVariantsWorkflow(scope).run({
      input: { ids: variantIds },
    });
  }

  const currentOptions = await loadCurrentOptions(scope, productId);
  let createdOptions: any[] = [];
  if (options.length > 0) {
    const { result } = await createProductOptionsWorkflow(scope).run({
      input: {
        product_options: options.map((option, index) => ({
          title: option.name,
          values: option.values,
          is_exclusive: true,
          metadata: { studio_order: index },
        })) as any,
      },
    });
    createdOptions = result ?? [];
  }

  await updateProductsWorkflow(scope).run({
    input: {
      selector: { id: productId },
      update: {
        option_ids: createdOptions.map((option) => option.id),
      } as any,
    },
  });

  if (currentOptions.length > 0) {
    await deleteProductOptionsWorkflow(scope).run({
      input: { ids: currentOptions.map((option) => option.id) },
    });
  }

  if (variants.length > 0) {
    await createProductVariantsWorkflow(scope).run({
      input: {
        product_variants: variants.map((variant) => ({
          product_id: productId,
          title: variant.title,
          sku: variant.sku ?? undefined,
          ean: variant.ean ?? undefined,
          upc: variant.upc ?? undefined,
          barcode: variant.barcode ?? undefined,
          metadata: variantMetadataFrom(variant),
          ...(Object.keys(variant.options).length > 0
            ? { options: variant.options }
            : {}),
          manage_inventory: false,
        })),
      },
    });
  }
}

async function syncVariants(
  scope: MedusaContainer,
  productId: string,
  variants: NormalizedVariant[],
) {
  const q = query(scope);
  const { data: currentVariants } = await q.graph({
    entity: "variant",
    fields: [
      "id",
      "title",
      "sku",
      "ean",
      "upc",
      "barcode",
      "metadata",
      "options.value",
      "options.option.title",
    ],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });
  const currentOptionMap = (variant: any): Record<string, string> => {
    const mapping: Record<string, string> = {};
    for (const entry of variant?.options ?? []) {
      const name = entry?.option?.title;
      const value = entry?.value;
      if (!name || !value || name === "__default__" || value === "__default__") continue;
      mapping[String(name)] = String(value);
    }
    return mapping;
  };
  const current = new Map<string, any>(
    (currentVariants ?? []).map((variant: any) => [variant.id, variant]),
  );
  const desiredIds = new Set<string>();
  const toCreate: NormalizedVariant[] = [];

  for (const variant of variants) {
    if (!variant.id || !current.has(variant.id)) {
      toCreate.push(variant);
      continue;
    }
    desiredIds.add(variant.id);
    const previous = current.get(variant.id);
    const update: Record<string, unknown> = {};
    for (const key of ["title", "sku", "ean", "upc", "barcode"] as const) {
      if ((previous?.[key] ?? null) !== (variant[key] ?? null)) {
        update[key] = variant[key];
      }
    }
    if (!variantOptionsEqual(currentOptionMap(previous), variant.options)) {
      update.options = variant.options;
    }
    const previousMetadata = (previous?.metadata ?? {}) as Record<string, unknown>;
    const previousDetails = previousMetadata[VARIANT_DETAILS_KEY] ?? null;
    const previousImages = effectiveVariantImages(previousMetadata, {
      imageUrl:
        typeof previousMetadata[VARIANT_IMAGE_KEY] === "string"
          ? previousMetadata[VARIANT_IMAGE_KEY]
          : null,
    });
    const previousVideo = effectiveVariantVideo(previousMetadata);
    if (
      previousDetails !== variant.details ||
      JSON.stringify(previousImages) !== JSON.stringify(variant.images) ||
      (previousVideo.url ?? null) !== (variant.videoUrl ?? null) ||
      (previousVideo.durationSeconds ?? null) !== (variant.videoDurationSeconds ?? null)
    ) {
      update.metadata = variantMetadataFrom(variant, previousMetadata);
    }
    if (Object.keys(update).length > 0) {
      await updateProductVariantsWorkflow(scope).run({
        input: {
          selector: { id: variant.id, product_id: productId },
          update,
        },
      });
    }
  }

  if (toCreate.length > 0) {
    await createProductVariantsWorkflow(scope).run({
      input: {
        product_variants: toCreate.map((variant) => ({
          product_id: productId,
          title: variant.title,
          sku: variant.sku ?? undefined,
          ean: variant.ean ?? undefined,
          upc: variant.upc ?? undefined,
          barcode: variant.barcode ?? undefined,
          metadata: variantMetadataFrom(variant),
          ...(Object.keys(variant.options).length > 0
            ? { options: variant.options }
            : {}),
          manage_inventory: false,
        })),
      },
    });
  }

  const remove = [...current.keys()].filter((id) => !desiredIds.has(id));
  if (remove.length > 0) {
    await deleteProductVariantsWorkflow(scope).run({
      input: { ids: remove },
    });
  }
}

export function studioReadiness(product: {
  title?: string | null;
  category_id?: string | null;
  variants?: Array<{ id?: string; sku?: string; title?: string }>;
  offers?: Array<{
    variant_id: string;
    prices: Array<{
      currency_code: string;
      amount: number;
      min_quantity?: number | null;
    }>;
  }>;
}) {
  const variants = product.variants ?? [];
  const offers = product.offers ?? [];
  const pricingReady =
    variants.length > 0 &&
    variants.every((variant) =>
      offers.some(
        (offer) =>
          offer.variant_id === variant.id &&
          offer.prices.some(
            (price) =>
              price.currency_code === "inr" &&
              (price.min_quantity === null ||
                price.min_quantity === undefined) &&
              price.amount > 0,
          ),
      ),
    );
  const checks = [
    {
      key: "title",
      label: "Product title",
      ok: Boolean(product.title?.trim()),
      required: true,
    },
    {
      key: "category",
      label: "Category",
      ok: Boolean(product.category_id),
      required: true,
    },
    {
      key: "variants",
      label: "At least one variant",
      ok: variants.length > 0,
      required: true,
    },
    {
      key: "skus",
      label: "Every variant has a SKU",
      ok:
        variants.length > 0 &&
        variants.every((variant) => Boolean(variant.sku?.trim())),
      required: true,
    },
    {
      key: "pricing",
      label: "Every variant has an INR base price on an offer",
      ok: pricingReady,
      required: true,
    },
  ];
  return {
    ready: checks.every((check) => !check.required || check.ok),
    checks,
  };
}

type VisibilityGate = {
  evaluated?: boolean;
  enabled?: boolean;
  visible?: boolean;
  gates?: {
    published_and_channel?: boolean;
    offer?: boolean;
    price?: boolean;
    stock?: boolean;
  };
  blocker?: {
    code?: string;
    message?: string;
    variant_id?: string | null;
    offer_id?: string | null;
    seller_name?: string | null;
  } | null;
  selected_offer?: Record<string, unknown> | null;
  checked_at?: string;
};

async function loadCommercialVisibility(productId: string): Promise<{
  b2c: VisibilityGate;
  b2b: VisibilityGate;
  rule: string;
}> {
  try {
    const response = await experienceAdminFetch(
      "/v1/internal/catalogue/readiness",
      {
        method: "POST",
        body: { product_ids: [productId] },
      },
    );
    if (response.status !== 200) throw new Error("readiness unavailable");
    const item = Array.isArray(response.body.items)
      ? (response.body.items[0] as
          | { channels?: { b2c?: VisibilityGate; b2b?: VisibilityGate } }
          | undefined)
      : undefined;
    return {
      b2c: item?.channels?.b2c ?? { evaluated: false, visible: false },
      b2b: item?.channels?.b2b ?? { evaluated: false, visible: false },
      rule:
        typeof response.body.rule === "string"
          ? response.body.rule
          : "published + channel + price + stock",
    };
  } catch {
    return {
      b2c: { evaluated: false, visible: false },
      b2b: { evaluated: false, visible: false },
      rule: "published + channel + price + stock",
    };
  }
}

/**
 * Channel a studio-created product must join to be visible to the storefront.
 * Prefers the deployment setting, then the channel whose name contains "B2C".
 */
async function defaultStorefrontChannelId(
  scope: MedusaContainer,
): Promise<string | null> {
  const configured = process.env.MEDUSA_B2C_SALES_CHANNEL_ID?.trim();
  if (configured) return configured;
  const q = query(scope);
  const { data } = await q.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
    pagination: { take: 20, skip: 0 },
  });
  const rows = (data ?? []) as Array<{ id: string; name?: string | null }>;
  return (
    rows.find((row) => (row.name ?? "").toLowerCase().includes("b2c"))?.id ??
    rows[0]?.id ??
    null
  );
}

/**
 * Stock new seller offers so they are purchasable. Without an inventory level the offer reports
 * out of stock and the storefront hides its price, which is why studio-created products were
 * invisible even once published.
 */
async function provisionOfferStock(
  scope: MedusaContainer,
  sellerId: string,
  skus: string[],
): Promise<void> {
  const wanted = skus.map((sku) => sku.trim()).filter(Boolean);
  if (wanted.length === 0) return;
  const quantity = Math.max(1, Number(process.env.STUDIO_DEFAULT_STOCK ?? "50") || 50);
  const q = query(scope);
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    filters: { id: sellerId },
    pagination: { take: 1, skip: 0 },
  });
  const locationId =
    ((sellers?.[0] as { stock_locations?: Array<{ id?: string }> } | undefined)
      ?.stock_locations ?? [])[0]?.id ?? null;
  if (!locationId) return;

  const { data: items } = await q.graph({
    entity: "inventory_item",
    fields: ["id", "sku"],
    filters: { sku: wanted },
    pagination: { take: 500, skip: 0 },
  });
  const itemIds = (items ?? [])
    .map((item: { id?: string }) => item.id)
    .filter((id): id is string => Boolean(id));
  if (itemIds.length === 0) return;

  const { data: levels } = await q.graph({
    entity: "inventory_level",
    fields: ["inventory_item_id", "location_id"],
    filters: { location_id: locationId, inventory_item_id: itemIds },
    pagination: { take: 500, skip: 0 },
  });
  const stocked = new Set(
    (levels ?? []).map((level: { inventory_item_id?: string }) => level.inventory_item_id),
  );
  const missing = itemIds.filter((id) => !stocked.has(id));
  if (missing.length === 0) return;

  await createInventoryLevelsWorkflow(scope).run({
    input: {
      inventory_levels: missing.map((inventoryItemId) => ({
        inventory_item_id: inventoryItemId,
        location_id: locationId,
        stocked_quantity: quantity,
      })),
    } as never,
  });
}

/**
 * Variant-level seller assignment. Each sellable variant names its seller, so offers are created
 * for exactly those SKUs instead of every SKU on the product.
 */
function groupVariantsBySeller(
  variants: NormalizedVariant[],
  fallbackSellerId: string | null,
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const variant of variants) {
    const seller = variant.sellerId ?? fallbackSellerId;
    const sku = (variant.sku ?? "").trim();
    if (!seller || !sku) continue;
    const list = groups.get(seller) ?? [];
    list.push(sku);
    groups.set(seller, list);
  }
  return groups;
}

async function ensureSellerOffers(
  scope: MedusaContainer,
  sellerId: string,
  productId: string,
  actorId: string,
  onlySkus?: string[],
) {
  const q = query(scope);
  const { data: variants } = await q.graph({
    entity: "variant",
    fields: ["id", "title", "sku"],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });
  const skuFilter = onlySkus
    ? new Set(onlySkus.map((sku) => sku.trim()).filter(Boolean))
    : null;
  const candidates = (variants ?? []).filter(
    (variant: any) =>
      variant.id &&
      String(variant.sku ?? "").trim() &&
      (!skuFilter || skuFilter.has(String(variant.sku ?? "").trim())),
  );
  if (candidates.length === 0) return;

  const { data: existing } = await q.graph({
    entity: "offer",
    fields: ["variant_id"],
    filters: {
      seller_id: sellerId,
      variant_id: candidates.map((variant: any) => variant.id),
    },
    pagination: { take: 500, skip: 0 },
  });
  const existingVariants = new Set(
    (existing ?? []).map((offer: any) => offer.variant_id),
  );
  const missing = candidates.filter(
    (variant: any) => !existingVariants.has(variant.id),
  );
  if (missing.length === 0) return;

  const { data: sellerOffers } = await q.graph({
    entity: "offer",
    fields: ["shipping_profile_id"],
    filters: { seller_id: sellerId },
    pagination: { take: 50, skip: 0 },
  });
  let shippingProfileId =
    (sellerOffers ?? [])
      .map((offer: any) => offer.shipping_profile_id)
      .find(Boolean) ?? null;
  if (!shippingProfileId) {
    // An offer must ship under the profile the store's delivery options use.
    // Taking the first profile in the table selected "Default Shipping
    // Profile", while every shipping option used "Marketplace Shipping"; Medusa
    // then refused to complete those carts ("shipping profiles ... not
    // satisfied"). Follow the shipping option instead.
    const { data: options } = await q.graph({
      entity: "shipping_option",
      fields: ["shipping_profile_id"],
      pagination: { take: 1, skip: 0 },
    });
    shippingProfileId = options?.[0]?.shipping_profile_id ?? null;
  }
  if (!shippingProfileId) {
    const { data: profiles } = await q.graph({
      entity: "shipping_profile",
      fields: ["id"],
      pagination: { take: 1, skip: 0 },
    });
    shippingProfileId = profiles?.[0]?.id ?? null;
  }
  if (!shippingProfileId) {
    throw new StudioError(
      422,
      "No shipping profile is configured, so the seller offer could not be provisioned.",
    );
  }

  await createOffersWorkflow(scope).run({
    input: {
      offers: missing.map((variant: any) => ({
        seller_id: sellerId,
        variant_id: variant.id,
        shipping_profile_id: shippingProfileId,
        sku: variant.sku,
        inventory_items: [
          {
            sku: variant.sku,
            title: variant.title ?? variant.sku,
            required_quantity: 1,
          },
        ],
        prices: [],
        manage_inventory: false,
        created_by: actorId,
      })) as any,
    },
  });
}

export async function sellerOwnedProductIds(
  scope: MedusaContainer,
  sellerId: string,
): Promise<string[]> {
  const q = query(scope);
  const [{ data: links }, { data: actions }] = await Promise.all([
    q.graph({
      entity: "product_seller",
      fields: ["product_id"],
      filters: { seller_id: sellerId },
    }),
    q.graph({
      entity: "product_change_action",
      fields: ["product_id"],
      filters: {
        action: "PRODUCT_ADD",
        product_change: { created_by: sellerId },
      },
    }),
  ]);
  const linkedIds = new Set(
    (links ?? [])
      .map((row: any) => String(row?.product_id ?? ""))
      .filter(Boolean),
  );
  const actionIds = Array.from(
    new Set(
      (actions ?? [])
        .map((row: any) => String(row?.product_id ?? ""))
        .filter(Boolean),
    ),
  );
  // Historical creator activity only counts for genuinely unlinked legacy products. Once a
  // product is linked to current seller(s), removing the old seller's link must revoke access.
  let unlinkedCreatorIds = actionIds;
  if (actionIds.length > 0) {
    const { data: anyLinks } = await q.graph({
      entity: "product_seller",
      fields: ["product_id"],
      filters: { product_id: actionIds },
      pagination: { take: 500, skip: 0 },
    });
    const currentlyLinked = new Set(
      (anyLinks ?? []).map((row: any) => String(row?.product_id ?? "")),
    );
    unlinkedCreatorIds = actionIds.filter((id) => !currentlyLinked.has(id));
  }
  return Array.from(new Set([...linkedIds, ...unlinkedCreatorIds]));
}

export async function loadStudioMeta(
  scope: MedusaContainer,
  mode: StudioMode,
  sellerId: string | null,
  search: string,
) {
  const q = query(scope);
  const term = search.trim();
  const sellerProductIds =
    mode === "vendor" && sellerId
      ? await sellerOwnedProductIds(scope, sellerId)
      : null;

  const productFilter: Record<string, unknown> = {
    ...(term ? { title: { $ilike: `%${term}%` } } : {}),
    ...(sellerProductIds ? { id: sellerProductIds } : {}),
  };

  const [
    { data: categories },
    { data: tags },
    { data: catalogue },
    { data: channels },
  ] = await Promise.all([
      q.graph({
        entity: "product_category",
        fields: ["id", "name", "parent_category_id"],
        pagination: { take: 500, skip: 0 },
      }),
      q.graph({
        entity: "product_tag",
        fields: ["id", "value"],
        pagination: { take: 500, skip: 0 },
      }),
      sellerProductIds && sellerProductIds.length === 0
        ? Promise.resolve({ data: [] })
        : q.graph({
            entity: "product",
            fields: ["id", "title", "thumbnail", "status", "categories.name"],
            filters: productFilter,
            pagination: { take: 8, skip: 0 },
          }),
      q.graph({
        entity: "sales_channel",
        fields: ["id", "name"],
        pagination: { take: 50, skip: 0 },
      }),
    ]);

  return {
    categories: (categories ?? []).sort((a: any, b: any) =>
      String(a.name ?? "").localeCompare(String(b.name ?? "")),
    ),
    tags: (tags ?? []).sort((a: any, b: any) =>
      String(a.value ?? "").localeCompare(String(b.value ?? "")),
    ),
    channels: (channels ?? [])
      .map((channel: any) => ({
        id: String(channel.id ?? ""),
        name: String(channel.name ?? ""),
      }))
      .filter((channel: { id: string }) => Boolean(channel.id))
      .sort((a: { name: string }, b: { name: string }) =>
        a.name.localeCompare(b.name),
      ),
    catalogue: catalogue ?? [],
  };
}

export type StudioPickupContext = {
  available: boolean;
  coverage_mode: PickupCoverageMode | null;
  by_seller: Record<string, PickupPointRecord[]>;
  /** Pickup pincode routing rows per seller (from pickup_coverage). */
  routing_by_seller: Record<string, PickupCoverageRowRecord[]>;
  viewer_seller_id: string | null;
  error: string | null;
};

/**
 * True when pickup pincode routing (or a seller-level coverage default) applies
 * to any of these SKUs, so a single product pickup pin must not be used.
 */
export function sellerHasPickupRouting(
  rows: PickupCoverageRowRecord[] | undefined,
  skus: Array<string | null | undefined>,
): boolean {
  if (!rows || rows.length === 0) return false;
  const wanted = new Set(
    skus
      .map((sku) => String(sku ?? "").trim().toUpperCase())
      .filter(Boolean),
  );
  return rows.some((row) => {
    if (!row.sku) return true; // seller-level route/default applies to every SKU
    return wanted.has(row.sku.trim().toUpperCase());
  });
}

async function loadPickupContextForSellers(
  sellerIds: string[],
  viewerSellerId: string | null,
): Promise<StudioPickupContext> {
  const requestedSellers = [
    ...new Set(sellerIds.map((id) => id.trim()).filter(Boolean)),
  ];
  // Vendor callers may only read their own seller's pickup register rows.
  const unique = viewerSellerId
    ? requestedSellers.filter((id) => id === viewerSellerId)
    : requestedSellers;
  if (unique.length === 0) {
    return {
      available: true,
      coverage_mode: null,
      by_seller: {},
      routing_by_seller: {},
      viewer_seller_id: viewerSellerId,
      error: null,
    };
  }
  try {
    const results = await Promise.all(
      unique.map(async (id) => {
        const [response, coverage] = await Promise.all([
          fetchPickupPointsForSeller(id, null, viewerSellerId),
          fetchPickupCoverage({ sellerId: id }, null, viewerSellerId),
        ]);
        return [id, response, coverage] as const;
      }),
    );
    const by_seller: Record<string, PickupPointRecord[]> = {};
    const routing_by_seller: Record<string, PickupCoverageRowRecord[]> = {};
    let coverageMode: PickupCoverageMode | null = null;
    for (const [id, response, coverage] of results) {
      by_seller[id] = response.points;
      routing_by_seller[id] = coverage.rows;
      coverageMode = response.coverage_mode;
    }
    return {
      available: true,
      coverage_mode: coverageMode,
      by_seller,
      routing_by_seller,
      viewer_seller_id: viewerSellerId,
      error: null,
    };
  } catch (error) {
    return {
      available: false,
      coverage_mode: null,
      by_seller: {},
      routing_by_seller: {},
      viewer_seller_id: viewerSellerId,
      error: (error as Error).message,
    };
  }
}

type StudioFulfilmentReadiness = {
  ok: boolean;
  available: boolean;
  coverage_mode: PickupCoverageMode | null;
  blockers: FulfilmentReadinessIssue[];
  warnings: FulfilmentReadinessIssue[];
};

async function evaluateStudioFulfilmentReadiness(input: {
  config: ProductFulfilmentConfig;
  sellers: Array<{ seller_id: string; skus: string[] }>;
  pendingSellerIds?: string[];
  actorId?: string | null;
}): Promise<StudioFulfilmentReadiness> {
  const { config, sellers } = input;
  if (config.mode === "delivery_only") {
    return {
      ok: true,
      available: true,
      coverage_mode: null,
      blockers: [],
      warnings: [],
    };
  }
  const pins: Record<string, string> = { ...config.pickup_point_by_seller };
  for (const sellerId of input.pendingSellerIds ?? []) {
    if (sellerId) pins[sellerId] = PENDING_PICKUP_POINT;
  }
  try {
    const result = await checkPickupFulfilment(
      {
        mode: config.mode,
        pickup_point_by_seller: pins,
        sellers,
      },
      input.actorId,
    );
    return {
      ok: result.ok,
      available: true,
      coverage_mode: result.coverage_mode,
      blockers: result.blockers,
      warnings: result.warnings,
    };
  } catch (error) {
    const message = `Unable to verify pickup coverage: ${(error as Error).message}`;
    if (config.mode === "pickup_only") {
      return {
        ok: false,
        available: false,
        coverage_mode: null,
        blockers: [{ code: "pickup_check_unavailable", message }],
        warnings: [],
      };
    }
    return {
      ok: true,
      available: false,
      coverage_mode: null,
      blockers: [],
      warnings: [{ code: "pickup_check_unavailable", message }],
    };
  }
}

function sellerSkusFromOffers(
  offers: Array<{ seller_id?: string | null; sku?: string | null }>,
  variants: Array<{ seller_id?: string | null; sku?: string | null }>,
): Array<{ seller_id: string; skus: string[] }> {
  const map = new Map<string, Set<string>>();
  for (const offer of offers) {
    const sellerId = clean(offer.seller_id);
    if (!sellerId) continue;
    const set = map.get(sellerId) ?? new Set<string>();
    const sku = clean(offer.sku);
    if (sku) set.add(sku);
    map.set(sellerId, set);
  }
  for (const variant of variants) {
    const sellerId = clean(variant.seller_id);
    if (!sellerId) continue;
    const set = map.get(sellerId) ?? new Set<string>();
    const sku = clean(variant.sku);
    if (sku) set.add(sku);
    map.set(sellerId, set);
  }
  return [...map.entries()].map(([sellerId, skus]) => ({
    seller_id: sellerId,
    skus: [...skus],
  }));
}

function studioFulfilmentView(
  metadata: Record<string, unknown> | null | undefined,
): {
  mode: ProductFulfilmentMode;
  pickup_point_by_seller: Record<string, string>;
  configuration_error: string | null;
  allows_delivery: boolean;
  allows_pickup: boolean;
} {
  const parsed = parseProductFulfilmentMetadata(metadata);
  if (!parsed.ok) {
    return {
      mode: "both",
      pickup_point_by_seller: {},
      configuration_error: parsed.error,
      allows_delivery: false,
      allows_pickup: false,
    };
  }
  return {
    mode: parsed.config.mode,
    pickup_point_by_seller: parsed.config.pickup_point_by_seller,
    configuration_error: null,
    allows_delivery: fulfilmentAllowsDelivery(parsed.config.mode),
    allows_pickup: fulfilmentAllowsPickup(parsed.config.mode),
  };
}

export async function loadStudioProduct(
  scope: MedusaContainer,
  mode: StudioMode,
  sellerId: string | null,
  productId: string,
) {
  const q = query(scope);
  const { data: products } = await q.graph({
    entity: "product",
    fields: productFields,
    filters: { id: productId },
  });
  const product = products?.[0];
  if (!product) {
    throw new StudioError(404, "Product not found.");
  }

  const owned =
    mode === "admin" ||
    (sellerId
      ? (await sellerOwnedProductIds(scope, sellerId)).includes(productId)
      : false);

  if (mode === "vendor" && !owned) {
    throw new StudioError(404, "Product not found.");
  }

  const { data: attributes } = await q.graph({
    entity: "product_attribute",
    fields: ["id", "name", "type", "metadata", "rank"],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });

  const valueMap = new Map<string, string[]>();
  for (const value of product.product_attribute_values ?? []) {
    const attributeId = value?.attribute?.id;
    if (!attributeId || !value?.name) continue;
    const values = valueMap.get(attributeId) ?? [];
    values.push(String(value.name));
    valueMap.set(attributeId, values);
  }

  const specifications = (attributes ?? [])
    .filter((attribute: any) => attribute?.metadata?.[STUDIO_ATTRIBUTE_FLAG] === true)
    .map((attribute: any) => ({
      id: attribute.id,
      name: attribute.name,
      value: (valueMap.get(attribute.id) ?? []).join(", "),
      unit: clean(attribute?.metadata?.unit) ?? "",
      rank: attribute.rank ?? 0,
      studio_order: Number(attribute?.metadata?.studio_order ?? 0),
    }))
    .sort(
      (a: any, b: any) =>
        a.studio_order - b.studio_order || a.rank - b.rank,
    );

  const variantRows = await graphAllRows(
    q,
    "variant",
    [
      "id",
      "title",
      "sku",
      "ean",
      "upc",
      "barcode",
      "metadata",
      "manage_inventory",
      "allow_backorder",
      "options.value",
      "options.option.title",
    ],
    { product_id: productId },
  );
  const optionRows = (product.options ?? [])
    .map((option: any) => ({
      id: option.id,
      name: String(option.title ?? ""),
      studio_order: Number(option.metadata?.studio_order ?? 0),
      values: (option.values ?? [])
        .map((value: any) => value.value)
        .filter((value: unknown): value is string => Boolean(value)),
    }))
    .filter((option: any) => option.name !== "__default__")
    .sort((left: any, right: any) => left.studio_order - right.studio_order);

  const metadata = product.metadata ?? {};
  // Admin can edit every product. Seller direct edits are audited and surfaced
  // in Seller activity so Admin can review and correct them.
  const canEdit = mode === "admin" || owned;
  const studioManaged = metadata.buildkart_product_studio === true;

  const loadedVariants = sortStudioVariants(
    (variantRows ?? []).map((variant: any) => {
      const images = effectiveVariantImages(variant.metadata, {
        thumbnail: product.thumbnail ?? null,
      });
      const video = effectiveVariantVideo(variant.metadata);
      return {
        id: variant.id,
        title: variant.title ?? "",
        details: String(variant.metadata?.[VARIANT_DETAILS_KEY] ?? ""),
        image_url: images[0] ?? "",
        images,
        video_url: video.url ?? "",
        video_duration_seconds: video.durationSeconds,
        sku: variant.sku ?? "",
        ean: variant.ean ?? "",
        upc: variant.upc ?? "",
        barcode: variant.barcode ?? "",
        manage_inventory: Boolean(variant.manage_inventory),
        allow_backorder: Boolean(variant.allow_backorder),
        options: Object.fromEntries(
          (variant.options ?? [])
            .map((entry: any) => [entry?.option?.title, entry?.value])
            .filter(
              ([name, value]: [unknown, unknown]) =>
                Boolean(name && value) &&
                name !== "__default__" &&
                value !== "__default__",
            ),
        ),
      };
    }),
    optionRows,
  );

  const variantIds = loadedVariants
    .map((variant: any) => variant.id)
    .filter((id: unknown): id is string => Boolean(id));
  const offerRows = variantIds.length
    ? await graphAllRows(
        q,
        "offer",
        [
          "id",
          "seller_id",
          "variant_id",
          "product_id",
          "sku",
          "metadata",
          "prices.id",
          "prices.amount",
          "prices.currency_code",
          "prices.min_quantity",
          "prices.max_quantity",
          "prices.price_rules.attribute",
          "prices.price_rules.value",
        ],
        mode === "vendor" && sellerId
          ? { variant_id: variantIds, seller_id: sellerId }
          : { variant_id: variantIds },
      )
    : [];
  const allProductOffers = await graphAllRows(
    q,
    "offer",
    ["id", "variant_id", "seller_id"],
    { product_id: productId },
  );
  const totalOfferCount = allProductOffers.length;

  const sellerIds = Array.from(
    new Set(
      (offerRows ?? [])
        .map((offer: any) => offer.seller_id)
        .filter((id: unknown): id is string => Boolean(id)),
    ),
  );
  const { data: sellerRows } = sellerIds.length
    ? await q.graph({
        entity: "seller",
        fields: ["id", "name"],
        filters: { id: sellerIds },
        pagination: { take: 100, skip: 0 },
      })
    : { data: [] };
  const sellerNames = new Map<string, string>(
    (sellerRows ?? []).map((seller: any) => [seller.id, seller.name]),
  );

  const sellerByVariant = new Map<string, string>();
  for (const offer of offerRows ?? []) {
    if (
      offer?.variant_id &&
      offer?.seller_id &&
      !sellerByVariant.has(offer.variant_id)
    ) {
      sellerByVariant.set(offer.variant_id, offer.seller_id);
    }
  }
  for (const variant of loadedVariants) {
    (variant as { seller_id?: string }).seller_id =
      sellerByVariant.get(variant.id) ?? "";
    (variant as { has_foreign_seller_offer?: boolean }).has_foreign_seller_offer =
      mode === "vendor" &&
      Boolean(sellerId) &&
      allProductOffers.some(
        (offer: any) =>
          String(offer?.variant_id ?? "") === String(variant.id ?? "") &&
          Boolean(offer?.seller_id) &&
          String(offer.seller_id) !== sellerId,
      );
  }

  const b2bPricing = (metadata.buildkart_b2b_pricing ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const loadedOffers = (offerRows ?? []).map((offer: any) => ({
    id: offer.id,
    seller_id: offer.seller_id,
    seller_name: sellerNames.get(offer.seller_id) ?? offer.seller_id,
    variant_id: offer.variant_id,
    product_id: offer.product_id ?? null,
    sku: offer.sku ?? "",
    metadata: offer.metadata ?? {},
    list_price_minor:
      Number.isInteger(Number(offer.metadata?.list_price_minor)) &&
      Number(offer.metadata?.list_price_minor) > 0
        ? Number(offer.metadata?.list_price_minor)
        : null,
    gst_inclusive: offer.metadata?.gst_inclusive !== false,
    b2c_starts_at:
      typeof offer.metadata?.b2c_starts_at === "string"
        ? offer.metadata.b2c_starts_at
        : null,
    b2c_ends_at:
      typeof offer.metadata?.b2c_ends_at === "string"
        ? offer.metadata.b2c_ends_at
        : null,
    b2b_pricing: b2bPricing[offer.id] ?? null,
    prices: (offer.prices ?? []).filter(Boolean).map((price: any) => ({
      id: price.id,
      // Product Studio's offer prices follow the API's minor-unit contract, so
      // honour MEDUSA_MONEY_UNITS exactly like loadOfferPricing does.
      amount: medusaPriceToMinor(Number(price.amount)),
      currency_code: price.currency_code,
      min_quantity: price.min_quantity ?? null,
      max_quantity: price.max_quantity ?? null,
      rules: Object.fromEntries(
        (price.price_rules ?? [])
          .filter((rule: any) => rule.attribute !== "offer_id")
          .map((rule: any) => [rule.attribute, rule.value]),
      ),
    })),
  }));

  const { data: channelRows } = await q.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
    pagination: { take: 50, skip: 0 },
  });
  const availableChannels = (channelRows ?? [])
    .map((channel: { id?: string; name?: string }) => ({
      id: channel.id ?? "",
      name: channel.name ?? "",
    }))
    .filter((channel: { id: string }) => Boolean(channel.id))
    .sort((left: { name: string }, right: { name: string }) =>
      left.name.localeCompare(right.name),
    );

  const [{ data: activityRows }, visibility] = await Promise.all([
    q.graph({
      entity: "product_change_action",
      fields: [
        "id",
        "action",
        "details",
        "internal_note",
        "applied",
        "ordering",
        "created_at",
        "product_change.status",
        "product_change.created_by",
        "product_change.internal_note",
        "product_change.external_note",
      ],
      filters: { product_id: productId },
      pagination: { take: 50, skip: 0, order: { ordering: "DESC" } },
    }).catch(() => ({ data: [] })),
    loadCommercialVisibility(productId),
  ]);

  const issues: Array<Record<string, unknown>> = [];
  if (!String(product.title ?? "").trim()) {
    issues.push({
      id: "product-title",
      severity: "blocker",
      group: "product",
      message: "Product title is required.",
      view: "overview",
      field: "product-title",
    });
  }
  if (!product.categories?.[0]?.id) {
    issues.push({
      id: "product-category",
      severity: "blocker",
      group: "product",
      message: "Category is required.",
      view: "overview",
      field: "product-category",
    });
  }
  for (const variant of loadedVariants) {
    const label = `${variant.title || "Unnamed variant"}${
      variant.sku ? ` / ${variant.sku}` : ""
    }`;
    if (!variant.title?.trim()) {
      issues.push({
        id: `variant-title-${variant.id}`,
        severity: "blocker",
        group: "variants",
        message: `${label} needs a customer-facing name.`,
        view: "variants",
        field: `variant-title-${variant.id}`,
        variant_id: variant.id,
      });
    }
    if (!variant.details?.trim()) {
      issues.push({
        id: `variant-details-${variant.id}`,
        severity: "blocker",
        group: "variants",
        message: `${label} is missing customer-facing details.`,
        view: "variants",
        field: `variant-details-${variant.id}`,
        variant_id: variant.id,
      });
    }
    if (!variant.sku?.trim()) {
      issues.push({
        id: `variant-sku-${variant.id}`,
        severity: "blocker",
        group: "variants",
        message: `${label} needs a SKU.`,
        view: "variants",
        field: `variant-sku-${variant.id}`,
        variant_id: variant.id,
      });
    }
    const imageCount = Array.isArray(variant.images) ? variant.images.length : 0;
    if (imageCount < MAX_VARIANT_IMAGES) {
      issues.push({
        id: `variant-images-${variant.id}`,
        severity: "warning",
        group: "quality",
        message: `${label} has ${imageCount} of ${MAX_VARIANT_IMAGES} images.`,
        view: "variants",
        field: `variant-images-${variant.id}`,
        variant_id: variant.id,
      });
    }
    if (!variant.video_url) {
      issues.push({
        id: `variant-video-${variant.id}`,
        severity: "warning",
        group: "quality",
        message: `${label} has no video.`,
        view: "variants",
        field: `variant-video-${variant.id}`,
        variant_id: variant.id,
      });
    }
  }
  if (!product.thumbnail) {
    issues.push({
      id: "product-image",
      severity: "warning",
      group: "quality",
      message: "Product image is missing; customers will see a placeholder.",
      view: "overview",
      field: "product-thumbnail",
    });
  }
  if ((product.tags ?? []).length === 0) {
    issues.push({
      id: "product-tags",
      severity: "warning",
      group: "quality",
      message: "Add search tags to improve discovery.",
      view: "overview",
      field: "product-tags",
    });
  }
  if (visibility.b2c.evaluated && !visibility.b2c.visible) {
    issues.push({
      id: "b2c-visibility",
      severity: "blocker",
      group: "visibility",
      channel: "b2c",
      message:
        visibility.b2c.blocker?.message ??
        "Product is not commercially ready for B2C.",
      view:
        visibility.b2c.blocker?.code === "out_of_stock"
          ? "inventory"
          : visibility.b2c.blocker?.code === "missing_price" ||
              visibility.b2c.blocker?.code === "missing_offer"
            ? "variants"
            : "review",
      field:
        visibility.b2c.blocker?.code === "missing_price"
          ? `offer-price-${visibility.b2c.blocker?.offer_id ?? ""}`
          : undefined,
      variant_id: visibility.b2c.blocker?.variant_id ?? null,
      offer_id: visibility.b2c.blocker?.offer_id ?? null,
      seller_name: visibility.b2c.blocker?.seller_name ?? null,
    });
  }
  if (
    visibility.b2b.evaluated &&
    visibility.b2b.enabled !== false &&
    !visibility.b2b.visible
  ) {
    issues.push({
      id: "b2b-visibility",
      severity: "warning",
      group: "visibility",
      channel: "b2b",
      message:
        visibility.b2b.blocker?.message ??
        "B2B pricing is not configured.",
      view:
        visibility.b2b.blocker?.code === "out_of_stock"
          ? "inventory"
          : "variants",
      field:
        visibility.b2b.blocker?.code === "missing_price"
          ? `offer-price-${visibility.b2b.blocker?.offer_id ?? ""}`
          : undefined,
      variant_id: visibility.b2b.blocker?.variant_id ?? null,
      offer_id: visibility.b2b.blocker?.offer_id ?? null,
      seller_name: visibility.b2b.blocker?.seller_name ?? null,
    });
  }
  // ---- fulfilment policy + pickup register readiness ----
  const parsedFulfilment = parseProductFulfilmentMetadata(metadata);
  const fulfilmentView = studioFulfilmentView(metadata);
  const productSellerIds = [
    ...new Set(
      [
        ...loadedOffers.map((offer: any) => String(offer.seller_id ?? "")),
        ...loadedVariants.map((variant: any) => String(variant.seller_id ?? "")),
        ...(mode === "vendor" && sellerId ? [sellerId] : []),
      ].filter(Boolean),
    ),
  ];
  const pickupContext = await loadPickupContextForSellers(
    productSellerIds,
    mode === "vendor" ? sellerId : null,
  );
  if (!parsedFulfilment.ok) {
    issues.push({
      id: "fulfilment-config",
      severity: "blocker",
      group: "fulfilment",
      message: `Fulfilment configuration is invalid: ${parsedFulfilment.error}`,
      view: "overview",
      field: "product-fulfilment-mode",
    });
  } else if (parsedFulfilment.config.mode !== "delivery_only") {
    const sellerSkus = sellerSkusFromOffers(loadedOffers, loadedVariants);
    const routedSellerIds = new Set(
      sellerSkus
        .filter((entry) =>
          sellerHasPickupRouting(
            pickupContext.routing_by_seller?.[entry.seller_id],
            entry.skus,
          ),
        )
        .map((entry) => entry.seller_id),
    );
    const strippedPins = Object.fromEntries(
      Object.entries(parsedFulfilment.config.pickup_point_by_seller).filter(
        ([sellerId]) => !routedSellerIds.has(sellerId),
      ),
    );
    const fulfilmentReadiness = await evaluateStudioFulfilmentReadiness({
      config: {
        ...parsedFulfilment.config,
        pickup_point_by_seller: strippedPins,
      },
      sellers: sellerSkus,
    });
    const readinessIssues: FulfilmentReadinessIssue[] =
      parsedFulfilment.config.mode === "pickup_only"
        ? [...fulfilmentReadiness.blockers]
        : [...fulfilmentReadiness.warnings];
    for (const sellerId of routedSellerIds) {
      if (parsedFulfilment.config.pickup_point_by_seller[sellerId]) {
        readinessIssues.push({
          code: "pickup_routing_controls_pickup",
          seller_id: sellerId,
          message:
            "Pickup pincode routing is configured for this seller/SKU; the single product pickup pin is ignored and will be cleared on save.",
        });
      }
    }
    for (const item of readinessIssues) {
      issues.push({
        id: `fulfilment-${item.code}-${item.seller_id ?? ""}-${item.sku ?? ""}`,
        severity:
          parsedFulfilment.config.mode === "pickup_only" ? "blocker" : "warning",
        group: "fulfilment",
        message: item.message,
        view: "overview",
        field: "product-fulfilment-mode",
      });
    }
  }

  const blockerCount = issues.filter(
    (issue) => issue.severity === "blocker",
  ).length;
  const warningCount = issues.filter(
    (issue) => issue.severity === "warning",
  ).length;

  return {
    product: {
      id: product.id,
      title: product.title ?? "",
      subtitle: product.subtitle ?? "",
      description: product.description ?? "",
      status: product.status ?? "draft",
      metadata,
      fulfilment: fulfilmentView,
      pickup_context: pickupContext,
      sales_channels: (product.sales_channels ?? []).map(
        (channel: { id?: string; name?: string }) => ({
          id: channel.id ?? "",
          name: channel.name ?? "",
        }),
      ),
      available_channels: availableChannels,
      lifecycle_state:
        typeof metadata.lifecycle_state === "string"
          ? metadata.lifecycle_state
          : null,
      thumbnail: product.thumbnail ?? "",
      category_id: product.categories?.[0]?.id ?? "",
      category_name: product.categories?.[0]?.name ?? "",
      brand: metadata.brand ?? "",
      manufacturer: metadata.manufacturer ?? "",
      model_number: metadata.model_number ?? "",
      product_type: metadata.product_type ?? "",
      hsn_code: metadata.hsn_code ?? product.hs_code ?? "",
      unit_of_measure: metadata.unit_of_measure ?? "",
      tags: (product.tags ?? [])
        .map((tag: any) => tag?.value)
        .filter((value: unknown): value is string => Boolean(value)),
      specifications,
      options: optionRows.map(
        (option: { id: string; name: string; values: string[] }) => ({
          id: option.id,
          name: option.name,
          values: option.values,
        }),
      ),
      variants: loadedVariants,
      offers: loadedOffers,
      total_offer_count: totalOfferCount,
      review: studioReadiness({
        title: product.title,
        category_id: product.categories?.[0]?.id ?? null,
        variants: loadedVariants,
        offers: loadedOffers,
      }),
      readiness: {
        checked_at:
          visibility.b2c.checked_at ??
          visibility.b2b.checked_at ??
          new Date().toISOString(),
        rule: visibility.rule,
        blocker_count: blockerCount,
        warning_count: warningCount,
        issues,
        channels: { b2c: visibility.b2c, b2b: visibility.b2b },
      },
      activity: (activityRows ?? []).map((row: any) => ({
        id: row.id,
        action: row.action,
        details: row.details ?? {},
        note:
          row.internal_note ??
          row.product_change?.external_note ??
          row.product_change?.internal_note ??
          "",
        actor: row.product_change?.created_by ?? null,
        status: row.product_change?.status ?? null,
        applied: Boolean(row.applied),
        created_at: row.created_at ?? null,
      })),
      can_edit: canEdit,
      options_editable: studioManaged && canEdit,
      studio_managed: studioManaged,
      owned,
    },
  };
}

async function verifyVariantVideoUrls(
  scope: MedusaContainer,
  productId: string | null,
  variants: NormalizedVariant[],
): Promise<void> {
  const previous = new Map<string, { url: string | null; durationSeconds: number | null }>();
  if (productId) {
    const { data: rows } = await query(scope).graph({
      entity: "variant",
      fields: ["id", "metadata"],
      filters: { product_id: productId },
      pagination: { take: 500, skip: 0 },
    });
    for (const row of rows ?? []) {
      const id = String((row as { id?: unknown })?.id ?? "");
      if (!id) continue;
      previous.set(id, effectiveVariantVideo((row as { metadata?: Record<string, unknown> })?.metadata));
    }
  }
  for (const variant of variants) {
    if (!variant.videoUrl) {
      variant.videoDurationSeconds = null;
      continue;
    }
    const stored = variant.id ? previous.get(variant.id) : undefined;
    if (stored && stored.url === variant.videoUrl && stored.durationSeconds) {
      variant.videoDurationSeconds = stored.durationSeconds;
      continue;
    }
    try {
      const validated = await validateProductVideoUrl(variant.videoUrl);
      variant.videoDurationSeconds = validated.durationSeconds;
    } catch (error) {
      throw new StudioError(
        422,
        `Variant ${variant.title || "Default"}: ${(error as Error).message}`,
      );
    }
  }
}

/**
 * Adds one new variant (SKU) to an existing studio-managed product, including products that are
 * already published or have seller offers. Existing variant structure, SKUs and options stay
 * locked; the new variant gets its own seller offer, inventory item (zero stock — stock must be
 * provisioned explicitly) and an audited Activity entry.
 */
export async function addStudioVariant(
  scope: MedusaContainer,
  mode: StudioMode,
  actorId: string,
  sellerId: string | null,
  productId: string,
  input: StudioVariantInput,
): Promise<Awaited<ReturnType<typeof loadStudioProduct>>> {
  return withStudioProductLock(scope, productId, async () => {
  const current = await loadStudioProduct(scope, mode, sellerId, productId);
  if (!current.product.can_edit) {
    throw new StudioError(403, "You do not have permission to edit this product.");
  }
  if (!current.product.studio_managed) {
    throw new StudioError(
      409,
      "Imported catalogue variants are read-only; a new variant cannot be added here.",
    );
  }
  if ((current.product.options ?? []).length > 0) {
    throw new StudioError(
      409,
      "This product uses variant options; adding a single variant is not supported here. Create a new product with the option values instead.",
    );
  }

  let seller: string | null = null;
  if (mode === "vendor") {
    if (!sellerId) {
      throw new StudioError(401, "Seller authentication required.");
    }
    if (vendorSellerAssignmentConflict(input.seller_id, sellerId)) {
      throw new StudioError(
        403,
        "You can only manage offers for your own seller account.",
      );
    }
    seller = sellerId;
  } else {
    seller = clean(input.seller_id);
    if (!seller) {
      throw new StudioError(422, "Select a seller for the new variant.");
    }
  }

  const nameIssue = variantNameIssue(input.title);
  if (nameIssue) throw new StudioError(422, nameIssue);
  const sku = clean(input.sku);
  if (!sku) throw new StudioError(422, "SKU is required for a new variant.");
  const details = clean(input.details);
  if (!details) {
    throw new StudioError(422, "Variant details are required for a new variant.");
  }

  const existingSkus = new Set(
    (current.product.variants ?? [])
      .map((row: { sku?: string | null }) =>
        String(row.sku ?? "").trim().toLowerCase(),
      )
      .filter(Boolean),
  );
  if (existingSkus.has(sku.toLowerCase())) {
    throw new StudioError(422, `SKU "${sku}" is already used on this product.`);
  }

  const normalized = normalizeVariants([], [
    {
      ...input,
      id: null,
      title: clean(input.title),
      sku,
      details,
      seller_id: seller,
    },
  ])[0];
  await validateSkuUniqueness(scope, "", [normalized]);
  await verifyVariantVideoUrls(scope, productId, [normalized]);

  const previousVariantCount = (current.product.variants ?? []).length;
  const previousOfferCount = (current.product.offers ?? []).length;

  await createProductVariantsWorkflow(scope).run({
    input: {
      product_variants: [
        {
          product_id: productId,
          title: normalized.title,
          sku: normalized.sku ?? undefined,
          ean: normalized.ean ?? undefined,
          upc: normalized.upc ?? undefined,
          barcode: normalized.barcode ?? undefined,
          metadata: variantMetadataFrom(normalized),
          manage_inventory: false,
        },
      ],
    },
  });

  let createdVariantId: string | null = null;
  try {
    const { data: createdRows } = await query(scope).graph({
      entity: "variant",
      fields: ["id", "sku"],
      filters: { product_id: productId, sku: normalized.sku },
      pagination: { take: 10, skip: 0 },
    });
    createdVariantId =
      String(
        (createdRows ?? []).find(
          (row: { sku?: string | null }) =>
            String(row.sku ?? "").trim().toLowerCase() ===
            String(normalized.sku).toLowerCase(),
        )?.id ?? "",
      ) || null;
    if (!createdVariantId) {
      throw new StudioError(500, "New variant was created without an id.");
    }
    await ensureSellerOffers(scope, seller, productId, actorId, [
      normalized.sku as string,
    ]);
    // Deliberately no provisionOfferStock() here: a live addition starts at zero stock so the
    // operator explicitly provisions inventory through the normal stock authority before selling.
  } catch (error) {
    if (createdVariantId) {
      try {
        await deleteProductVariantsWorkflow(scope).run({
          input: { ids: [createdVariantId] },
        });
      } catch (cleanupError) {
        console.error(
          "[product-studio] variant add rollback failed",
          cleanupError,
        );
      }
    }
    throw error;
  }

  await recordProductAuditChangeWorkflow(scope).run({
    input: {
      actor_id: actorId,
      changes: [
        {
          product_id: productId,
          internal_note: `Added variant “${normalized.title}” (SKU ${normalized.sku}) to a live product`,
          actions: [
            {
              product_id: productId,
              action: ProductChangeActionType.UPDATE,
              details: {
                source: "product_studio",
                actor_role: mode,
                change: "variant_added",
                variant: {
                  id: createdVariantId,
                  title: normalized.title,
                  sku: normalized.sku,
                  seller_id: seller,
                },
                before: {
                  variant_count: previousVariantCount,
                  offer_count: previousOfferCount,
                },
                after: {
                  variant_count: previousVariantCount + 1,
                  offer_count: previousOfferCount + 1,
                },
              },
            },
          ],
        },
      ],
    },
  });

  return loadStudioProduct(scope, mode, sellerId, productId);
  });
}

const STUDIO_PRODUCT_LOCK_PREFIX = "product-studio:product:";

/**
 * Shared advisory lock for Product Studio writers on one product (save, add variant, remove
 * variant). Removal uses the same key through acquireLockStep, so structural edits, offer
 * provisioning and variant removal execute one at a time per product.
 */
export async function withStudioProductLock<T>(
  scope: MedusaContainer,
  productId: string,
  handler: () => Promise<T>,
): Promise<T> {
  const locking = scope.resolve(Modules.LOCKING) as unknown as {
    acquire: (
      key: string,
      options?: { expire?: number; ownerId?: string },
    ) => Promise<unknown>;
    release: (key: string, options?: { ownerId?: string }) => Promise<unknown>;
  };
  const key = `${STUDIO_PRODUCT_LOCK_PREFIX}${productId}`;
  const ownerId = randomUUID();
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await locking.acquire(key, { expire: 900, ownerId });
      break;
    } catch {
      if (Date.now() >= deadline) {
        throw new StudioError(
          409,
          "Another product update is in progress for this product. Retry in a moment.",
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  try {
    return await handler();
  } finally {
    try {
      await locking.release(key, { ownerId });
    } catch (error) {
      console.warn(
        "[product-studio] failed to release product lock:",
        (error as Error).message,
      );
    }
  }
}

type PgQueryConnection = {
  raw: (
    sql: string,
    bindings?: unknown[],
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
  transaction?: <T>(
    handler: (trx: PgQueryConnection) => Promise<T>,
  ) => Promise<T>;
};

async function pgSelect(
  pg: PgQueryConnection,
  sql: string,
  bindings: unknown[] = [],
): Promise<Array<Record<string, unknown>>> {
  const result = await pg.raw(sql, bindings);
  return Array.isArray(result?.rows) ? result.rows : [];
}

async function withReadCommittedTransaction<T>(
  pg: PgQueryConnection,
  handler: (trx: PgQueryConnection) => Promise<T>,
): Promise<T> {
  if (typeof pg.transaction !== "function") {
    throw new Error("Database transaction support is unavailable.");
  }
  return pg.transaction(async (trx) => {
    // Removal invariants rely on each statement seeing the latest committed references.
    await trx.raw("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    return handler(trx);
  });
}

function isRetryableDbConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const record = current as Record<string, unknown>;
    const code = String(record.code ?? record.errno ?? "");
    const message = String(record.message ?? "");
    if (
      code === "40P01" ||
      code === "40001" ||
      /deadlock detected|could not serialize/i.test(message)
    ) {
      return true;
    }
    for (const key of [
      "cause",
      "originalError",
      "error",
      "parent",
      "data",
      "errors",
      "details",
    ]) {
      const nested = record[key];
      if (Array.isArray(nested)) queue.push(...nested);
      else if (nested && typeof nested === "object") queue.push(nested);
    }
  }
  return false;
}

type RemoveVariantPlan = {
  productId: string;
  variantId: string;
  variantTitle: string;
  variantSku: string;
  mode: StudioMode;
  actorId: string;
  sellerId: string | null;
  lockOwnerId: string;
  offerIds: string[];
  offerSellerIds: string[];
  removedOffers: Array<{ id: string; seller_id: string | null; sku: string }>;
  totalProductOfferCount: number;
  previousVariantCount: number;
  inventoryAllIds: string[];
  inventoryDeleteIds: string[];
  priceIdsByOffer: Record<string, string[]>;
};

type RemoveVariantWorkflowInput = {
  productId: string;
  variantId: string;
  mode: StudioMode;
  actorId: string;
  sellerId: string | null;
  lockOwnerId: string;
};

async function graphAllRows(
  q: ReturnType<typeof query>,
  entity: string,
  fields: string[],
  filters: Record<string, unknown>,
  pageSize = 200,
): Promise<any[]> {
  const rows: any[] = [];
  for (let page = 0; page < 1000; page += 1) {
    const { data } = await q.graph({
      entity,
      fields,
      filters,
      pagination: { take: pageSize, skip: page * pageSize, order: { id: "ASC" } },
    });
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  throw new StudioError(
    500,
    `Remove variant could not load all ${entity} rows; retry after reducing the related records.`,
  );
}

const prepareRemoveVariantStep = createStep(
  "prepare-remove-variant",
  async (input: RemoveVariantWorkflowInput, { container }) => {
    const current = await loadStudioProduct(
      container,
      input.mode,
      input.sellerId,
      input.productId,
    );
    if (!current.product.can_edit) {
      throw new StudioError(403, "You do not have permission to edit this product.");
    }
    const q = query(container);
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    const variants = (current.product.variants ?? []) as Array<{
      id?: string;
      title?: string;
      sku?: string;
    }>;
    const variant = variants.find((row) => row.id === input.variantId) ?? null;
    const offerRows = await graphAllRows(
      q,
      "offer",
      [
        "id",
        "seller_id",
        "sku",
        "variant_id",
        "product_id",
        "metadata",
        "prices.id",
        "inventory_items.id",
      ],
      { variant_id: input.variantId },
    );
    const offers = offerRows as Array<{
      id: string;
      seller_id?: string | null;
      sku?: string | null;
      variant_id?: string | null;
      prices?: Array<{ id?: string }>;
      inventory_items?: Array<{ id?: string }>;
    }>;
    const offerIds = offers.map((offer) => offer.id).filter(Boolean);

    // Order history: every order line tied to this variant or to any of its offers blocks removal.
    let orderReferenceCount = 0;
    const variantOrders = await pgSelect(pg,
      `SELECT 1 FROM order_line_item
        WHERE variant_id = ? AND deleted_at IS NULL LIMIT 1`,
      [input.variantId],
    );
    if (variantOrders.length > 0) orderReferenceCount += 1;
    const historicalOfferRows = await pgSelect(
      pg,
      `SELECT id FROM offer WHERE variant_id = ?`,
      [input.variantId],
    );
    const orderOfferIds = [
      ...new Set([
        ...offerIds,
        ...historicalOfferRows
          .map((row) => String(row.id ?? ""))
          .filter(Boolean),
      ]),
    ];
    if (orderOfferIds.length > 0) {
      const offerOrders = await pgSelect(pg,
        `SELECT 1 FROM order_order_line_item_offer_offer
          WHERE offer_id = ANY(?::text[]) AND deleted_at IS NULL LIMIT 1`,
        [orderOfferIds],
      );
      if (offerOrders.length > 0) orderReferenceCount += 1;
    }

    const guard = variantRemovalError({
      studioManaged: Boolean(current.product.studio_managed),
      optionsCount: (current.product.options ?? []).length,
      variantExists: Boolean(variant),
      variantCount: variants.length,
      orderReferenceCount,
      mode: input.mode,
      actorSellerId: input.sellerId,
      offerSellerIds: offers.map((offer) => String(offer.seller_id ?? "")),
    });
    if (guard) throw new StudioError(guard.statusCode, guard.message);
    const target = variant as { id?: string; title?: string; sku?: string };

    // Inventory candidates include inventory linked through offers and through the variant.
    const variantInventory = await pgSelect(pg,
      `SELECT inventory_item_id FROM product_variant_inventory_item
        WHERE variant_id = ? AND deleted_at IS NULL`,
      [input.variantId],
    );
    const inventoryAllIds = [
      ...new Set([
        ...offers
          .flatMap((offer) => offer.inventory_items ?? [])
          .map((item) => String(item?.id ?? ""))
          .filter(Boolean),
        ...variantInventory
          .map((row) => String(row.inventory_item_id ?? ""))
          .filter(Boolean),
      ]),
    ];

    // Shared inventory is resolved by inventory-item id, never by SKU string.
    const sharedInventory = new Set<string>();
    let inventoryDeleteIds = inventoryAllIds;
    if (inventoryAllIds.length > 0) {
      const parentOfferIds = new Set(offerIds);
      const offerLinks = await pgSelect(pg,
        `SELECT inventory_item_id, offer_id FROM offer_inventory_item
          WHERE inventory_item_id = ANY(?::text[]) AND deleted_at IS NULL`,
        [inventoryAllIds],
      );
      for (const row of offerLinks) {
        if (!parentOfferIds.has(String(row.offer_id ?? ""))) {
          sharedInventory.add(String(row.inventory_item_id ?? ""));
        }
      }
      const variantLinks = await pgSelect(pg,
        `SELECT inventory_item_id, variant_id FROM product_variant_inventory_item
          WHERE inventory_item_id = ANY(?::text[]) AND deleted_at IS NULL`,
        [inventoryAllIds],
      );
      for (const row of variantLinks) {
        if (String(row.variant_id ?? "") !== input.variantId) {
          sharedInventory.add(String(row.inventory_item_id ?? ""));
        }
      }
      inventoryDeleteIds = inventoryAllIds.filter((id) => !sharedInventory.has(id));
    }

    // Open carts and completed carts block removal deterministically; customer carts are never
    // mutated. The same checks are repeated under the variant row lock in the record step.
    const cartRows = await pgSelect(
      pg,
      `SELECT cli.id, cli.cart_id, c.completed_at
         FROM cart_line_item cli
         JOIN cart c ON c.id = cli.cart_id
        WHERE cli.variant_id = ?
          AND cli.deleted_at IS NULL
          AND c.deleted_at IS NULL`,
      [input.variantId],
    );
    const cartError = cartLineRemovalError(cartRows);
    if (cartError) throw new StudioError(cartError.statusCode, cartError.message);

    // Any reserved stock (including cart/order reservations) blocks removal before any mutation.
    if (inventoryAllIds.length > 0) {
      const reservations = await pgSelect(
        pg,
        `SELECT id, inventory_item_id, line_item_id
           FROM reservation_item
          WHERE inventory_item_id = ANY(?::text[])
            AND deleted_at IS NULL`,
        [inventoryAllIds],
      );
      if (reservations.length > 0) {
        const reservationError = reservationRemovalError(target.sku);
        throw new StudioError(
          reservationError.statusCode,
          reservationError.message,
        );
      }
    }

    const totalOfferRows = await pgSelect(pg,
      `SELECT count(*)::int AS count FROM offer
        WHERE product_id = ? AND deleted_at IS NULL`,
      [input.productId],
    );
    const priceIdsByOffer: Record<string, string[]> = {};
    for (const offer of offers) {
      priceIdsByOffer[offer.id] = [
        ...new Set(
          (offer.prices ?? [])
            .map((price) => String(price?.id ?? ""))
            .filter(Boolean),
        ),
      ];
    }

    const plan: RemoveVariantPlan = {
      productId: input.productId,
      variantId: input.variantId,
      variantTitle: target.title ?? "",
      variantSku: target.sku ?? "",
      mode: input.mode,
      actorId: input.actorId,
      sellerId: input.sellerId,
      lockOwnerId: input.lockOwnerId,
      offerIds,
      offerSellerIds: offers.map((offer) => String(offer.seller_id ?? "")),
      removedOffers: offers.map((offer) => ({
        id: offer.id,
        seller_id: offer.seller_id ?? null,
        sku: offer.sku ?? "",
      })),
      totalProductOfferCount: Number(totalOfferRows[0]?.count ?? 0),
      previousVariantCount: variants.length,
      inventoryAllIds,
      inventoryDeleteIds,
      priceIdsByOffer,
    };
    return new StepResponse(plan);
  },
);

const removeVariantInventoryStep = createStep(
  "remove-variant-inventory",
  async (plan: RemoveVariantPlan, { container }) => {
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    const candidateIds = [...plan.inventoryDeleteIds].sort();
    let deletedItemIds: string[] = [];
    let deletedLevelIds: string[] = [];
    let deletedItemAt: string | null = null;
    let deletedLevelAt: string | null = null;
    // One transaction locks the candidate inventory items FOR UPDATE, re-checks reservations and
    // sharing, and soft-deletes only item/level rows still owned solely by this removal. The
    // reservation_item trigger takes FOR SHARE on the inventory item row, so concurrent
    // reservations either commit first (and are caught by the check below) or wait and fail once
    // the item is deleted. Raw updates avoid ORM cascade deletion of reservation rows.
    await withReadCommittedTransaction(pg, async (trx) => {
      // Consistent lock order across removal and triggers: variant -> offer -> inventory item.
      const lockedVariants = await pgSelect(
        trx,
        `SELECT id, product_id, deleted_at FROM product_variant WHERE id = ? FOR UPDATE`,
        [plan.variantId],
      );
      const lockedVariant = lockedVariants[0];
      if (
        !lockedVariant ||
        lockedVariant.deleted_at != null ||
        String(lockedVariant.product_id ?? "") !== plan.productId
      ) {
        throw new StudioError(
          409,
          "The variant changed while it was being removed. Retry in a moment.",
        );
      }
      const activePlannedOffers = plan.offerIds.length
        ? await pgSelect(
            trx,
            `SELECT id, variant_id, product_id FROM offer
              WHERE id = ANY(?::text[]) AND deleted_at IS NULL
              ORDER BY id
              FOR UPDATE`,
            [plan.offerIds],
          )
        : [];
      const activeVariantOffers = await pgSelect(
        trx,
        `SELECT id FROM offer WHERE variant_id = ? AND deleted_at IS NULL`,
        [plan.variantId],
      );
      if (
        activePlannedOffers.length !== plan.offerIds.length ||
        activeVariantOffers.length !== plan.offerIds.length ||
        activePlannedOffers.some(
          (row) =>
            String(row.variant_id ?? "") !== plan.variantId ||
            String(row.product_id ?? "") !== plan.productId,
        )
      ) {
        throw new StudioError(
          409,
          "This variant's seller offers changed while it was being removed. Retry the removal.",
        );
      }
      if (candidateIds.length > 0) {
        await pgSelect(
          trx,
          `SELECT id FROM inventory_item
            WHERE id = ANY(?::text[])
            ORDER BY id
            FOR UPDATE`,
          [candidateIds],
        );
      }
      const offerLinkRows =
        plan.offerIds.length > 0 || plan.inventoryAllIds.length > 0
          ? await pgSelect(
              trx,
              `SELECT offer_id, inventory_item_id FROM offer_inventory_item
                WHERE deleted_at IS NULL
                  AND (offer_id = ANY(?::text[]) OR inventory_item_id = ANY(?::text[]))`,
              [plan.offerIds, plan.inventoryAllIds],
            )
          : [];
      const variantLinkRows = await pgSelect(
        trx,
        `SELECT variant_id, inventory_item_id FROM product_variant_inventory_item
          WHERE deleted_at IS NULL
            AND (variant_id = ? OR inventory_item_id = ANY(?::text[]))`,
        [plan.variantId, plan.inventoryAllIds],
      );
      const plannedOfferSet = new Set(plan.offerIds);
      const ownSet = new Set<string>();
      const foreignSet = new Set<string>();
      for (const row of offerLinkRows) {
        const itemId = String(row.inventory_item_id ?? "");
        if (!itemId) continue;
        if (plannedOfferSet.has(String(row.offer_id ?? ""))) ownSet.add(itemId);
        else foreignSet.add(itemId);
      }
      for (const row of variantLinkRows) {
        const itemId = String(row.inventory_item_id ?? "");
        if (!itemId) continue;
        if (String(row.variant_id ?? "") === plan.variantId) ownSet.add(itemId);
        else foreignSet.add(itemId);
      }
      const expectedInventoryIds = [...plan.inventoryAllIds].sort();
      const actualOwnIds = [...ownSet].sort();
      if (JSON.stringify(actualOwnIds) !== JSON.stringify(expectedInventoryIds)) {
        throw new StudioError(
          409,
          "This variant's inventory links changed while it was being removed. Retry the removal.",
        );
      }
      const deleteIdsNow = actualOwnIds.filter((id) => !foreignSet.has(id));
      const expectedDeleteIds = [...plan.inventoryDeleteIds].sort();
      if (JSON.stringify(deleteIdsNow) !== JSON.stringify(expectedDeleteIds)) {
        throw new StudioError(
          409,
          "This variant's inventory sharing changed while it was being removed. Retry the removal.",
        );
      }
      const reservations = expectedInventoryIds.length
        ? await pgSelect(
            trx,
            `SELECT id FROM reservation_item
              WHERE inventory_item_id = ANY(?::text[])
                AND deleted_at IS NULL
              LIMIT 1`,
            [expectedInventoryIds],
          )
        : [];
      if (reservations.length > 0) {
        const reservationError = reservationRemovalError(plan.variantSku);
        throw new StudioError(
          reservationError.statusCode,
          reservationError.message,
        );
      }
      const deleteIds = expectedDeleteIds;
      if (deleteIds.length > 0) {
        const levelRows = await pgSelect(
          trx,
          `UPDATE inventory_level
              SET deleted_at = now(),
                  updated_at = now()
            WHERE inventory_item_id = ANY(?::text[])
              AND deleted_at IS NULL
            RETURNING id, deleted_at::text AS deleted_at_text`,
          [deleteIds],
        );
        const itemRows = await pgSelect(
          trx,
          `UPDATE inventory_item
              SET deleted_at = now(),
                  updated_at = now()
            WHERE id = ANY(?::text[])
              AND deleted_at IS NULL
            RETURNING id, deleted_at::text AS deleted_at_text`,
          [deleteIds],
        );
        deletedLevelIds = levelRows.map((row) => String(row.id));
        deletedItemIds = itemRows.map((row) => String(row.id));
        deletedLevelAt = levelRows[0]?.deleted_at_text != null
          ? String(levelRows[0].deleted_at_text)
          : null;
        deletedItemAt = itemRows[0]?.deleted_at_text != null
          ? String(itemRows[0].deleted_at_text)
          : null;
      }
    });
    return new StepResponse(
      {
        removed: deletedItemIds.length,
        itemIds: deletedItemIds,
        levelIds: deletedLevelIds,
      },
      {
        itemIds: deletedItemIds,
        levelIds: deletedLevelIds,
        itemDeletedAt: deletedItemAt,
        levelDeletedAt: deletedLevelAt,
      },
    );
  },
  async (compensation, { container }) => {
    if (!compensation?.itemIds?.length && !compensation?.levelIds?.length) {
      return;
    }
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    // Targeted restore only reverses rows this step soft-deleted, atomically. Unlike
    // restoreInventoryItems, it never cascades to reservation_item, so historically deleted
    // reservations stay deleted.
    await withReadCommittedTransaction(pg, async (trx) => {
      if (compensation.levelIds?.length) {
        if (!compensation.levelDeletedAt) {
          throw new Error(
            "Missing inventory level deletion timestamp for compensation.",
          );
        }
        const restoredLevels = await pgSelect(
          trx,
          `UPDATE inventory_level
              SET deleted_at = NULL,
                  updated_at = now()
            WHERE id = ANY(?::text[])
              AND deleted_at = ?::timestamptz
              AND deleted_at IS NOT NULL
            RETURNING id`,
          [compensation.levelIds, compensation.levelDeletedAt],
        );
        if (restoredLevels.length !== compensation.levelIds.length) {
          const stuckLevels = await pgSelect(
            trx,
            `SELECT id FROM inventory_level
              WHERE id = ANY(?::text[])
                AND deleted_at = ?::timestamptz
                AND deleted_at IS NOT NULL`,
            [compensation.levelIds, compensation.levelDeletedAt],
          );
          if (stuckLevels.length > 0) {
            throw new Error(
              "Failed to restore inventory levels during variant removal compensation.",
            );
          }
        }
      }
      if (compensation.itemIds?.length) {
        if (!compensation.itemDeletedAt) {
          throw new Error(
            "Missing inventory item deletion timestamp for compensation.",
          );
        }
        const restoredItems = await pgSelect(
          trx,
          `UPDATE inventory_item
              SET deleted_at = NULL,
                  updated_at = now()
            WHERE id = ANY(?::text[])
              AND deleted_at = ?::timestamptz
              AND deleted_at IS NOT NULL
            RETURNING id`,
          [compensation.itemIds, compensation.itemDeletedAt],
        );
        if (restoredItems.length !== compensation.itemIds.length) {
          const stuckItems = await pgSelect(
            trx,
            `SELECT id FROM inventory_item
              WHERE id = ANY(?::text[])
                AND deleted_at = ?::timestamptz
                AND deleted_at IS NOT NULL`,
            [compensation.itemIds, compensation.itemDeletedAt],
          );
          if (stuckItems.length > 0) {
            throw new Error(
              "Failed to restore inventory items during variant removal compensation.",
            );
          }
        }
      }
    });
  },
);

const removeVariantOffersStep = createStep(
  "remove-variant-offers",
  async (plan: RemoveVariantPlan, { container }) => {
    if (plan.offerIds.length === 0) {
      return new StepResponse(
        { removed: 0, offerIds: [] as string[], removedOffers: [] as Array<{ id: string; seller_id: string | null; sku: string }> },
        { ids: [] as string[], variantId: plan.variantId, productId: plan.productId, deletedAt: null as string | null },
      );
    }
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    let deletedOffers: Array<{ id: string; seller_id: string | null; sku: string }> = [];
    let deletedAt: string | null = null;
    await withReadCommittedTransaction(pg, async (trx) => {
      // Lock order: variant -> offers. Revalidate offer-to-variant/product ownership while
      // holding the variant row so a concurrent reassignment either committed before this lock
      // (and is rejected here) or waits and sees the offer soft-deleted.
      const lockedVariants = await pgSelect(
        trx,
        `SELECT id, product_id, deleted_at FROM product_variant WHERE id = ? FOR UPDATE`,
        [plan.variantId],
      );
      const lockedVariant = lockedVariants[0];
      if (
        !lockedVariant ||
        lockedVariant.deleted_at != null ||
        String(lockedVariant.product_id ?? "") !== plan.productId
      ) {
        throw new StudioError(
          409,
          "The variant changed while it was being removed. Retry in a moment.",
        );
      }
      const plannedOffers = await pgSelect(
        trx,
        `SELECT id, variant_id, product_id, deleted_at FROM offer
          WHERE id = ANY(?::text[])
          ORDER BY id
          FOR UPDATE`,
        [plan.offerIds],
      );
      if (
        plannedOffers.length !== plan.offerIds.length ||
        plannedOffers.some(
          (row) =>
            String(row.variant_id ?? "") !== plan.variantId ||
            String(row.product_id ?? "") !== plan.productId ||
            row.deleted_at != null,
        )
      ) {
        throw new StudioError(
          409,
          "This variant's seller offers changed while it was being removed. Retry the removal.",
        );
      }
      const rows = await pgSelect(
        trx,
        `UPDATE offer
            SET deleted_at = now(),
                updated_at = now()
          WHERE id = ANY(?::text[])
            AND variant_id = ?
            AND product_id = ?
            AND deleted_at IS NULL
          RETURNING id, seller_id, sku, deleted_at::text AS deleted_at_text`,
        [plan.offerIds, plan.variantId, plan.productId],
      );
      deletedOffers = rows
        .map((row) => ({
          id: String(row.id),
          seller_id: row.seller_id == null ? null : String(row.seller_id),
          sku: String(row.sku ?? ""),
        }))
        .sort((left, right) => left.id.localeCompare(right.id));
      if (deletedOffers.length !== plan.offerIds.length) {
        throw new StudioError(
          409,
          "This variant's seller offers changed while it was being removed. Retry the removal.",
        );
      }
      const rawDeletedAt = rows[0]?.deleted_at_text;
      deletedAt = rawDeletedAt != null ? String(rawDeletedAt) : null;
    });
    const deletedOfferIds = deletedOffers.map((offer) => offer.id);
    return new StepResponse(
      { removed: deletedOffers.length, offerIds: deletedOfferIds, removedOffers: deletedOffers },
      {
        ids: deletedOfferIds,
        variantId: plan.variantId,
        productId: plan.productId,
        deletedAt,
      },
    );
  },
  async (compensation, { container }) => {
    if (!compensation?.ids?.length || !compensation.deletedAt) return;
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    // Restore only offers still owned by the original variant/product and still carrying the
    // exact PostgreSQL deletion timestamp written by this workflow. A concurrently reassigned
    // offer is never activated on its new variant by compensation.
    const restored = await pgSelect(
      pg,
      `UPDATE offer
          SET deleted_at = NULL,
              updated_at = now()
        WHERE id = ANY(?::text[])
          AND variant_id = ?
          AND product_id = ?
          AND deleted_at = ?::timestamptz
          AND deleted_at IS NOT NULL
        RETURNING id`,
      [
        compensation.ids,
        compensation.variantId,
        compensation.productId,
        compensation.deletedAt,
      ],
    );
    if (restored.length !== compensation.ids.length) {
      const remaining = await pgSelect(
        pg,
        `SELECT id, variant_id, product_id, deleted_at::text AS deleted_at_text
           FROM offer
          WHERE id = ANY(?::text[])`,
        [compensation.ids],
      );
      const stuck = remaining.some(
        (row) =>
          String(row.variant_id ?? "") === compensation.variantId &&
          String(row.product_id ?? "") === compensation.productId &&
          String(row.deleted_at_text ?? "") === compensation.deletedAt,
      );
      if (stuck) {
        throw new Error(
          "Failed to restore deleted offers during variant removal compensation.",
        );
      }
    }
  },
);

const removeVariantRecordStep = createStep(
  "remove-variant-record",
  async (
    input: { plan: RemoveVariantPlan; removedInventoryIds: string[] },
    { container },
  ) => {
    const plan = input.plan;
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    let variantDeletedAt: string | null = null;
    // Critical section: one transaction holds FOR UPDATE on the variant row while it runs the
    // final offer/ownership, cart/order/reservation and shared-inventory checks and soft-deletes
    // the variant. Cart-line, reservation and offer triggers take FOR SHARE on their parent row,
    // so concurrent writers either commit before this lock (and are caught by the checks below) or
    // wait and then fail once the parent is unavailable. Nothing can reference the removed variant
    // after this commit.
    await withReadCommittedTransaction(pg, async (trx) => {
      const lockedRows = await pgSelect(
        trx,
        `SELECT id, product_id, deleted_at FROM product_variant WHERE id = ? FOR UPDATE`,
        [plan.variantId],
      );
      const lockedVariant = lockedRows[0];
      if (
        lockedVariant &&
        String(lockedVariant.product_id ?? "") !== plan.productId
      ) {
        throw new StudioError(
          409,
          "The variant changed while it was being removed. Retry in a moment.",
        );
      }
      // Lock the union of planned offers and every existing offer row for this variant,
      // including previously soft-deleted rows, in one id-ordered query. Reassignment or
      // restoration after the offers step aborts the removal.
      const planOfferSet = new Set(plan.offerIds);
      const variantOfferRows = await pgSelect(
        trx,
        `SELECT id, variant_id, product_id, deleted_at, seller_id FROM offer
          WHERE variant_id = ? OR id = ANY(?::text[])
          ORDER BY id
          FOR UPDATE`,
        [plan.variantId, plan.offerIds],
      );
      const plannedOfferRows = variantOfferRows.filter((row) =>
        planOfferSet.has(String(row.id)),
      );
      if (
        plannedOfferRows.length !== plan.offerIds.length ||
        plannedOfferRows.some(
          (row) =>
            String(row.variant_id ?? "") !== plan.variantId ||
            String(row.product_id ?? "") !== plan.productId ||
            row.deleted_at == null,
        )
      ) {
        throw new StudioError(
          409,
          "This variant's seller offers changed while it was being removed. Retry the removal.",
        );
      }
      const allVariantOffers = variantOfferRows.filter(
        (row) => String(row.variant_id ?? "") === plan.variantId,
      );
      const allVariantOfferIds = allVariantOffers.map((row) => String(row.id));
      const remainingOffers = allVariantOffers.filter(
        (row) => row.deleted_at == null,
      );
      if (remainingOffers.length > 0) {
        throw new StudioError(
          409,
          "This variant's seller offers changed while it was being removed. Retry the removal.",
        );
      }
      // Touch every soft-deleted offer row so a REPEATABLE READ restoration holding an older
      // snapshot conflicts with this transaction instead of reviving an offer after the variant
      // deletion commits.
      if (allVariantOffers.length > 0) {
        await pgSelect(
          trx,
          `UPDATE offer
              SET updated_at = now()
            WHERE id = ANY(?::text[])
              AND deleted_at IS NOT NULL
            RETURNING id`,
          [allVariantOffers.map((row) => String(row.id))],
        );
      }
      if (plan.mode === "vendor") {
        const actorSellerId = String(plan.sellerId ?? "").trim();
        if (
          !actorSellerId ||
          plannedOfferRows.some(
            (row) => String(row.seller_id ?? "").trim() !== actorSellerId,
          )
        ) {
          throw new StudioError(
            403,
            "You can only remove variants offered by your own seller account.",
          );
        }
      }
      const activeVariantRows = await pgSelect(
        trx,
        `SELECT count(*)::int AS count FROM product_variant
          WHERE product_id = ? AND deleted_at IS NULL`,
        [plan.productId],
      );
      if (Number(activeVariantRows[0]?.count ?? 0) <= 1) {
        throw new StudioError(
          409,
          "At least one variant must remain on the product. Delete the whole product instead.",
        );
      }
      const associatedInventoryIds = [...plan.inventoryAllIds].sort();
      if (associatedInventoryIds.length > 0) {
        await pgSelect(
          trx,
          `SELECT id FROM inventory_item
            WHERE id = ANY(?::text[])
            ORDER BY id
            FOR UPDATE`,
          [associatedInventoryIds],
        );
      }
      const offerLinkRows =
        plan.offerIds.length > 0 || plan.inventoryAllIds.length > 0
          ? await pgSelect(
              trx,
              `SELECT offer_id, inventory_item_id FROM offer_inventory_item
                WHERE deleted_at IS NULL
                  AND (offer_id = ANY(?::text[]) OR inventory_item_id = ANY(?::text[]))`,
              [plan.offerIds, plan.inventoryAllIds],
            )
          : [];
      const variantLinkRows = await pgSelect(
        trx,
        `SELECT variant_id, inventory_item_id FROM product_variant_inventory_item
          WHERE deleted_at IS NULL
            AND (variant_id = ? OR inventory_item_id = ANY(?::text[]))`,
        [plan.variantId, plan.inventoryAllIds],
      );
      const plannedOfferSet = new Set(plan.offerIds);
      const ownSet = new Set<string>();
      const foreignSet = new Set<string>();
      for (const row of offerLinkRows) {
        const itemId = String(row.inventory_item_id ?? "");
        if (!itemId) continue;
        if (plannedOfferSet.has(String(row.offer_id ?? ""))) ownSet.add(itemId);
        else foreignSet.add(itemId);
      }
      for (const row of variantLinkRows) {
        const itemId = String(row.inventory_item_id ?? "");
        if (!itemId) continue;
        if (String(row.variant_id ?? "") === plan.variantId) ownSet.add(itemId);
        else foreignSet.add(itemId);
      }
      const expectedInventoryIds = [...plan.inventoryAllIds].sort();
      if (JSON.stringify([...ownSet].sort()) !== JSON.stringify(expectedInventoryIds)) {
        throw new StudioError(
          409,
          "This variant's inventory links changed while it was being removed. Retry the removal.",
        );
      }
      const removedSet = new Set(input.removedInventoryIds);
      if ([...foreignSet].some((id) => removedSet.has(id))) {
        throw new StudioError(
          409,
          "This variant's inventory is now shared with another offer or variant. Retry the removal.",
        );
      }
      const cartRows = await pgSelect(
        trx,
        `SELECT cli.id, cli.cart_id, c.completed_at
           FROM cart_line_item cli
           JOIN cart c ON c.id = cli.cart_id
          WHERE cli.variant_id = ?
            AND cli.deleted_at IS NULL
            AND c.deleted_at IS NULL`,
        [plan.variantId],
      );
      const variantOrders = await pgSelect(
        trx,
        `SELECT 1 FROM order_line_item
          WHERE variant_id = ? AND deleted_at IS NULL LIMIT 1`,
        [plan.variantId],
      );
      const offerOrders = allVariantOfferIds.length
        ? await pgSelect(
            trx,
            `SELECT 1 FROM order_order_line_item_offer_offer
              WHERE offer_id = ANY(?::text[]) AND deleted_at IS NULL LIMIT 1`,
            [allVariantOfferIds],
          )
        : [];
      const reservations = plan.inventoryAllIds.length
        ? await pgSelect(
            trx,
            `SELECT id FROM reservation_item
              WHERE inventory_item_id = ANY(?::text[])
                AND deleted_at IS NULL
              LIMIT 1`,
            [plan.inventoryAllIds],
          )
        : [];
      const guard = variantCommitGuardError({
        variantAvailable:
          Boolean(lockedVariant) && lockedVariant?.deleted_at == null,
        cartRows,
        orderReferenceCount:
          (variantOrders.length > 0 ? 1 : 0) +
          (offerOrders.length > 0 ? 1 : 0),
        reservationCount: reservations.length,
        sku: plan.variantSku,
      });
      if (guard) throw new StudioError(guard.statusCode, guard.message);
      const updated = await pgSelect(
        trx,
        `UPDATE product_variant
            SET deleted_at = now(),
                updated_at = now()
          WHERE id = ?
            AND product_id = ?
            AND deleted_at IS NULL
          RETURNING id, deleted_at::text AS deleted_at_text`,
        [plan.variantId, plan.productId],
      );
      if (updated.length === 0) {
        throw new StudioError(
          409,
          "The variant changed while it was being removed. Retry in a moment.",
        );
      }
      const rawDeletedAt = updated[0]?.deleted_at_text;
      if (rawDeletedAt == null) {
        throw new StudioError(
          500,
          "The variant deletion timestamp was not returned.",
        );
      }
      variantDeletedAt = String(rawDeletedAt);
    });
    return new StepResponse(
      { removed: plan.variantId },
      {
        id: plan.variantId,
        productId: plan.productId,
        deletedAt: variantDeletedAt,
      },
    );
  },
  async (compensation, { container }) => {
    if (!compensation?.id || !compensation.deletedAt) return;
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    const restored = await pgSelect(
      pg,
      `UPDATE product_variant
          SET deleted_at = NULL,
              updated_at = now()
        WHERE id = ?
          AND product_id = ?
          AND deleted_at = ?::timestamptz
          AND deleted_at IS NOT NULL
        RETURNING id`,
      [compensation.id, compensation.productId, compensation.deletedAt],
    );
    if (restored.length !== 1) {
      const stuck = await pgSelect(
        pg,
        `SELECT id FROM product_variant
          WHERE id = ?
            AND product_id = ?
            AND deleted_at = ?::timestamptz
            AND deleted_at IS NOT NULL`,
        [compensation.id, compensation.productId, compensation.deletedAt],
      );
      if (stuck.length > 0) {
        throw new Error(
          "Failed to restore the variant during removal compensation.",
        );
      }
    }
  },
);

const updateRemoveVariantMetadataStep = createStep(
  "update-remove-variant-metadata",
  async (
    input: { plan: RemoveVariantPlan; removedOfferIds: string[] },
    { container },
  ) => {
    const plan = input.plan;
    const removedOfferIds = input.removedOfferIds ?? [];
    if (removedOfferIds.length === 0) {
      return new StepResponse(
        { changed: false },
        { productId: "", removedB2b: {} as Record<string, unknown> },
      );
    }
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    let removedB2b: Record<string, unknown> = {};
    // Targeted metadata update: lock the current product row, read the latest metadata and remove
    // only buildkart_b2b_pricing entries for the offers actually deleted by this workflow. Other
    // metadata keys and concurrent updates for surviving offers are preserved.
    await withReadCommittedTransaction(pg, async (trx) => {
      const rows = await pgSelect(
        trx,
        `SELECT metadata FROM product WHERE id = ? FOR UPDATE`,
        [plan.productId],
      );
      if (rows.length === 0) return;
      const currentMetadata = (rows[0]?.metadata ?? {}) as Record<string, unknown>;
      const currentB2b = (
        currentMetadata && typeof currentMetadata === "object"
          ? currentMetadata.buildkart_b2b_pricing ?? {}
          : {}
      ) as Record<string, unknown>;
      const offerSet = new Set(removedOfferIds);
      for (const [offerId, value] of Object.entries(currentB2b)) {
        if (offerSet.has(offerId)) removedB2b[offerId] = value;
      }
      if (Object.keys(removedB2b).length === 0) return;
      const remainingB2b = Object.fromEntries(
        Object.entries(currentB2b).filter(([offerId]) => !offerSet.has(offerId)),
      );
      await pgSelect(
        trx,
        `UPDATE product
            SET metadata = ?::jsonb,
                updated_at = now()
          WHERE id = ?
          RETURNING id`,
        [
          JSON.stringify({
            ...currentMetadata,
            buildkart_b2b_pricing: remainingB2b,
          }),
          plan.productId,
        ],
      );
    });
    return new StepResponse(
      { changed: Object.keys(removedB2b).length > 0 },
      { productId: plan.productId, removedB2b },
    );
  },
  async (compensation, { container }) => {
    if (
      !compensation?.productId ||
      Object.keys(compensation.removedB2b ?? {}).length === 0
    ) {
      return;
    }
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    await withReadCommittedTransaction(pg, async (trx) => {
      const rows = await pgSelect(
        trx,
        `SELECT metadata FROM product WHERE id = ? FOR UPDATE`,
        [compensation.productId],
      );
      if (rows.length === 0) return;
      const currentMetadata = (rows[0]?.metadata ?? {}) as Record<string, unknown>;
      const currentB2b = (
        currentMetadata && typeof currentMetadata === "object"
          ? currentMetadata.buildkart_b2b_pricing ?? {}
          : {}
      ) as Record<string, unknown>;
      // Restore only the exact offer keys this workflow removed; any key re-added by another
      // writer in the meantime wins.
      const restoredB2b = { ...compensation.removedB2b, ...currentB2b };
      await pgSelect(
        trx,
        `UPDATE product
            SET metadata = ?::jsonb,
                updated_at = now()
          WHERE id = ?
          RETURNING id`,
        [
          JSON.stringify({
            ...currentMetadata,
            buildkart_b2b_pricing: restoredB2b,
          }),
          compensation.productId,
        ],
      );
    });
  },
);

const reloadRemoveVariantStep = createStep(
  "reload-remove-variant-product",
  async (plan: RemoveVariantPlan, { container }) =>
    new StepResponse(
      await loadStudioProduct(container, plan.mode, plan.sellerId, plan.productId),
    ),
);

const reloadRemoveVariantAfterAuditStep = createStep(
  "reload-remove-variant-product-after-audit",
  async (
    input: {
      plan: RemoveVariantPlan;
      fallback: Awaited<ReturnType<typeof loadStudioProduct>>;
    },
    { container },
  ) => {
    try {
      const loaded = await loadStudioProduct(
        container,
        input.plan.mode,
        input.plan.sellerId,
        input.plan.productId,
      );
      return new StepResponse({ loaded, warning: null as string | null });
    } catch (error) {
      return new StepResponse({
        loaded: input.fallback,
        warning: `Post-removal activity refresh failed: ${(error as Error).message}`,
      });
    }
  },
);

const recordRemoveVariantAuditStep = createStep(
  "record-remove-variant-audit",
  async (
    input: {
      plan: RemoveVariantPlan;
      removedInventoryIds: string[];
      removedOffers: Array<{ id: string; seller_id: string | null; sku: string }>;
    },
    { container },
  ) => {
    const plan = input.plan;
    const actuallyRemovedOffers = [...(input.removedOffers ?? [])].sort(
      (left, right) => left.id.localeCompare(right.id),
    );
    const actualSellerId = actuallyRemovedOffers[0]?.seller_id ?? null;
    const pg = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION,
    ) as PgQueryConnection;
    const activeOfferRows = await pgSelect(
      pg,
      `SELECT count(*)::int AS count FROM offer
        WHERE product_id = ? AND deleted_at IS NULL`,
      [plan.productId],
    );
    const activeVariantRows = await pgSelect(
      pg,
      `SELECT count(*)::int AS count FROM product_variant
        WHERE product_id = ? AND deleted_at IS NULL`,
      [plan.productId],
    );
    const afterOfferCount = Number(
      activeOfferRows[0]?.count ??
        Math.max(0, plan.totalProductOfferCount - actuallyRemovedOffers.length),
    );
    const afterVariantCount = Number(
      activeVariantRows[0]?.count ??
        Math.max(0, plan.previousVariantCount - 1),
    );
    await recordProductAuditChangeWorkflow(container).run({
      input: {
        actor_id: plan.actorId,
        changes: [
          {
            product_id: plan.productId,
            internal_note: `Removed variant "${plan.variantTitle || "Unnamed variant"}" (SKU ${plan.variantSku || "none"}) from the product`,
            actions: [
              {
                product_id: plan.productId,
                action: ProductChangeActionType.UPDATE,
                details: {
                  source: "product_studio",
                  actor_role: plan.mode,
                  change: "variant_removed",
                  variant: {
                    id: plan.variantId,
                    title: plan.variantTitle,
                    sku: plan.variantSku,
                    seller_id: actualSellerId,
                  },
                  removed_offers: actuallyRemovedOffers,
                  removed_inventory_items: input.removedInventoryIds,
                  cart_lines_removed: 0,
                  before: {
                    variant_count: plan.previousVariantCount,
                    offer_count: plan.totalProductOfferCount,
                  },
                  after: {
                    variant_count: afterVariantCount,
                    offer_count: afterOfferCount,
                  },
                },
              },
            ],
          },
        ],
      },
    } as never);
    return new StepResponse({ audited: true });
  },
);

const releaseRemoveVariantLockStep = createStep(
  "release-remove-variant-lock",
  async (input: { key: string; ownerId: string }, { container }) => {
    try {
      const locking = container.resolve(Modules.LOCKING) as unknown as {
        release: (keys: string[], options?: Record<string, unknown>) => Promise<unknown>;
      };
      await locking.release([input.key], { ownerId: input.ownerId });
    } catch (error) {
      console.warn(
        "[product-studio] failed to release remove-variant lock:",
        (error as Error).message,
      );
    }
    return new StepResponse({ released: true });
  },
);

const summarizeRemoveVariantStep = createStep(
  "summarize-remove-variant",
  async (
    input: {
      plan: RemoveVariantPlan;
      loaded: {
        loaded: Awaited<ReturnType<typeof loadStudioProduct>>;
        warning: string | null;
      };
      inventory: { removed: number; itemIds: string[]; levelIds: string[] };
      offers: {
        removed: number;
        offerIds: string[];
        removedOffers: Array<{ id: string; seller_id: string | null; sku: string }>;
      };
    },
  ) => {
    const actualOfferIds = input.offers?.offerIds ?? [];
    const actualRemovedOffers = [...(input.offers?.removedOffers ?? [])].sort(
      (left, right) => left.id.localeCompare(right.id),
    );
    const priceIds = [
      ...new Set(
        actualOfferIds.flatMap(
          (offerId) => input.plan.priceIdsByOffer?.[offerId] ?? [],
        ),
      ),
    ];
    return new StepResponse({
      loaded: input.loaded.loaded,
      refreshWarning: input.loaded.warning ?? null,
      removedOffers: actualRemovedOffers,
      productId: input.plan.productId,
      variantId: input.plan.variantId,
      variantTitle: input.plan.variantTitle,
      variantSku: input.plan.variantSku,
      sellerId: actualRemovedOffers[0]?.seller_id ?? null,
      offerIds: actualOfferIds,
      priceIds,
      inventoryDeleteIds: input.inventory?.itemIds ?? [],
      offersRemoved: input.offers?.removed ?? actualOfferIds.length,
      inventoryItemsRemoved:
        input.inventory?.removed ?? input.inventory?.itemIds?.length ?? 0,
      cartLinesRemoved: 0,
    });
  },
);

const removeStudioVariantWorkflow = createWorkflow(
  "remove-studio-variant",
  (input: RemoveVariantWorkflowInput) => {
    const lockKey = transform({ input }, ({ input }) => ({
      key: `product-studio:product:${input.productId}`,
      timeout: 10,
      ttl: 900,
      ownerId: input.lockOwnerId,
    }));
    acquireLockStep(lockKey as never);
    const plan = prepareRemoveVariantStep(input);
    const inventory = removeVariantInventoryStep(plan);
    const offers = removeVariantOffersStep(plan);
    const recordInput = transform(
      { plan, inventory },
      ({ plan, inventory }) => ({
        plan,
        removedInventoryIds: inventory?.itemIds ?? [],
      }),
    );
    removeVariantRecordStep(recordInput as never);
    const metadataInput = transform(
      { plan, offers },
      ({ plan, offers }) => ({
        plan,
        removedOfferIds: offers?.offerIds ?? [],
      }),
    );
    updateRemoveVariantMetadataStep(metadataInput as never);
    const preAuditLoaded = reloadRemoveVariantStep(plan);
    const auditInput = transform(
      { plan, inventory, offers },
      ({ plan, inventory, offers }) => ({
        plan,
        removedInventoryIds: inventory?.itemIds ?? [],
        removedOffers: offers?.removedOffers ?? [],
      }),
    );
    recordRemoveVariantAuditStep(auditInput as never);
    const postAuditInput = transform(
      { plan, fallback: preAuditLoaded },
      ({ plan, fallback }) => ({ plan, fallback }),
    );
    const loaded = reloadRemoveVariantAfterAuditStep(postAuditInput as never);
    releaseRemoveVariantLockStep(
      transform({ input }, ({ input }) => ({
        key: `product-studio:product:${input.productId}`,
        ownerId: input.lockOwnerId,
      })) as never,
    );
    const summaryInput = transform(
      { plan, loaded, inventory, offers },
      ({ plan, loaded, inventory, offers }) => ({
        plan,
        loaded,
        inventory,
        offers,
      }),
    );
    const summary = summarizeRemoveVariantStep(summaryInput as never);
    return new WorkflowResponse(summary);
  },
);

/**
 * Removes one variant from a studio-managed product (including published/offered products).
 *
 * The removal runs inside one compensating workflow under the shared Product Studio product lock
 * (`product-studio:product:<id>`, also acquired by Studio save and add-variant writers):
 * - Prepare performs every refusal check before any mutation (permissions, order links — including
 *   Mercur order-line↔offer links — any open or completed cart line, any active reservation, shared
 *   inventory by link id, vendor ownership, variant count/options/imported product).
 * - Inventory/offers/variant/metadata each have module-level compensation. Inventory deletion and
 *   its compensation touch only the exact inventory_item/inventory_level rows changed by this
 *   workflow (raw SQL, never the ORM cascade), so reservations are never cascade-deleted or
 *   historically resurrected.
 * - Inventory deletion locks inventory items, re-checks reservations and recomputes sharing.
 *   Database triggers make new cart lines, reservations and offers take FOR SHARE on their parent
 *   row. The record step holds FOR UPDATE on the variant row while re-validating offers, vendor
 *   ownership, shared inventory, cart/order/reservation state, variant count and soft-deleting the
 *   variant in one transaction, serializing every concurrent writer against the removal.
 * - The product is reloaded inside the workflow before the audit entry; a reload or audit failure
 *   rolls the removal back. Audit and response report the actual inventory rows deleted. Storefront
 *   events and price/link cleanup run only after commit and their failures are returned as warnings
 *   (shown in the Product Studio notice).
 */
export async function removeStudioVariant(
  scope: MedusaContainer,
  mode: StudioMode,
  actorId: string,
  sellerId: string | null,
  productId: string,
  variantId: string,
): Promise<
  Awaited<ReturnType<typeof loadStudioProduct>> & {
    removed_variant: {
      id: string;
      title: string;
      sku: string;
      seller_id: string | null;
      offers_removed: number;
      inventory_items_removed: number;
      cart_lines_removed: number;
    };
    warnings: string[];
  }
> {
  const lockOwnerId = randomUUID();
  let runResult: Awaited<ReturnType<typeof removeStudioVariantWorkflow.run>>["result"];
  try {
    const run = await removeStudioVariantWorkflow(scope).run({
      input: { productId, variantId, mode, actorId, sellerId, lockOwnerId },
    });
    runResult = run.result;
  } catch (error) {
    if (error instanceof StudioError) throw error;
    const statusCode = Number((error as { statusCode?: number }).statusCode);
    const message = (error as Error)?.message || "The variant could not be removed.";
    if (statusCode >= 400 && statusCode < 500) {
      throw new StudioError(statusCode, message);
    }
    if (isVariantAvailabilityTriggerError(error)) {
      throw new StudioError(
        409,
        "This variant is no longer available. Refresh the page and choose another product.",
      );
    }
    if (isRetryableDbConflict(error)) {
      throw new StudioError(
        409,
        "The product changed concurrently while removing the variant. Retry in a moment.",
      );
    }
    if (/locked|could not acquire.*lock|acquire.*lock/i.test(message)) {
      throw new StudioError(
        409,
        "Another variant update is in progress for this product. Retry in a moment.",
      );
    }
    throw error;
  }
  const summary = runResult as unknown as {
    loaded: Awaited<ReturnType<typeof loadStudioProduct>>;
    refreshWarning?: string | null;
    removedOffers: Array<{ id: string; seller_id: string | null; sku: string }>;
    productId: string;
    variantId: string;
    variantTitle: string;
    variantSku: string;
    sellerId: string | null;
    offerIds: string[];
    priceIds: string[];
    inventoryDeleteIds: string[];
    offersRemoved: number;
    inventoryItemsRemoved: number;
    cartLinesRemoved: number;
  };
  const warnings: string[] = [];
  if (summary.refreshWarning) warnings.push(summary.refreshWarning);

  // Storefront events only after the workflow (and audit) committed.
  try {
    const eventBus = scope.resolve(Modules.EVENT_BUS) as unknown as {
      emit: (input: { name: string; data: unknown }) => Promise<void>;
    };
    if (summary.offerIds.length > 0) {
      await eventBus.emit({
        name: OfferWorkflowEvents.DELETED,
        data: summary.offerIds.map((id) => ({ id, product_id: summary.productId })),
      });
    }
    await eventBus.emit({
      name: "product.updated",
      data: { id: summary.productId },
    });
  } catch (error) {
    warnings.push(`Storefront revalidation failed: ${(error as Error).message}`);
  }

  // Best-effort post-commit cleanup. Failures are surfaced as warnings.
  if (summary.priceIds.length > 0) {
    try {
      const pricing = scope.resolve(Modules.PRICING) as unknown as {
        removePrices: (ids: string[]) => Promise<void>;
      };
      await pricing.removePrices(summary.priceIds);
    } catch (error) {
      warnings.push(`Offer prices cleanup failed: ${(error as Error).message}`);
    }
  }
  const pg = scope.resolve(
    ContainerRegistrationKeys.PG_CONNECTION,
  ) as unknown as PgQueryConnection;
  const cleanupQueries: Array<[string, unknown[]]> = [];
  if (summary.offerIds.length > 0) {
    cleanupQueries.push([
      `UPDATE offer_offer_pricing_price SET deleted_at = now()
        WHERE offer_id = ANY(?::text[]) AND deleted_at IS NULL`,
      [summary.offerIds],
    ]);
    cleanupQueries.push([
      `UPDATE offer_inventory_item SET deleted_at = now()
        WHERE offer_id = ANY(?::text[]) AND deleted_at IS NULL`,
      [summary.offerIds],
    ]);
  }
  cleanupQueries.push([
    `UPDATE product_variant_inventory_item SET deleted_at = now()
      WHERE variant_id = ? AND deleted_at IS NULL`,
    [summary.variantId],
  ]);
  for (const [sql, values] of cleanupQueries) {
    try {
      await pgSelect(pg, sql, values);
    } catch (error) {
      warnings.push(`Link cleanup failed: ${(error as Error).message}`);
    }
  }

  return {
    ...summary.loaded,
    removed_variant: {
      id: summary.variantId,
      title: summary.variantTitle,
      sku: summary.variantSku,
      seller_id: summary.sellerId,
      offers_removed: summary.offersRemoved,
      inventory_items_removed: summary.inventoryItemsRemoved,
      cart_lines_removed: summary.cartLinesRemoved,
    },
    warnings,
  };
}

function toStudioError(error: unknown): StudioError {
  if (error instanceof StudioError) return error;
  const statusCode = Number((error as { statusCode?: number }).statusCode);
  const message = (error as Error)?.message || "Pickup register request failed.";
  if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
    return new StudioError(statusCode, message);
  }
  return new StudioError(502, message);
}

type ValidatedPickupAddress = NonNullable<
  ReturnType<typeof validatePickupAddress>["value"]
>;

type PreparedStudioFulfilment = {
  config: ProductFulfilmentConfig;
  pending: { sellerId: string; address: ValidatedPickupAddress } | null;
  warnings: FulfilmentReadinessIssue[];
};

function pickupAddressIdempotencyKey(
  sellerId: string,
  address: ValidatedPickupAddress,
): string {
  // Location identity only (name/phone/hours are not part of identity), and not
  // scoped by product, so concurrent imports of the same seller location converge
  // on one pickup point instead of creating duplicates.
  const normalize = (value: string | null | undefined) =>
    String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const canonical = JSON.stringify([
    normalize(address.address_1),
    normalize(address.address_2),
    normalize(address.city),
    normalize(address.state),
    normalize(address.pincode),
  ]);
  const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 24);
  return `studio:${sellerId}:${digest}`;
}

function sellerSkusForPayloadOrExisting(
  variants: NormalizedVariant[],
  existingOffers: Array<{ seller_id?: string | null; sku?: string | null }>,
  fallbackSellerId: string | null,
): Array<{ seller_id: string; skus: string[] }> {
  const map = new Map<string, Set<string>>();
  const add = (sellerId: string | null | undefined, sku: string | null | undefined) => {
    const cleanSeller = clean(sellerId);
    if (!cleanSeller) return;
    const set = map.get(cleanSeller) ?? new Set<string>();
    const cleanSku = clean(sku);
    if (cleanSku) set.add(cleanSku);
    map.set(cleanSeller, set);
  };
  const payloadHasSellers = variants.some((variant) =>
    Boolean(clean(variant.sellerId) || fallbackSellerId),
  );
  if (payloadHasSellers) {
    for (const variant of variants) {
      add(clean(variant.sellerId) ?? fallbackSellerId, variant.sku);
    }
  } else {
    for (const offer of existingOffers) add(offer.seller_id, offer.sku);
    for (const variant of variants) add(fallbackSellerId, variant.sku);
  }
  return [...map.entries()].map(([sellerId, skus]) => ({
    seller_id: sellerId,
    skus: [...skus],
  }));
}

/**
 * Resolve and validate the Product Studio fulfilment input against the pickup register.
 *
 * - Existing point links are validated (seller ownership + active) unless unchanged.
 * - A replacement address becomes a pending seller-scoped point created on save.
 * - pickup_only is gated on the server-side readiness check before anything is written.
 * - `both` gaps are warnings only; delivery remains available.
 */
async function prepareStudioFulfilment(input: {
  mode: StudioMode;
  actorId: string;
  viewerSellerId: string | null;
  currentMetadata: Record<string, unknown> | null | undefined;
  fulfilment: StudioFulfilmentInput | null | undefined;
  allowedSellerIds: string[];
  sellers: Array<{ seller_id: string; skus: string[] }>;
}): Promise<PreparedStudioFulfilment | null> {
  if (input.fulfilment === undefined || input.fulfilment === null) return null;
  const fulfilment = input.fulfilment;
  if (
    fulfilment.mode !== undefined &&
    fulfilment.mode !== null &&
    fulfilment.mode !== "both" &&
    fulfilment.mode !== "delivery_only" &&
    fulfilment.mode !== "pickup_only"
  ) {
    throw new StudioError(422, "Fulfilment mode must be both, delivery_only or pickup_only.");
  }
  const parsedCurrent = parseProductFulfilmentMetadata(input.currentMetadata);
  const currentConfig: ProductFulfilmentConfig = parsedCurrent.ok
    ? parsedCurrent.config
    : { version: 1, mode: "both", pickup_point_by_seller: {} };
  const nextMode: ProductFulfilmentMode = fulfilment.mode ?? currentConfig.mode;
  const pins: Record<string, string> = { ...currentConfig.pickup_point_by_seller };
  const allowed = input.mode === "vendor" && input.viewerSellerId
    ? [input.viewerSellerId]
    : input.allowedSellerIds.filter(Boolean);
  const allowedSet = new Set(allowed);

  // Sellers whose SKUs are governed by pickup pincode routing (or a seller-level
  // coverage default): their single product pin must not be kept.
  const requesterSellerId =
    input.mode === "vendor" ? input.viewerSellerId : null;
  const routingActiveSellers = new Set<string>();
  await Promise.all(
    input.sellers.map(async (seller) => {
      if (!seller?.seller_id) return;
      try {
        const coverage = await fetchPickupCoverage(
          { sellerId: seller.seller_id },
          input.actorId,
          requesterSellerId,
        );
        if (sellerHasPickupRouting(coverage.rows, seller.skus)) {
          routingActiveSellers.add(seller.seller_id);
        }
      } catch {
        // Register lookup is best-effort; legacy pin behaviour stays if unavailable.
      }
    }),
  );
  const warnings: FulfilmentReadinessIssue[] = [];
  const routingClearWarnings = new Set<string>();

  let pending: { sellerId: string; address: ValidatedPickupAddress } | null = null;
  const pendingRaw = fulfilment.pickup_address ?? null;
  const pinInput = fulfilment.pickup_point_by_seller ?? {};
  if (pendingRaw) {
    const pendingSellerId = clean(pendingRaw.seller_id);
    if (!pendingSellerId) {
      throw new StudioError(422, "Pickup address requires a seller.");
    }
    if (routingActiveSellers.has(pendingSellerId)) {
      throw new StudioError(
        422,
        "Pickup pincode routing is configured for this seller. Update pickup routing through the bulk import Pickup pincode routing CSV instead of a single pickup address.",
      );
    }
    if (input.mode === "vendor" && pendingSellerId !== input.viewerSellerId) {
      throw new StudioError(403, "You can only manage pickup points for your own seller account.");
    }
    if (!allowedSet.has(pendingSellerId)) {
      throw new StudioError(422, "Pickup address seller is not part of this product.");
    }
    if (clean(pinInput[pendingSellerId])) {
      throw new StudioError(
        422,
        "Choose either an existing pickup point or a new pickup address for this seller, not both.",
      );
    }
    const validated = validatePickupAddress({
      point_name: pendingRaw.point_name,
      address_1: pendingRaw.address_1,
      address_2: pendingRaw.address_2,
      city: pendingRaw.city,
      state: pendingRaw.state,
      pincode: pendingRaw.pincode,
      phone: pendingRaw.phone,
      hours: pendingRaw.hours,
    });
    if (!validated.value) {
      throw new StudioError(422, validated.errors.join(" "));
    }
    pending = { sellerId: pendingSellerId, address: validated.value };
    // Reuse an existing active seller point with the same location instead of
    // creating duplicate pickup points for the same address.
    try {
      const register = await fetchPickupPointsForSeller(
        pendingSellerId,
        input.actorId,
        requesterSellerId,
      );
      const match = register.points.find(
        (point) => point.active === true && pickupPointMatchesAddress(point, validated.value!),
      );
      if (match) {
        pins[pendingSellerId] = match.id;
        pending = null;
      }
    } catch {
      // Register lookup is best-effort here; creation below remains idempotent.
    }
  }

  for (const [sellerIdRaw, pointIdRaw] of Object.entries(pinInput)) {
    const sellerKey = sellerIdRaw.trim();
    if (!sellerKey) continue;
    if (input.mode === "vendor" && sellerKey !== input.viewerSellerId) {
      throw new StudioError(403, "You can only manage pickup points for your own seller account.");
    }
    const pointId = clean(pointIdRaw);
    if (!pointId) {
      // Clearing an assignment is allowed for admin even when the historical pin
      // belongs to a seller no longer associated with the product.
      delete pins[sellerKey];
      continue;
    }
    if (routingActiveSellers.has(sellerKey)) {
      const previousPin = currentConfig.pickup_point_by_seller[sellerKey];
      if (pointId !== previousPin) {
        throw new StudioError(
          422,
          "Pickup pincode routing is configured for this seller. Update pickup routing through the bulk import Pickup pincode routing CSV instead of assigning a single pickup point.",
        );
      }
      delete pins[sellerKey];
      continue;
    }
    if (!allowedSet.has(sellerKey)) {
      throw new StudioError(422, "Pickup point seller is not part of this product.");
    }
    if (pending?.sellerId === sellerKey) continue;
    // Unchanged existing assignment is kept without an extra register lookup; the
    // readiness check still verifies active status when a check runs.
    if (currentConfig.pickup_point_by_seller[sellerKey] === pointId) {
      pins[sellerKey] = pointId;
      continue;
    }
    let register;
    try {
      register = await fetchPickupPointsForSeller(
        sellerKey,
        input.actorId,
        requesterSellerId,
      );
    } catch (error) {
      throw toStudioError(error);
    }
    const point = register.points.find((entry) => entry.id === pointId);
    if (!point) {
      throw new StudioError(422, `Pickup point "${pointId}" was not found for this seller.`);
    }
    if (!point.active) {
      throw new StudioError(422, `Pickup point "${point.name || point.code}" is inactive.`);
    }
    pins[sellerKey] = point.id;
  }

  for (const sellerId of routingActiveSellers) {
    if (pins[sellerId]) {
      delete pins[sellerId];
      routingClearWarnings.add(sellerId);
    }
  }
  for (const sellerId of routingClearWarnings) {
    warnings.push({
      code: "pickup_routing_controls_pickup",
      seller_id: sellerId,
      message:
        "Pickup pincode routing is configured for this seller/SKU; the single pickup point pin was removed. Buyer pincodes resolve through the routing table (unmapped pincodes fall back to the SKU default, then seller default).",
    });
  }

  const nextConfig: ProductFulfilmentConfig = serializeProductFulfilmentConfig({
    version: 1,
    mode: nextMode,
    pickup_point_by_seller: pins,
  });
  const hasPending = Boolean(pending);
  const hasPins = Object.keys(pins).length > 0;
  if (nextMode === "pickup_only") {
    let readiness;
    try {
      readiness = await evaluateStudioFulfilmentReadiness({
        config: nextConfig,
        sellers: input.sellers,
        pendingSellerIds: pending ? [pending.sellerId] : [],
        actorId: input.actorId,
      });
    } catch (error) {
      throw toStudioError(error);
    }
    if (!readiness.available || !readiness.ok) {
      const messages = readiness.blockers.map((blocker) => blocker.message);
      throw new StudioError(
        422,
        `Pickup-only product cannot be published: ${
          messages.length > 0
            ? messages.join(" ")
            : "pickup coverage could not be verified."
        }`,
      );
    }
  } else if (
    nextMode === "both" &&
    (hasPins || hasPending || routingActiveSellers.size > 0)
  ) {
    try {
      const readiness = await evaluateStudioFulfilmentReadiness({
        config: nextConfig,
        sellers: input.sellers,
        pendingSellerIds: pending ? [pending.sellerId] : [],
        actorId: input.actorId,
      });
      warnings.push(...readiness.warnings);
    } catch {
      // Keep the routing-clear warnings even if readiness could not be verified.
    }
  }

  return { config: nextConfig, pending, warnings };
}

async function createPendingPickupPoint(input: {
  pending: { sellerId: string; address: ValidatedPickupAddress };
  actorId: string;
}): Promise<PickupPointRecord> {
  const { sellerId, address } = input.pending;
  try {
    // Same seller + same location reuses one point across products.
    const register = await fetchPickupPointsForSeller(sellerId, input.actorId);
    const match = register.points.find(
      (point) => point.active === true && pickupPointMatchesAddress(point, address),
    );
    if (match) return match;
    const result = await createStudioPickupPoint(
      {
        seller_id: sellerId,
        idempotency_key: pickupAddressIdempotencyKey(sellerId, address),
        point_name: address.point_name,
        address_1: address.address_1,
        address_2: address.address_2,
        city: address.city,
        state: address.state,
        pincode: address.pincode,
        phone: address.phone,
        hours: address.hours,
      },
      input.actorId,
    );
    return result.point;
  } catch (error) {
    throw toStudioError(error);
  }
}

export async function saveStudioProduct(
  scope: MedusaContainer,
  mode: StudioMode,
  actorId: string,
  sellerId: string | null,
  productId: string | null,
  input: StudioSaveInput,
) {
  const title = clean(input.title);
  if (!title) {
    throw new StudioError(422, "Product title is required.");
  }

  const tagIds = await resolveTags(scope, input.tags);
  const attributes = studioAttributes(input.specifications);
  const options = normalizeOptions(input.options);
  const variants = normalizeVariants(options, input.variants);
  if (!productId && options.length === 0) {
    variants.forEach((variant, index) => {
      const issue = variantNameIssue(variant.title);
      if (issue) {
        throw new StudioError(422, `Variant ${index + 1}: ${issue}`);
      }
    });
  }
  await validateSkuUniqueness(scope, productId ?? "", variants);
  if (mode === "vendor") {
    if (!sellerId) {
      throw new StudioError(401, "Seller authentication required.");
    }
    if (variants.some((variant) => vendorSellerAssignmentConflict(variant.sellerId, sellerId))) {
      throw new StudioError(403, "You can only manage offers for your own seller account.");
    }
    for (const variant of variants) {
      variant.sellerId = sellerId;
    }
  }
  const requestedSellerId =
    mode === "admin" ? clean(input.seller_id) ?? null : sellerId;
  if (
    sellerProvisionReasonRequired(mode, requestedSellerId) &&
    !clean(input.seller_provision_reason)
  ) {
    throw new StudioError(
      422,
      "A reason is required before provisioning seller offers.",
    );
  }
  if (mode === "admin" && !productId && variants.some((variant) => !variant.sellerId)) {
    throw new StudioError(422, "Select a seller for every variant.");
  }

  // URL videos get the same MP4/track/duration/size validation as uploaded files; the
  // server-verified duration replaces any client-supplied value.
  await verifyVariantVideoUrls(scope, productId, variants);

  // The product cover is always the first image of the first variant that has one.
  const coverImage = firstVariantImage(variants) ?? clean(input.thumbnail) ?? null;

  if (!productId) {
    const payloadSellerIds = Array.from(
      new Set(
        [
          ...variants.map((variant) => clean(variant.sellerId)),
          requestedSellerId,
          mode === "vendor" ? sellerId : null,
        ].filter((value): value is string => Boolean(value)),
      ),
    );
    const preparedFulfilment = await prepareStudioFulfilment({
      mode,
      actorId,
      viewerSellerId: sellerId,
      currentMetadata: null,
      fulfilment: input.fulfilment,
      allowedSellerIds: payloadSellerIds,
      sellers: sellerSkusForPayloadOrExisting(
        variants,
        [],
        mode === "vendor" ? sellerId : requestedSellerId,
      ),
    });
    const createMetadata: Record<string, unknown> = {
      buildkart_product_studio: true,
      // Provenance is audit context only. Customer visibility is computed from commercial
      // readiness and must never depend on this value.
      catalogue_source: "product_studio",
      brand: clean(input.brand),
      manufacturer: clean(input.manufacturer),
      model_number: clean(input.model_number),
      product_type: clean(input.product_type),
      hsn_code: clean(input.hsn_code),
      unit_of_measure: clean(input.unit_of_measure),
      ...(clean(input.delivery_note)
        ? { delivery_note: clean(input.delivery_note) }
        : {}),
      ...(preparedFulfilment
        ? {
            [PRODUCT_FULFILMENT_METADATA_KEY]: serializeProductFulfilmentConfig(
              preparedFulfilment.config,
            ),
          }
        : {}),
    };
    const requestedChannels = Array.from(
      new Set(
        (input.sales_channel_ids ?? [])
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    const storefrontChannelId = await defaultStorefrontChannelId(scope);
    // An explicit list from the operator wins, including an empty one. Only an omitted list falls
    // back to the deployment default, so unticking every channel means "published nowhere yet".
    const createChannelIds = Array.isArray(input.sales_channel_ids)
      ? requestedChannels
      : storefrontChannelId
        ? [storefrontChannelId]
        : [];
    const { result: createdResult } = await createProductsWorkflow(scope).run({
      input: {
        products: [
          {
            title,
            subtitle: clean(input.subtitle) ?? undefined,
            description: clean(input.description) ?? undefined,
            // Preserve the current auto-publish lifecycle. Commercial readiness keeps an unpriced
            // or out-of-stock record out of customer catalogue responses until its offer is ready.
            status: "published",
            thumbnail: coverImage ?? undefined,
            hs_code: clean(input.hsn_code) ?? undefined,
            category_ids: input.category_id ? [input.category_id] : undefined,
            tags: tagIds.map((id) => ({ id })),
            attributes,
            sales_channels: createChannelIds.length
              ? createChannelIds.map((id) => ({ id }))
              : undefined,
            metadata: createMetadata,
            seller_ids: requestedSellerId ? [requestedSellerId] : undefined,
          } as any,
        ],
        created_by: actorId,
      },
    });

    const created = createdResult?.[0];
    if (!created?.id) {
      throw new StudioError(500, "Product draft was created without an id.");
    }
    try {
      if (preparedFulfilment?.pending) {
        const point = await createPendingPickupPoint({
          pending: preparedFulfilment.pending,
          actorId,
        });
        const savedFulfilment = serializeProductFulfilmentConfig({
          ...preparedFulfilment.config,
          pickup_point_by_seller: {
            ...preparedFulfilment.config.pickup_point_by_seller,
            [preparedFulfilment.pending.sellerId]: point.id,
          },
        });
        await updateProductsWorkflow(scope).run({
          input: {
            selector: { id: created.id },
            update: {
              metadata: {
                ...createMetadata,
                [PRODUCT_FULFILMENT_METADATA_KEY]: savedFulfilment,
              },
            },
          } as any,
        });
      }
      if (options.length === 0) {
        await syncVariants(scope, created.id, variants);
      } else {
        await replaceOptionsAndVariants(scope, created.id, options, variants);
      }
      const sellerGroups = groupVariantsBySeller(variants, requestedSellerId);
      for (const [seller, skus] of sellerGroups) {
        await ensureSellerOffers(scope, seller, created.id, actorId, skus);
        await provisionOfferStock(scope, seller, skus);
      }
      const saved = await loadStudioProduct(scope, mode, sellerId, created.id);
      if (requestedSellerId) {
        const offer = saved.product.offers?.find(
          (row: { seller_id?: string }) => row.seller_id === requestedSellerId,
        );
        if (offer?.id) {
          await recordSellerProductActivity({
            sellerId: requestedSellerId,
            offerId: offer.id,
            productId: created.id,
            actorUserId: actorId,
            actorRole: mode === "admin" ? "admin" : "seller",
            source: mode === "admin" ? "admin_console" : "seller_portal",
            before: null,
            after: {
              title: saved.product.title,
              status: saved.product.status,
              thumbnail: saved.product.thumbnail,
              metadata: saved.product.metadata,
              variant_count: saved.product.variants?.length ?? 0,
              offer_count: saved.product.offers?.length ?? 0,
              seller_provision_reason: clean(input.seller_provision_reason),
            },
          });
        }
      }
      return saved;
    } catch (error) {
      // A failed post-create step must not leave a published half-built product behind.
      try {
        await deleteProductsWorkflow(scope).run({
          input: { ids: [created.id] },
        } as never);
      } catch {
        // Rollback is best-effort; still surface the original failure.
      }
      throw error;
    }
  }

  return withStudioProductLock(scope, productId, async () => {
  const q = query(scope);
  const { data: products } = await q.graph({
    entity: "product",
    fields: ["id", "title", "status", "thumbnail", "metadata"],
    filters: { id: productId },
  });
  const current = products?.[0];
  if (!current) {
    throw new StudioError(404, "Product not found.");
  }

  if (mode === "vendor") {
    if (!sellerId) {
      throw new StudioError(401, "Seller authentication required.");
    }
    const owned = (await sellerOwnedProductIds(scope, sellerId)).includes(productId);
    if (!owned) {
      throw new StudioError(404, "Product not found.");
    }
  }

  const studioManaged = current.metadata?.buildkart_product_studio === true;
  const currentOptions = await loadCurrentOptions(scope, productId);
  const currentEditorOptions = currentOptions
    .filter((option) => option.name !== "__default__")
    .map((option) => ({
      name: option.name,
      values: option.values,
    }));
  const optionsChanged = !optionsEqual(currentEditorOptions, options);
  if (studioManaged && optionsChanged && options.length === 0) {
    throw new StudioError(
      409,
      "Removing all options from an existing draft is not supported in this slice. Create a new default-only draft instead.",
    );
  }

  // Published or offered products may change presentation fields, but structural
  // variant changes must be deliberate. The UI mirrors this guard; the server
  // remains authoritative for direct API calls.
  if (studioManaged) {
    const loadedCurrent = await loadStudioProduct(
      scope,
      mode === "vendor" ? "admin" : mode,
      mode === "vendor" ? null : sellerId,
      productId,
    );
    const structuralLocked =
      current.status === "published" ||
      (loadedCurrent.product.offers?.length ?? 0) > 0;
    if (structuralLocked) {
      const currentById = new Map<string, { id: string; sku?: string | null }>(
        (loadedCurrent.product.variants ?? []).map((variant: any) => [
          variant.id,
          variant,
        ]),
      );
      const desiredById = new Map(
        variants
          .filter((variant) => Boolean(variant.id))
          .map((variant) => [variant.id as string, variant]),
      );
      if (
        currentById.size !== variants.length ||
        currentById.size !== desiredById.size ||
        [...currentById.keys()].some((id) => !desiredById.has(id))
      ) {
        throw new StudioError(
          409,
          "Adding or removing variants is locked because this product is published or has offers.",
        );
      }
      for (const [id, variant] of desiredById) {
        const previous = currentById.get(id);
        const previousSku = (previous?.sku ?? "").trim();
        const nextSku = (variant.sku ?? "").trim();
        if (previousSku && previousSku !== nextSku) {
          throw new StudioError(
            409,
            "SKU changes are locked because this product is published or has offers.",
          );
        }
        if (!variantOptionsEqual((previous as any)?.options, variant.options)) {
          throw new StudioError(
            409,
            "Variant option assignments are locked because this product is published or has offers.",
          );
        }
        const previousVariant = (loadedCurrent.product.variants ?? []).find(
          (row: any) => row.id === id,
        ) as { seller_id?: string | null } | undefined;
        const previousSeller = clean(previousVariant?.seller_id ?? null);
        const nextSeller = clean(variant.sellerId);
        if (previousSeller && (nextSeller ?? "") !== previousSeller) {
          throw new StudioError(
            409,
            "Seller changes are locked because this product is published or has offers.",
          );
        }
      }
      if (optionsChanged) {
        throw new StudioError(
          409,
          "Option axes are locked because this product is published or has offers.",
        );
      }
    }
  }

  if (!studioManaged) {
    if (optionsChanged) {
      throw new StudioError(
        409,
        "Option axes for imported catalogue products are read-only in this slice.",
      );
    }
    const { data: currentVariants } = await q.graph({
      entity: "variant",
      fields: ["id", "sku", "options.value", "options.option.title"],
      filters: { product_id: productId },
      pagination: { take: 500, skip: 0 },
    });
    const currentIds = (currentVariants ?? [])
      .map((variant: any) => String(variant?.id ?? ""))
      .filter(Boolean);
    if (importedVariantStructureMismatch(currentIds, variants)) {
      throw new StudioError(
        409,
        "Adding or removing variants for imported catalogue products is read-only in this slice.",
      );
    }
    const importedCurrent = await loadStudioProduct(scope, "admin", null, productId);
    const importedLocked =
      current.status === "published" ||
      (importedCurrent.product.offers?.length ?? 0) > 0;
    if (importedLocked) {
      const currentById = new Map<string, { id: string; sku?: string | null }>(
        (currentVariants ?? []).map((variant: any) => [variant.id, variant]),
      );
      const optionMapOf = (variant: any): Record<string, string> => {
        const mapping: Record<string, string> = {};
        for (const entry of variant?.options ?? []) {
          const name = entry?.option?.title;
          const value = entry?.value;
          if (!name || !value || name === "__default__" || value === "__default__") continue;
          mapping[String(name)] = String(value);
        }
        return mapping;
      };
      for (const variant of variants) {
        if (!variant.id) continue;
        const previous = currentById.get(variant.id);
        const previousSku = (previous?.sku ?? "").trim();
        const nextSku = (variant.sku ?? "").trim();
        if (previousSku && previousSku !== nextSku) {
          throw new StudioError(
            409,
            "SKU changes are locked because this product is published or has offers.",
          );
        }
        if (!variantOptionsEqual(optionMapOf(previous), variant.options)) {
          throw new StudioError(
            409,
            "Variant option assignments are locked because this product is published or has offers.",
          );
        }
      }
    }
  }

  let preparedUpdateFulfilment: PreparedStudioFulfilment | null = null;
  if (input.fulfilment !== undefined) {
    const { data: existingOfferRows } = await q.graph({
      entity: "offer",
      fields: ["seller_id", "sku"],
      filters: { product_id: productId },
      pagination: { take: 500, skip: 0 },
    });
    const existingOffers = (existingOfferRows ?? []) as Array<{
      seller_id?: string | null;
      sku?: string | null;
    }>;
    const allowedSellerIds = Array.from(
      new Set(
        [
          ...existingOffers.map((offer) => clean(offer.seller_id)),
          ...variants.map((variant) => clean(variant.sellerId)),
          requestedSellerId,
          mode === "vendor" ? sellerId : null,
        ].filter((value): value is string => Boolean(value)),
      ),
    );
    preparedUpdateFulfilment = await prepareStudioFulfilment({
      mode,
      actorId,
      viewerSellerId: sellerId,
      currentMetadata: current.metadata,
      fulfilment: input.fulfilment,
      allowedSellerIds,
      sellers: sellerSkusForPayloadOrExisting(
        variants,
        existingOffers,
        mode === "vendor" ? sellerId : requestedSellerId,
      ),
    });
    if (preparedUpdateFulfilment?.pending) {
      const pending = preparedUpdateFulfilment.pending;
      const point = await createPendingPickupPoint({
        pending,
        actorId,
      });
      preparedUpdateFulfilment = {
        ...preparedUpdateFulfilment,
        config: {
          ...preparedUpdateFulfilment.config,
          pickup_point_by_seller: {
            ...preparedUpdateFulfilment.config.pickup_point_by_seller,
            [pending.sellerId]: point.id,
          },
        },
        pending: null,
      };
    }
  }

  const metadata = {
    ...(current.metadata ?? {}),
    buildkart_product_studio: studioManaged,
    ...(current.metadata?.catalogue_source
      ? {}
      : {
          catalogue_source: studioManaged
            ? "product_studio"
            : current.metadata?.catalogue_import
              ? "catalogue_import"
              : "legacy_catalogue",
        }),
    brand: clean(input.brand),
    manufacturer: clean(input.manufacturer),
    model_number: clean(input.model_number),
    product_type: clean(input.product_type),
    hsn_code: clean(input.hsn_code),
    unit_of_measure: clean(input.unit_of_measure),
    // Omitted delivery_note (seller portal and CSV updates that do not carry it) must not
    // erase an existing note; explicit blank clears it.
    delivery_note:
      input.delivery_note === undefined
        ? (current.metadata ?? {}).delivery_note ?? null
        : clean(input.delivery_note),
    ...(preparedUpdateFulfilment
      ? {
          [PRODUCT_FULFILMENT_METADATA_KEY]: serializeProductFulfilmentConfig(
            preparedUpdateFulfilment.config,
          ),
        }
      : {}),
  };

  await updateProductsWorkflow(scope).run({
    input: {
      selector: { id: productId },
      update: {
        title,
        subtitle: clean(input.subtitle),
        description: clean(input.description),
        thumbnail: coverImage,
        hs_code: clean(input.hsn_code),
        category_ids: input.category_id ? [input.category_id] : [],
        tags: tagIds.map((id) => ({ id })),
        metadata,
        ...(Array.isArray(input.sales_channel_ids)
          ? {
              sales_channels: Array.from(
                new Set(
                  input.sales_channel_ids
                    .map((id) => id.trim())
                    .filter(Boolean),
                ),
              ).map((id) => ({ id })),
            }
          : {}),
      } as any,
    },
  });

  const { data: existingAttributes } = await q.graph({
    entity: "product_attribute",
    fields: ["id", "metadata"],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });
  const remove = (existingAttributes ?? [])
    .filter((attribute: any) => attribute?.metadata?.[STUDIO_ATTRIBUTE_FLAG] === true)
    .map((attribute: any) => attribute.id)
    .filter((id: unknown): id is string => Boolean(id));

  if (remove.length > 0 || attributes.length > 0) {
    await createAndLinkProductAttributesToProductWorkflow(scope).run({
      input: {
        product_id: productId,
        remove,
        add: attributes,
        additional_data: {
          source: "product_studio",
          actor_id: actorId,
          actor_role: mode,
        },
      },
    });
  }

  if (studioManaged && optionsChanged) {
    await replaceOptionsAndVariants(scope, productId, options, variants);
  } else {
    await syncVariants(scope, productId, variants);
  }

  const fallbackSellerId = mode === "admin" ? requestedSellerId : sellerId;
  const sellerGroups = groupVariantsBySeller(variants, fallbackSellerId);
  for (const [variantSellerId, skus] of sellerGroups) {
    await ensureSellerOffers(
      scope,
      variantSellerId,
      productId,
      actorId,
      skus,
    );
    await provisionOfferStock(scope, variantSellerId, skus);
  }

  await recordProductAuditChangeWorkflow(scope).run({
    input: {
      actor_id: actorId,
      changes: [
        {
          product_id: productId,
          internal_note: "Product studio draft saved",
          actions: [
            {
              product_id: productId,
              action: ProductChangeActionType.UPDATE,
              details: {
                source: "product_studio",
                actor_role: mode,
                before: {
                  title: current.title,
                  metadata: current.metadata ?? null,
                },
                after: {
                  title,
                  metadata,
                  tag_ids: tagIds,
                  specification_count: attributes.length,
                  option_count: options.length,
                  variant_count: variants.length,
                  options_changed: optionsChanged,
                  seller_provision: requestedSellerId
                    ? {
                        seller_id: requestedSellerId,
                        reason: clean(input.seller_provision_reason),
                      }
                    : null,
                },
              },
            },
          ],
        },
      ],
    },
  });

  const result = await loadStudioProduct(scope, mode, sellerId, productId);
  if (requestedSellerId) {
    const offer = result.product.offers?.find(
      (row: { seller_id?: string }) => row.seller_id === requestedSellerId,
    );
    if (offer?.id) {
      await recordSellerProductActivity({
        sellerId: requestedSellerId,
        offerId: offer.id,
        productId,
        actorUserId: actorId,
        actorRole: mode === "admin" ? "admin" : "seller",
        source: mode === "admin" ? "admin_console" : "seller_portal",
        before: {
          title: current.title,
          status: current.status,
          thumbnail: current.thumbnail ?? null,
          metadata: current.metadata ?? null,
        },
        after: {
          title: result.product.title,
          status: result.product.status,
          thumbnail: result.product.thumbnail,
          metadata: result.product.metadata,
          variant_count: result.product.variants?.length ?? 0,
          offer_count: result.product.offers?.length ?? 0,
          seller_provision_reason: clean(input.seller_provision_reason),
        },
      });
    }
  }
  return result;
  });
}

export function studioErrorResponse(error: unknown): {
  status: number;
  body: { message: string };
} {
  if (error instanceof StudioError) {
    return { status: error.statusCode, body: { message: error.message } };
  }
  if (isVariantAvailabilityTriggerError(error)) {
    return {
      status: 409,
      body: {
        message:
          "This variant is no longer available. Refresh the page and choose another product.",
      },
    };
  }
  if (error instanceof MedusaError) {
    return { status: 422, body: { message: error.message } };
  }
  const candidate = error as { message?: string };
  return {
    status: 422,
    body: { message: candidate?.message ?? "Could not save the product draft." },
  };
}
