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
};

const MAX_ROWS = 500;

const clean = (value: unknown) => String(value ?? "").trim();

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
  const imageChangedProducts = new Set<string>();

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2;
    const sku = clean(row.sku);
    const errors: string[] = [];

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
        const duration = Number(row.video_duration_seconds);
        videoDuration = Number.isFinite(duration) && duration > 0 ? duration : null;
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

    results.push({
      row: rowNumber,
      sku,
      status: "updated",
      product_id: variant.product_id,
      errors: [],
    });
  }

  if (variantUpdates.size > 0) {
    try {
      for (const update of variantUpdates.values()) {
        await updateProductVariantsWorkflow(req.scope).run({
          input: {
            selector: { id: update.variantId, product_id: update.productId },
            update: { metadata: update.metadata },
          } as never,
        });
      }
      // Cover = image 1 of the first SKU (in creation order) that still has stored media.
      const coverUpdates: Array<{ id: string; thumbnail: string | null }> = [];
      for (const productId of imageChangedProducts) {
        const { data: productVariants } = await query.graph({
          entity: "variant",
          fields: ["id", "product_id", "metadata", "created_at"],
          filters: { product_id: productId },
          pagination: { take: 500, skip: 0 },
        });
        const ordered = [...((productVariants ?? []) as Array<{
          id: string;
          metadata?: Record<string, unknown> | null;
          created_at?: string | null;
        }>)].sort((left, right) =>
          String(left.created_at ?? "").localeCompare(String(right.created_at ?? "")),
        );
        let cover: string | null = null;
        for (const productVariant of ordered) {
          const meta =
            variantUpdates.get(productVariant.id)?.metadata ??
            ((productVariant.metadata ?? {}) as Record<string, unknown>);
          const first = effectiveVariantImages(meta)[0];
          if (first) {
            cover = first;
            break;
          }
        }
        coverUpdates.push({ id: productId, thumbnail: cover });
      }
      if (coverUpdates.length > 0) {
        await updateProductsWorkflow(req.scope).run({
          input: { products: coverUpdates },
        });
      }
    } catch (error) {
      res.status(500).json({
        message: `Media update failed: ${(error as Error).message}`,
        results: results.map((row) =>
          row.status === "updated"
            ? { ...row, status: "failed", errors: ["Update did not commit"] }
            : row,
        ),
      } as never);
      return;
    }
  }

  const updated = results.filter((row) => row.status === "updated").length;
  res.json({
    totals: { rows: results.length, updated, failed: results.length - updated },
    results,
  } as never);
}
