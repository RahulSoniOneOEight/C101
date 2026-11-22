import {
  decodeImageContent,
  detectImageMime,
  MAX_PRODUCT_IMAGE_BYTES,
  validateProductImage,
} from "../product-image-upload";

const png = (extra = 32) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(extra, 1),
  ]);

const jpeg = (extra = 32) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(extra, 1)]);

const webp = () =>
  Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.from([0x20, 0x00, 0x00, 0x00]),
    Buffer.from("WEBPVP8 "),
    Buffer.alloc(16, 1),
  ]);

const avif = () =>
  Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x20]),
    Buffer.from("ftypavif"),
    Buffer.alloc(16, 1),
  ]);

const base64 = (buffer: Buffer) => buffer.toString("base64");

describe("detectImageMime", () => {
  it("recognises the supported catalogue formats", () => {
    expect(detectImageMime(png())).toBe("image/png");
    expect(detectImageMime(jpeg())).toBe("image/jpeg");
    expect(detectImageMime(webp())).toBe("image/webp");
    expect(detectImageMime(avif())).toBe("image/avif");
  });

  it("rejects non-image bytes, including SVG and HTML", () => {
    expect(detectImageMime(Buffer.from("hello world!!"))).toBeNull();
    expect(
      detectImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    expect(detectImageMime(Buffer.from("<html><body>hi</body></html>"))).toBeNull();
  });
});

describe("decodeImageContent", () => {
  it("accepts plain base64 and data URLs", () => {
    const value = base64(png());
    expect(decodeImageContent(value).length).toBe(png().length);
    expect(decodeImageContent(`data:image/png;base64,${value}`).length).toBe(
      png().length,
    );
  });

  it("rejects empty content", () => {
    expect(() => decodeImageContent("")).toThrow("required");
    expect(() => decodeImageContent("data:image/png;base64,")).toThrow("decoded");
  });
});

describe("validateProductImage", () => {
  it("derives the stored extension from the sniffed bytes", () => {
    const result = validateProductImage({
      name: "PPR Pipe 25mm.png",
      type: "image/png",
      content: base64(png()),
    });
    expect(result.mimeType).toBe("image/png");
    expect(result.filename).toMatch(/^ppr-pipe-25mm-\d+-[a-z0-9]+\.png$/);
  });

  it("strips paths and scriptable names from the stored filename", () => {
    const result = validateProductImage({
      name: "../../evil.php?x=1.jpg",
      type: "image/jpeg",
      content: base64(jpeg()),
    });
    expect(result.filename).not.toContain("/");
    expect(result.filename).not.toContain("..");
    expect(result.filename.endsWith(".jpg")).toBe(true);
  });

  it("rejects a declared type that contradicts the bytes", () => {
    expect(() =>
      validateProductImage({
        name: "looks-like.png",
        type: "image/jpeg",
        content: base64(png()),
      }),
    ).toThrow("does not match");
  });

  it("rejects an extension that contradicts the bytes", () => {
    expect(() =>
      validateProductImage({
        name: "pipes.webp",
        type: "image/webp",
        content: base64(png()),
      }),
    ).toThrow("does not match");
  });

  it("rejects unsupported bytes regardless of the declared type", () => {
    expect(() =>
      validateProductImage({
        name: "logo.svg",
        type: "image/png",
        content: base64(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
      }),
    ).toThrow("Only JPEG, PNG, WebP or AVIF");
  });

  it("enforces the 5 MB ceiling", () => {
    const oversized = Buffer.concat([
      png(0),
      Buffer.alloc(MAX_PRODUCT_IMAGE_BYTES, 1),
    ]);
    expect(() =>
      validateProductImage({ name: "big.png", type: "image/png", content: base64(oversized) }),
    ).toThrow("5 MB");
  });
});
