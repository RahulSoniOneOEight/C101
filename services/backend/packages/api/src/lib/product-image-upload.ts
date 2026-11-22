import type { MedusaContainer } from "@medusajs/framework";
import { uploadFilesWorkflow } from "@medusajs/core-flows";
import { MedusaError } from "@medusajs/framework/utils";

/**
 * Product-image upload boundary shared by Product Studio and CSV import.
 *
 * The browser never receives storage credentials and never decides the stored
 * file type: the declared MIME type is only a hint, the bytes are sniffed here,
 * and the extension is derived from the sniffed type.
 */

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
};

export type IncomingProductImage = {
  /** Original client filename; only its extension is used, never its path. */
  name?: unknown;
  /** Declared MIME type; treated as a hint. */
  type?: unknown;
  /** Base64 payload, optionally a data: URL. */
  content?: unknown;
};

export type ValidatedProductImage = {
  filename: string;
  mimeType: string;
  /** Base64 payload without a data: prefix, ready for uploadFilesWorkflow. */
  content: string;
};

export type UploadedProductImage = {
  id: string;
  url: string;
};

const invalid = (message: string) =>
  new MedusaError(MedusaError.Types.INVALID_DATA, message);

const clean = (value: unknown) => String(value ?? "").trim();

/** Sniff the real image type from the leading bytes. Returns null when unsupported. */
export function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;

  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "image/avif";
  }

  return null;
}

/** Accept plain base64 or a data: URL; reject empty payloads. */
export function decodeImageContent(raw: unknown): Buffer {
  const value = clean(raw);
  if (!value) throw invalid("Image content is required.");
  const base64 = value.replace(/^data:[^;]+;base64,/i, "");
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length === 0) throw invalid("Image content could not be decoded.");
  return buffer;
}

/**
 * Validate one uploaded image and return the exact payload to store.
 * The extension comes from the sniffed bytes, so a .php or .svg renaming trick
 * cannot reach storage as an executable or scriptable document.
 */
export function validateProductImage(
  input: IncomingProductImage,
): ValidatedProductImage {
  const buffer = decodeImageContent(input.content);

  if (buffer.length > MAX_PRODUCT_IMAGE_BYTES) {
    throw invalid("Product images must be 5 MB or smaller.");
  }

  const detected = detectImageMime(buffer);
  if (!detected) {
    throw invalid("Only JPEG, PNG, WebP or AVIF images are accepted.");
  }

  const declared = clean(input.type).toLowerCase();
  const extensionHint = clean(input.name).split(".").pop()?.toLowerCase() ?? "";
  const extensionMime = MIME_BY_EXTENSION[extensionHint];

  // A mismatch between the declared type/extension and the real bytes is a
  // client bug or an attack; either way the row must not guess.
  if (declared.startsWith("image/") && declared !== detected) {
    throw invalid(
      `Image type ${declared} does not match the uploaded ${detected} file.`,
    );
  }
  if (extensionMime && extensionMime !== detected) {
    throw invalid(
      `Image extension .${extensionHint} does not match the uploaded ${detected} file.`,
    );
  }

  const extension = EXTENSION_BY_MIME[detected];
  const stem = clean(input.name)
    .replace(/\.[^.]*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    filename: `${stem || "product-image"}-${unique}.${extension}`,
    mimeType: detected,
    content: buffer.toString("base64"),
  };
}

/** Upload validated product images with public read access. */
export async function uploadProductImages(
  scope: MedusaContainer,
  files: IncomingProductImage[],
): Promise<UploadedProductImage[]> {
  const validated = files.map(validateProductImage);
  if (validated.length === 0) {
    throw invalid("At least one product image is required.");
  }

  const { result } = await uploadFilesWorkflow(scope).run({
    input: {
      files: validated.map((file) => ({
        filename: file.filename,
        mimeType: file.mimeType,
        content: file.content,
        access: "public" as const,
      })),
    },
  });

  return (result ?? []).map((file) => ({
    id: String(file.id),
    url: String(file.url),
  }));
}

/**
 * Best-effort cleanup for a failed import row. Never let cleanup mask the
 * original failure.
 */
export async function deleteProductImages(
  scope: MedusaContainer,
  ids: string[],
): Promise<void> {
  const wanted = ids.map((id) => clean(id)).filter(Boolean);
  if (wanted.length === 0) return;
  try {
    const fileService = scope.resolve("file") as {
      deleteFiles?: (ids: string[]) => Promise<void>;
    };
    if (typeof fileService.deleteFiles === "function") {
      await fileService.deleteFiles(wanted);
    }
  } catch (error) {
    console.warn(
      "[product-images] cleanup skipped:",
      (error as Error).message,
    );
  }
}
