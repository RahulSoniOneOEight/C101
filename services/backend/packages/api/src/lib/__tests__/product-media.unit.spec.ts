import {
  effectiveVariantImages,
  effectiveVariantVideo,
  firstVariantImage,
  uniqueMediaUrls,
  withVariantMediaMetadata,
} from "../product-media";

describe("per-SKU product media helpers", () => {
  it("dedupes and caps images at 3", () => {
    expect(
      uniqueMediaUrls([
        " https://img.example/a.jpg ",
        "",
        "https://img.example/b.jpg",
        "https://img.example/a.jpg",
        "https://img.example/c.jpg",
        "https://img.example/d.jpg",
      ]),
    ).toEqual([
      "https://img.example/a.jpg",
      "https://img.example/b.jpg",
      "https://img.example/c.jpg",
    ]);
  });

  it("falls back to [thumbnail, legacy variant image] when the media array is absent", () => {
    expect(effectiveVariantImages({}, { thumbnail: "https://img.example/t.jpg" })).toEqual([
      "https://img.example/t.jpg",
    ]);
    expect(
      effectiveVariantImages(
        { buildkart_variant_image_url: "https://img.example/v.jpg" },
        { thumbnail: "https://img.example/t.jpg" },
      ),
    ).toEqual(["https://img.example/t.jpg", "https://img.example/v.jpg"]);
    expect(
      effectiveVariantImages(
        { buildkart_variant_image_url: "https://img.example/t.jpg" },
        { thumbnail: "https://img.example/t.jpg" },
      ),
    ).toEqual(["https://img.example/t.jpg"]);
  });

  it("treats an explicit stored array (including empty) as authoritative", () => {
    expect(
      effectiveVariantImages(
        {
          buildkart_variant_images: ["https://img.example/a.jpg"],
          buildkart_variant_image_url: "https://img.example/old.jpg",
        },
        { thumbnail: "https://img.example/t.jpg" },
      ),
    ).toEqual(["https://img.example/a.jpg"]);
    expect(
      effectiveVariantImages(
        { buildkart_variant_images: [] },
        { thumbnail: "https://img.example/t.jpg" },
      ),
    ).toEqual([]);
  });

  it("reads video url + duration only when a url exists", () => {
    expect(effectiveVariantVideo({})).toEqual({ url: null, durationSeconds: null });
    expect(
      effectiveVariantVideo({
        buildkart_variant_video_url: "https://media.example/v.mp4",
        buildkart_variant_video_duration_seconds: 4.6,
      }),
    ).toEqual({ url: "https://media.example/v.mp4", durationSeconds: 4.6 });
    expect(
      effectiveVariantVideo({
        buildkart_variant_video_url: "",
        buildkart_variant_video_duration_seconds: 4.6,
      }),
    ).toEqual({ url: null, durationSeconds: null });
  });

  it("rewrites media metadata, keeps image_url synced and removes cleared keys", () => {
    const previous = {
      buildkart_variant_details: "old",
      buildkart_variant_images: ["https://img.example/old.jpg"],
      buildkart_variant_image_url: "https://img.example/old.jpg",
      buildkart_variant_video_url: "https://media.example/old.mp4",
      buildkart_variant_video_duration_seconds: 3,
      other_key: "keep",
    };
    const next = withVariantMediaMetadata(previous, {
      details: "new details",
      images: [
        "https://img.example/a.jpg",
        "https://img.example/b.jpg",
        "https://img.example/a.jpg",
      ],
      videoUrl: "https://media.example/new.mp4",
      videoDurationSeconds: 4.8,
    });
    expect(next).toEqual({
      other_key: "keep",
      buildkart_variant_details: "new details",
      buildkart_variant_images: ["https://img.example/a.jpg", "https://img.example/b.jpg"],
      buildkart_variant_image_url: "https://img.example/a.jpg",
      buildkart_variant_video_url: "https://media.example/new.mp4",
      buildkart_variant_video_duration_seconds: 4.8,
    });

    const cleared = withVariantMediaMetadata(next, {
      details: null,
      images: [],
      videoUrl: null,
    });
    expect(cleared).toEqual({
      other_key: "keep",
      buildkart_variant_images: [],
      buildkart_variant_details: "",
      buildkart_variant_image_url: "",
      buildkart_variant_video_url: "",
      buildkart_variant_video_duration_seconds: "",
    });
  });

  it("omits empty media keys on create when there is no previous metadata", () => {
    expect(
      withVariantMediaMetadata(undefined, {
        details: null,
        images: [],
        videoUrl: null,
      }),
    ).toEqual({ buildkart_variant_images: [] });
  });

  it("emits deletion markers Medusa mergeMetadata removes on update", () => {
    const previous = {
      buildkart_variant_details: "old",
      buildkart_variant_images: ["https://img.example/old.jpg"],
      buildkart_variant_image_url: "https://img.example/old.jpg",
      buildkart_variant_video_url: "https://media.example/old.mp4",
      buildkart_variant_video_duration_seconds: 4.5,
      other_key: "keep",
    };
    // Mirrors @medusajs/utils mergeMetadata: omitted keys are preserved; "" deletes.
    const mergeLikeMedusa = (
      stored: Record<string, unknown>,
      incoming: Record<string, unknown>,
    ) => {
      const merged: Record<string, unknown> = { ...stored };
      for (const [key, value] of Object.entries(incoming)) {
        if (value === "") delete merged[key];
        else merged[key] = value;
      }
      return merged;
    };
    const cleared = withVariantMediaMetadata(previous, {
      details: null,
      images: [],
      videoUrl: null,
    });
    const persisted = mergeLikeMedusa(previous, cleared);
    expect(persisted).toEqual({
      other_key: "keep",
      buildkart_variant_images: [],
    });
  });

  it("picks the first image across variants in order", () => {
    expect(
      firstVariantImage([
        { images: [] },
        { images: ["https://img.example/a.jpg", "https://img.example/b.jpg"] },
        { images: ["https://img.example/c.jpg"] },
      ]),
    ).toBe("https://img.example/a.jpg");
    expect(firstVariantImage([{ images: [] }])).toBeNull();
  });
});
