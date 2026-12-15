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

/** Per-SKU short product video. MP4 only; duration is validated server-side from the moov box. */
export const MAX_PRODUCT_VIDEO_BYTES = 15 * 1024 * 1024;
export const MAX_PRODUCT_VIDEO_SECONDS = 5.2;

export type ValidatedProductVideo = {
  filename: string;
  mimeType: "video/mp4";
  content: string;
  durationSeconds: number;
};

export type UploadedProductVideo = {
  id: string;
  url: string;
  mime_type: "video/mp4";
  duration_seconds: number;
};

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

function readBox(
  buffer: Buffer,
  offset: number,
  end: number,
): { type: string; start: number; end: number } | null {
  if (offset + 8 > end) return null;
  let size = buffer.readUInt32BE(offset);
  const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    const large = buffer.readBigUInt64BE(offset + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    headerSize = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (size < headerSize || offset + size > end) return null;
  return { type, start: offset + headerSize, end: offset + size };
}

function findBox(
  buffer: Buffer,
  start: number,
  end: number,
  type: string,
): { start: number; end: number } | null {
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBox(buffer, offset, end);
    if (!box) return null;
    if (box.type === type) return { start: box.start, end: box.end };
    offset = box.end;
  }
  return null;
}

/** Sniff MP4 (ISO BMFF) from the leading ftyp box; rejects AVIF/HEIF image containers. */
export function detectVideoMime(buffer: Buffer): "video/mp4" | null {
  if (buffer.length < 16) return null;
  if (buffer.subarray(4, 8).toString("ascii") !== "ftyp") return null;
  const brand = buffer.subarray(8, 12).toString("ascii");
  if (["avif", "avis", "heic", "heix", "mif1", "msf1"].includes(brand)) return null;
  const compatible: string[] = [];
  const ftypSize = Math.min(buffer.readUInt32BE(0), buffer.length);
  for (let offset = 16; offset + 4 <= ftypSize; offset += 4) {
    compatible.push(buffer.subarray(offset, offset + 4).toString("ascii"));
  }
  const accepted = (value: string) =>
    /^(isom|iso[2-9]|mp4[1-2]|avc1|M4V|mmp4|msnv|dash|3gp[4-6])/.test(value);
  if (accepted(brand) || compatible.some(accepted)) return "video/mp4";
  return null;
}

/**
 * Reads duration from the MP4 `moov → mvhd` box (timescale + duration), without external tools.
 * Returns seconds, or null when the file is malformed or has no usable mvhd header.
 */
export function parseMp4DurationSeconds(buffer: Buffer): number | null {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const box = readBox(buffer, offset, buffer.length);
    if (!box) return null;
    if (box.type === "moov") {
      const mvhd = findBox(buffer, box.start, box.end, "mvhd");
      if (!mvhd) return null;
      const payload = mvhd.start;
      const available = mvhd.end - payload;
      if (available < 4) return null;
      const version = buffer[payload];
      let timescale: number;
      let duration: number;
      if (version === 1) {
        if (available < 32) return null;
        timescale = buffer.readUInt32BE(payload + 20);
        const rawDuration = buffer.readBigUInt64BE(payload + 24);
        if (rawDuration > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        duration = Number(rawDuration);
      } else if (version === 0) {
        if (available < 20) return null;
        timescale = buffer.readUInt32BE(payload + 12);
        duration = buffer.readUInt32BE(payload + 16);
      } else {
        return null;
      }
      if (!Number.isFinite(timescale) || timescale <= 0) return null;
      if (!Number.isFinite(duration) || duration <= 0) return null;
      return duration / timescale;
    }
    offset = box.end;
  }
  return null;
}

const VIDEO_SAMPLE_CODECS = /^(avc[1-4]|hvc1|hev1|dvh1|dvhe|mp4v|vp0[89]|av01)$/;

/**
 * True when the MP4 has a real video track: handler `vide`, a known video sample entry in stsd,
 * at least one sample in stsz, at least one chunk in stco/co64, and non-empty mdat media data.
 * This rejects metadata-only stub files that have a duration header but no video samples.
 */
