import assert from "node:assert/strict";
import {
  attachVariantMedia,
  variantMediaFromMetadata,
} from "../commerce/variant-media.js";

// @ts-ignore - plain assertion script
assert.deepEqual(variantMediaFromMetadata({}, "https://img/thumb.jpg"), {
  images: ["https://img/thumb.jpg"],
  video: null,
});

// @ts-ignore
assert.deepEqual(
  variantMediaFromMetadata(
    {
      buildkart_variant_image_url: "https://img/variant.jpg",
    },
    "https://img/thumb.jpg",
  ),
  { images: ["https://img/thumb.jpg", "https://img/variant.jpg"], video: null },
);

// @ts-ignore
assert.deepEqual(
  variantMediaFromMetadata(
    {
      buildkart_variant_images: [
        "https://img/a.jpg",
        "https://img/b.jpg",
        "https://img/c.jpg",
        "https://img/extra.jpg",
        "https://img/b.jpg",
      ],
      buildkart_variant_video_url: "https://media/v.mp4",
      buildkart_variant_video_duration_seconds: 4.6,
    },
    "https://img/thumb.jpg",
  ),
  {
    images: ["https://img/a.jpg", "https://img/b.jpg", "https://img/c.jpg"],
    video: {
      url: "https://media/v.mp4",
      poster_url: "https://img/a.jpg",
      duration_seconds: 4.6,
    },
  },
);

// An explicit empty stored array must not resurrect the legacy thumbnail.
// @ts-ignore
assert.deepEqual(
  variantMediaFromMetadata(
    {
      buildkart_variant_images: [],
      buildkart_variant_image_url: "https://img/old.jpg",
    },
    "https://img/thumb.jpg",
  ),
  { images: [], video: null },
);

const attached = attachVariantMedia(
  {
    id: "variant_1",
    title: "Default",
    metadata: {
      buildkart_variant_details: "internal",
      buildkart_variant_images: ["https://img/a.jpg"],
    },
  },
  "https://img/thumb.jpg",
);
// @ts-ignore
assert.equal("metadata" in attached, false);
// @ts-ignore
assert.deepEqual(attached.images, ["https://img/a.jpg"]);
// @ts-ignore
assert.equal(attached.video, null);

console.log("ALL VARIANT MEDIA CHECKS PASSED");
