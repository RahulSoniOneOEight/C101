import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  updateProductVariantsWorkflow,
  updateProductsWorkflow,
} from "@medusajs/core-flows";
import { hasPermission } from "../../../../lib/rbac";
import {
  VIDEO_REMOVE_TOKEN,
  effectiveVariantImages,
  effectiveVariantVideo,
  isHttpUrl,
  uniqueMediaUrls,
  withVariantMediaMetadata,
} from "../../../../lib/product-media";
import { sortStudioVariants } from "../../../../lib/product-studio";
import { validateProductVideoUrl } from "../../../../lib/product-video-url";

type ImageRow = {
  sku?: string;
  /** Legacy single image; maps to image 1. */
  image_url?: string;
  /** Ordered SKU images (max 3); [] clears images. */
  images?: string[];
  /** MP4 URL, REMOVE to clear, or omitted to keep current. */
  video_url?: string;
  video_duration_seconds?: number;
};

type ImageUpdateBody = {
  rows?: ImageRow[];
};

type ImageUpdateResult = {
  row: number;
  sku: string;
  status: "updated" | "failed";
  product_id?: string;
  errors: string[];
  /** True when a failure happened after media may already have been written. */
  media_committed?: boolean;
};

const MAX_ROWS = 500;

const clean = (value: unknown) => String(value ?? "").trim();

async function resolveProductCover(
  query: { graph: (input: any) => Promise<any> },
  productId: string,
  committedUpdates: Map<
    string,
    { variantId: string; productId: string; metadata: Record<string, unknown> }
  >,
): Promise<string | null> {
  const { data: products } = await query.graph({
    entity: "product",
    fields: [
      "id",
      "thumbnail",
      "options.title",
      "options.metadata",
      "options.values.value",
    ],
    filters: { id: productId },
    pagination: { take: 1, skip: 0 },
  });
  const product = (products ?? [])[0] as
    | {
        id: string;
        thumbnail?: string | null;
        options?: Array<{
          title?: string;
          metadata?: Record<string, unknown> | null;
          values?: Array<{ value?: string | null }>;
        }>;
      }
    | undefined;
  const { data: variantRows } = await query.graph({
    entity: "variant",
    fields: ["id", "title", "options.value", "options.option.title", "metadata"],
    filters: { product_id: productId },
    pagination: { take: 500, skip: 0 },
  });
  const optionRows = (product?.options ?? [])
    .map((option) => ({
      name: String(option.title ?? ""),
      studio_order: Number(option.metadata?.studio_order ?? 0),
      values: (option.values ?? [])
        .map((value) => value?.value)
        .filter((value): value is string => Boolean(value)),
    }))
    .filter((option) => option.name !== "__default__");
  const variants = ((variantRows ?? []) as Array<{
    id: string;
    title?: string;
    metadata?: Record<string, unknown> | null;
    options?: Array<{ value?: string | null; option?: { title?: string | null } }>;
  }>).map((variant) => {
    const options: Record<string, string> = {};
    for (const entry of variant.options ?? []) {
      const name = entry?.option?.title;
      const value = entry?.value;
      if (!name || !value || name === "__default__" || value === "__default__") continue;
      options[name] = value;
    }
    return {
      id: variant.id,
      title: variant.title ?? "",
      options,
      metadata:
        committedUpdates.get(variant.id)?.metadata ??
        ((variant.metadata ?? {}) as Record<string, unknown>),
    };
  });
  const ordered = sortStudioVariants(variants, optionRows);
  const thumbnail = product?.thumbnail ?? null;
  for (const variant of ordered) {
    const first = effectiveVariantImages(variant.metadata, { thumbnail })[0];
    if (first) return first;
  }
  return null;
}

