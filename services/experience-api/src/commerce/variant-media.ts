/**
 * Public storefront media projection for a SKU variant.
 *
 * Media lives in variant metadata (see Product Studio `lib/product-media.ts`):
 * - buildkart_variant_images: ordered string[] (up to 3, first = primary/cover)
 * - buildkart_variant_video_url: MP4 URL
 * - buildkart_variant_video_duration_seconds
 * - buildkart_variant_image_url: legacy single image
 *
 * Legacy rows without buildkart_variant_images fall back to unique [product thumbnail, variant image].
 */

export interface VariantVideoMedia {
  url: string;
  poster_url: string | null;
  duration_seconds: number | null;
}

export interface VariantMedia {
  images: string[];
  video: VariantVideoMedia | null;
}

function uniqueStrings(values: readonly unknown[], max: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
    if (result.length >= max) break;
  }
  return result;
}

export function variantMediaFromMetadata(
  metadata: unknown,
  productThumbnail?: string | null,
): VariantMedia {
  const meta =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : {};
  const thumbnail = typeof productThumbnail === "string" ? productThumbnail.trim() : "";
  const images = Array.isArray(meta.buildkart_variant_images)
    ? uniqueStrings(meta.buildkart_variant_images, 3)
    : uniqueStrings([thumbnail, meta.buildkart_variant_image_url], 3);
  const videoUrl =
    typeof meta.buildkart_variant_video_url === "string"
      ? meta.buildkart_variant_video_url.trim()
      : "";
  const duration = Number(meta.buildkart_variant_video_duration_seconds);
  return {
    images,
    video: videoUrl
      ? {
          url: videoUrl,
          poster_url: images[0] ?? (thumbnail || null),
          duration_seconds: Number.isFinite(duration) && duration > 0 ? duration : null,
        }
      : null,
  };
}

/** Adds images/video to a composed variant and drops raw internal metadata from the payload. */
export function attachVariantMedia<T extends { metadata?: unknown }>(
  variant: T,
  productThumbnail?: string | null,
): Omit<T, "metadata"> & VariantMedia {
  const { metadata, ...rest } = variant;
  return { ...rest, ...variantMediaFromMetadata(metadata, productThumbnail) };
}
