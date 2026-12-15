"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

/**
 * Remote catalogue images come from the R2 media host. A missing or blocked image falls back
 * to the BazarBee mark instead of leaving a broken slot in the grid.
 *
 * `optimized` opts into next/image (responsive srcset + AVIF/WebP) and requires a positioned
 * parent with a defined size, which the product card media slot provides.
 */
export function ProductImage({
  src,
  alt,
  className,
  eager = false,
  optimized = false,
  sizes = "(max-width: 720px) 50vw, (max-width: 1024px) 33vw, 255px",
}: {
  src?: string | null;
  alt: string;
  className?: string;
  eager?: boolean;
  optimized?: boolean;
  sizes?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) {
    return (
      <span className={className ? `${className} product-image-fallback` : "product-image-fallback"}>
        <img src="/branding/bazarbee-app-icon.png" alt="" aria-hidden="true" />
      </span>
    );
  }
  if (optimized && /^https?:\/\//.test(src)) {
    return (
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        className={className}
        style={{ objectFit: "contain" }}
        loading={eager ? "eager" : "lazy"}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