/**
 * Bulk media update for existing SKUs (up to 3 images + 1 video).
 *
 * Updates the variant's media metadata and syncs the product cover (image 1). Price, stock,
 * status, channel and the seller offer are untouched. Rows are validated before any write.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }

  const body = (req.body ?? {}) as ImageUpdateBody;
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) {
    res.status(422).json({ message: "No rows supplied." } as never);
    return;
  }
  if (rows.length > MAX_ROWS) {
    res.status(422).json({
      message: `Update at most ${MAX_ROWS} rows per file; split this file and run the rest separately.`,
    } as never);
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const results: ImageUpdateResult[] = [];
  const variantUpdates = new Map<
    string,
    { variantId: string; productId: string; metadata: Record<string, unknown> }
  >();
  const resultByVariantId = new Map<string, ImageUpdateResult>();
  const imageChangedProducts = new Set<string>();

  // Duplicate SKU rows cannot be merged safely (one may be images, another video); reject
  // every duplicate before any write instead of letting the last row overwrite the first.
  const skuCounts = new Map<string, number>();
  for (const row of rows) {
    const sku = clean(row.sku);
    if (!sku) continue;
    skuCounts.set(sku, (skuCounts.get(sku) ?? 0) + 1);
  }
  const duplicateSkus = new Set(
    [...skuCounts.entries()].filter(([, count]) => count > 1).map(([sku]) => sku),
  );

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2;
    const sku = clean(row.sku);
    const errors: string[] = [];

    if (sku && duplicateSkus.has(sku)) {
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        errors: [`SKU "${sku}" appears more than once in this file - keep one row per SKU`],
      });
      continue;
    }

    const legacyImage = clean(row.image_url);
    const hasImagesInput = Array.isArray(row.images) || Boolean(legacyImage);
    let imagesCandidate: string[] = [];
    if (Array.isArray(row.images)) {
      const values: string[] = [];
      row.images.forEach((raw, imageIndex) => {
        const value = clean(raw);
        if (!value) return;
        if (!isHttpUrl(value)) {
          errors.push(`image_url_${imageIndex + 1} must be an http(s) URL`);
          return;
        }
        values.push(value);
      });
      imagesCandidate = uniqueMediaUrls(values, 4);
      if (imagesCandidate.length > 3) {
        errors.push("At most 3 images are allowed per SKU.");
      }
    } else if (legacyImage) {
      if (!isHttpUrl(legacyImage)) errors.push("image_url must be an http(s) URL");
      imagesCandidate = [legacyImage];
    }

    const videoProvided = row.video_url !== undefined && clean(row.video_url) !== "";
    let videoUrl: string | null | undefined = undefined;
    let videoDuration: number | null | undefined = undefined;
    if (videoProvided) {
      const raw = clean(row.video_url);
      if (raw.toUpperCase() === VIDEO_REMOVE_TOKEN) {
        videoUrl = null;
        videoDuration = null;
      } else if (!isHttpUrl(raw)) {
        errors.push(`video_url must be an http(s) URL (or ${VIDEO_REMOVE_TOKEN} to clear it)`);
      } else {
        videoUrl = raw;
        try {
          const validated = await validateProductVideoUrl(raw);
          videoDuration = validated.durationSeconds;
        } catch (error) {
          errors.push((error as Error).message);
        }
      }
    }

    if (!sku) errors.push("sku is required");
    if (!hasImagesInput && !videoProvided) {
      errors.push("At least one image or video URL is required.");
    }

    if (errors.length > 0) {
      results.push({ row: rowNumber, sku, status: "failed", errors });
      continue;
    }

    const { data: variants } = await query.graph({
      entity: "variant",
      fields: ["id", "sku", "product_id", "metadata"],
      filters: { sku },
      pagination: { take: 1, skip: 0 },
    });
    const variant = (variants ?? [])[0] as
      | { id: string; product_id?: string; metadata?: Record<string, unknown> | null }
      | undefined;
    if (!variant?.id || !variant.product_id) {
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        errors: [`SKU "${sku}" was not found`],
      });
      continue;
    }

    const { data: products } = await query.graph({
      entity: "product",
      fields: ["id", "thumbnail"],
      filters: { id: variant.product_id },
      pagination: { take: 1, skip: 0 },
    });
    const thumbnail = (products ?? [])[0]?.thumbnail ?? null;
    const previousMeta = (variant.metadata ?? {}) as Record<string, unknown>;
    const previousVideo = effectiveVariantVideo(previousMeta);
    const effectiveImages = hasImagesInput
      ? imagesCandidate
      : effectiveVariantImages(previousMeta, { thumbnail });
    const nextVideoUrl =
      videoUrl === undefined ? previousVideo.url : videoUrl;
    const nextVideoDuration =
      videoUrl === undefined
        ? previousVideo.durationSeconds
        : videoUrl === null
          ? null
          : videoDuration ?? null;
    const previousDetails =
      typeof previousMeta.buildkart_variant_details === "string"
        ? previousMeta.buildkart_variant_details
        : null;

    variantUpdates.set(variant.id, {
      variantId: variant.id,
      productId: variant.product_id,
      metadata: withVariantMediaMetadata(previousMeta, {
        details: previousDetails,
        images: effectiveImages,
        videoUrl: nextVideoUrl,
        videoDurationSeconds: nextVideoDuration,
      }),
    });
    if (hasImagesInput) {
      imageChangedProducts.add(variant.product_id);
    }

    const result: ImageUpdateResult = {
      row: rowNumber,
      sku,
      status: "updated",
      product_id: variant.product_id,
      errors: [],
    };
    resultByVariantId.set(variant.id, result);
    results.push(result);
  }

  const warnings: string[] = [];
  const committedVariantIds = new Set<string>();
  const committedUpdates = new Map<
    string,
    { variantId: string; productId: string; metadata: Record<string, unknown> }
  >();
  let writeError: string | null = null;
  let coverError: string | null = null;
  if (variantUpdates.size > 0) {
    try {
      for (const update of variantUpdates.values()) {
        await updateProductVariantsWorkflow(req.scope).run({
          input: {
            selector: { id: update.variantId, product_id: update.productId },
            update: { metadata: update.metadata },
          } as never,
        });
        committedVariantIds.add(update.variantId);
        committedUpdates.set(update.variantId, update);
      }
    } catch (error) {
      writeError = (error as Error).message || String(error);
    }

    // Sync covers for products that actually committed image variants, even if a later
    // variant write failed in another row.
    if (imageChangedProducts.size > 0) {
      try {
        const coverUpdates: Array<{ id: string; thumbnail: string | null }> = [];
        for (const productId of imageChangedProducts) {
          const hasCommitted = [...committedUpdates.values()].some(
            (update) => update.productId === productId,
          );
          if (!hasCommitted) continue;
          coverUpdates.push({
            id: productId,
            thumbnail: await resolveProductCover(query, productId, committedUpdates),
          });
        }
        if (coverUpdates.length > 0) {
          await updateProductsWorkflow(req.scope).run({
            input: { products: coverUpdates },
          });
        }
      } catch (error) {
        coverError = `Media saved, but the product cover could not be synced: ${(error as Error).message}`;
      }
    }
  }

  if (writeError) warnings.push(writeError);
  if (coverError) warnings.push(coverError);
  const failureMessage = [writeError, coverError].filter(Boolean).join(" ");
  if (failureMessage) {
    for (const [variantId, result] of resultByVariantId) {
      if (result.status === "updated" && !committedVariantIds.has(variantId)) {
        result.status = "failed";
        result.errors = [`Update did not commit cleanly: ${failureMessage}`];
        result.media_committed = true;
      }
    }
  }

  const updated = results.filter((row) => row.status === "updated").length;
  res.json({
    totals: { rows: results.length, updated, failed: results.length - updated },
    results,
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
  } as never);
}
