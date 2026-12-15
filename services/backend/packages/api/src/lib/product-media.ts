/**
 * Per-SKU product media contract shared by Product Studio, bulk import/export and the
 * image-update route.
 *
 * Every SKU is a variant. Media is stored in variant metadata so no schema migration is needed:
 * - buildkart_variant_images: ordered string[] (up to 3, index 0 = primary/cover)
 * - buildkart_variant_video_url: one MP4 URL (optional)
 * - buildkart_variant_video_duration_seconds: stored for display
 * - buildkart_variant_image_url: kept in sync with images[0] for backward compatibility
 */

export const VARIANT_DETAILS_KEY = "buildkart_variant_details";
export const VARIANT_IMAGES_KEY = "buildkart_variant_images";
export const VARIANT_IMAGE_KEY = "buildkart_variant_image_url";
export const VARIANT_VIDEO_KEY = "buildkart_variant_video_url";
export const VARIANT_VIDEO_DURATION_KEY = "buildkart_variant_video_duration_seconds";
export const MAX_VARIANT_IMAGES = 3;
export const MAX_VARIANT_VIDEOS = 1;
export const VIDEO_REMOVE_TOKEN = "REMOVE";

export function isHttpUrl(value: unknown): boolean {
  const text = String(value ?? "").trim();
  if (!text) return false;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Dedupes non-empty strings in order, capped at `max`. Keeps whatever scheme legacy data had. */
export function uniqueMediaUrls(values: readonly unknown[] | null | undefined, max = MAX_VARIANT_IMAGES): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values ?? []) {
    const value = String(raw ?? "").trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
    if (result.length >= max) break;
  }
  return result;
}

/**
 * Effective per-SKU images.
 *
 * - If metadata carries `buildkart_variant_images` (even an empty array), it is authoritative.
 * - Legacy rows without that key fall back to unique [product thumbnail, variant image] so the
 *   existing cover remains image 1 and nothing disappears on load/export.
 */
export function effectiveVariantImages(
  metadata: Record<string, unknown> | null | undefined,
  legacy: { thumbnail?: string | null; imageUrl?: string | null } = {},
): string[] {
  const meta = metadata ?? {};
  if (Array.isArray(meta[VARIANT_IMAGES_KEY])) {
    return uniqueMediaUrls(meta[VARIANT_IMAGES_KEY] as unknown[]);
  }
  const legacyVariantImage =
    typeof meta[VARIANT_IMAGE_KEY] === "string" ? meta[VARIANT_IMAGE_KEY] : legacy.imageUrl ?? "";
  return uniqueMediaUrls([legacy.thumbnail, legacyVariantImage]);
}

/** Effective per-SKU video from variant metadata. */
export function effectiveVariantVideo(metadata: Record<string, unknown> | null | undefined): {
  url: string | null;
  durationSeconds: number | null;
} {
  const meta = metadata ?? {};
  const url =
    typeof meta[VARIANT_VIDEO_KEY] === "string" && meta[VARIANT_VIDEO_KEY].trim()
      ? meta[VARIANT_VIDEO_KEY].trim()
      : null;
  const rawDuration = Number(meta[VARIANT_VIDEO_DURATION_KEY]);
  const durationSeconds =
    url && Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
  return { url, durationSeconds };
}

/**
 * Builds the next variant metadata with studio media keys rewritten. Passing `images: []`
 * deliberately clears stored images (and the legacy single-image key).
 */
export function withVariantMediaMetadata(
  previous: Record<string, unknown> | null | undefined,
  input: {
    details: string | null;
    images: readonly string[];
    videoUrl: string | null;
    videoDurationSeconds?: number | null;
  },
): Record<string, unknown> {
  const base = previous ?? {};
  const next: Record<string, unknown> = { ...base };
  // Medusa's variant metadata update merges with the stored object and only deletes a key
  // when the incoming value is the empty string. Send that deletion marker whenever a key
  // existed before so REMOVE/clearing actually persists; omit absent keys on create.
  const setOrClear = (key: string, value: unknown) => {
    if (value !== null && value !== undefined && value !== "") {
      next[key] = value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(base, key)) next[key] = "";
    else delete next[key];
  };

  setOrClear(VARIANT_DETAILS_KEY, input.details);

  const images = uniqueMediaUrls(input.images);
  next[VARIANT_IMAGES_KEY] = images;
  setOrClear(VARIANT_IMAGE_KEY, images[0] ?? null);

  setOrClear(VARIANT_VIDEO_KEY, input.videoUrl);
  const duration = Number(input.videoDurationSeconds);
  setOrClear(
    VARIANT_VIDEO_DURATION_KEY,
    input.videoUrl && Number.isFinite(duration) && duration > 0 ? duration : null,
  );
  return next;
}

/** First image across variants in order; used for the product cover. */
export function firstVariantImage(variants: Array<{ images?: readonly string[] | null }>): string | null {
  for (const variant of variants ?? []) {
    const first = (variant.images ?? []).map((value) => String(value ?? "").trim()).find(Boolean);
    if (first) return first;
  }
  return null;
}