export function hasPlayableVideoTrack(buffer: Buffer): boolean {
  const moov = findBox(buffer, 0, buffer.length, "moov");
  if (!moov) return false;
  let offset = moov.start;
  let playableVideoTrack = false;
  while (offset + 8 <= moov.end) {
    const box = readBox(buffer, offset, moov.end);
    if (!box) return false;
    if (box.type === "trak") {
      const mdia = findBox(buffer, box.start, box.end, "mdia");
      const hdlr = mdia ? findBox(buffer, mdia.start, mdia.end, "hdlr") : null;
      const handler =
        hdlr && hdlr.end - hdlr.start >= 12
          ? buffer.subarray(hdlr.start + 8, hdlr.start + 12).toString("ascii")
          : "";
      if (mdia && handler === "vide") {
        const minf = findBox(buffer, mdia.start, mdia.end, "minf");
        const stbl = minf ? findBox(buffer, minf.start, minf.end, "stbl") : null;
        if (stbl) {
          const stsd = findBox(buffer, stbl.start, stbl.end, "stsd");
          const codec =
            stsd && stsd.end - stsd.start >= 16 && buffer.readUInt32BE(stsd.start + 4) >= 1
              ? buffer.subarray(stsd.start + 12, stsd.start + 16).toString("ascii")
              : "";
          const stsz = findBox(buffer, stbl.start, stbl.end, "stsz");
          const sampleCount =
            stsz && stsz.end - stsz.start >= 12
              ? buffer.readUInt32BE(stsz.start + 8)
              : 0;
          const stco = findBox(buffer, stbl.start, stbl.end, "stco");
          const co64 = stco ? null : findBox(buffer, stbl.start, stbl.end, "co64");
          const chunkBox = stco ?? co64;
          const chunkCount =
            chunkBox && chunkBox.end - chunkBox.start >= 8
              ? buffer.readUInt32BE(chunkBox.start + 4)
              : 0;
          if (
            VIDEO_SAMPLE_CODECS.test(codec) &&
            sampleCount > 0 &&
            chunkCount > 0
          ) {
            playableVideoTrack = true;
            break;
          }
        }
      }
    }
    offset = box.end;
  }
  if (!playableVideoTrack) return false;

  let top = 0;
  while (top + 8 <= buffer.length) {
    const box = readBox(buffer, top, buffer.length);
    if (!box) break;
    if (box.type === "mdat" && box.end > box.start) return true;
    top = box.end;
  }
  return false;
}

/** Validate one uploaded product video and return the exact payload to store. */
export function validateProductVideo(
  input: IncomingProductImage,
): ValidatedProductVideo {
  const buffer = decodeImageContent(input.content);
  if (buffer.length > MAX_PRODUCT_VIDEO_BYTES) {
    throw invalid("Product videos must be 15 MB or smaller.");
  }
  const detected = detectVideoMime(buffer);
  if (!detected) {
    throw invalid("Only MP4 videos are accepted.");
  }
  if (!hasPlayableVideoTrack(buffer)) {
    throw invalid("The MP4 does not contain a video track.");
  }
  const declared = clean(input.type).toLowerCase();
  if (declared && declared !== "application/octet-stream" && declared !== detected) {
    throw invalid(`Video type ${declared} does not match the uploaded ${detected} file.`);
  }
  const extensionHint = clean(input.name).split(".").pop()?.toLowerCase() ?? "";
  if (extensionHint && extensionHint !== "mp4" && extensionHint !== "m4v") {
    throw invalid(`Video extension .${extensionHint} is not supported; upload an .mp4 file.`);
  }
  const durationSeconds = parseMp4DurationSeconds(buffer);
  if (durationSeconds === null) {
    throw invalid("Could not read the video duration. Upload a standard MP4 file.");
  }
  if (durationSeconds > MAX_PRODUCT_VIDEO_SECONDS) {
    throw invalid(
      `Product videos must be 5 seconds or shorter (this file is ${durationSeconds.toFixed(1)}s).`,
    );
  }
  const stem = clean(input.name)
    .replace(/\.[^.]*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    filename: `${stem || "product-video"}-${unique}.mp4`,
    mimeType: "video/mp4",
    content: buffer.toString("base64"),
    durationSeconds,
  };
}

/** Upload validated product videos with public read access. */
export async function uploadProductVideos(
  scope: MedusaContainer,
  files: IncomingProductImage[],
): Promise<UploadedProductVideo[]> {
  const validated = files.map(validateProductVideo);
  if (validated.length === 0) {
    throw invalid("At least one product video is required.");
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
  return (result ?? []).map((file, index) => ({
    id: String(file.id),
    url: String(file.url),
    mime_type: "video/mp4" as const,
    duration_seconds: validated[index]?.durationSeconds ?? 0,
  }));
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
