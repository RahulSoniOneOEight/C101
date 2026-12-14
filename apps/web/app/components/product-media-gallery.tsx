"use client";

import { useState } from "react";
import { ProductImage } from "./product-image";

export type ProductMediaVideo = {
  url: string;
  poster_url?: string | null;
  duration_seconds?: number | null;
};

type GalleryItem =
  | { kind: "image"; url: string }
  | { kind: "video"; url: string; posterUrl?: string | null; durationSeconds?: number | null };

function formatDuration(seconds?: number | null): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Per-SKU product gallery: up to 3 images + one short video.
 *
 * Images are shown on a main stage with thumbnails; a video (when present) is the last
 * thumbnail and opens in the main stage with native controls (click-to-play, poster = image 1).
 */
export function ProductMediaGallery({
  images,
  video,
  alt,
  fallbackThumbnail,
  eager = false,
}: {
  images?: Array<string | null | undefined> | null;
  video?: ProductMediaVideo | null;
  alt: string;
  fallbackThumbnail?: string | null;
  eager?: boolean;
}) {
  const cleanImages = Array.from(
    new Set(
      (images ?? [])
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter(Boolean),
    ),
  ).slice(0, 3);
  const fallback = typeof fallbackThumbnail === "string" ? fallbackThumbnail.trim() : "";
  if (cleanImages.length === 0 && fallback) cleanImages.push(fallback);

  const items: GalleryItem[] = cleanImages.map((url) => ({ kind: "image", url }));
  if (video?.url) {
    items.push({
      kind: "video",
      url: video.url,
      posterUrl: video.poster_url ?? cleanImages[0] ?? fallback ?? null,
      durationSeconds: video.duration_seconds ?? null,
    });
  }

  const [selected, setSelected] = useState(0);
  const activeIndex = selected >= 0 && selected < items.length ? selected : 0;

  if (items.length === 0) {
    return (
      <div className="product-main-image">
        <ProductImage src={fallbackThumbnail} alt={alt} eager={eager} />
      </div>
    );
  }

  const active = items[activeIndex];
  return (
    <div className="product-media-gallery">
      <div className="product-main-image">
        {active.kind === "image" ? (
          <ProductImage src={active.url} alt={alt} eager={eager} />
        ) : (
          <video
            key={active.url}
            className="product-media-video"
            src={active.url}
            poster={active.posterUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={`${alt} video`}
          />
        )}
      </div>

      {items.length > 1 ? (
        <div className="product-media-thumbs" role="tablist" aria-label="Product media">
          {items.map((item, index) => {
            const duration = item.kind === "video" ? formatDuration(item.durationSeconds) : null;
            const isActive = index === activeIndex;
            return (
              <button
                key={`${item.kind}-${item.url}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={
                  item.kind === "video"
                    ? `Play video${duration ? ` (${duration})` : ""}`
                    : `Show image ${index + 1}`
                }
                className={`product-media-thumb${isActive ? " is-active" : ""}`}
                onClick={() => setSelected(index)}
              >
                {item.kind === "image" ? (
                  <img src={item.url} alt="" />
                ) : (
                  <>
                    {item.posterUrl ? <img src={item.posterUrl} alt="" /> : <span className="product-media-video-blank" />}
                    <span className="product-media-play" aria-hidden="true">▶</span>
                    {duration ? <span className="product-media-duration">{duration}</span> : null}
                  </>
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
