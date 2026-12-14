declare const __BACKEND_URL__: string;

const backend = __BACKEND_URL__.replace(/\/$/, "");

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

export type UploadedProductImage = { id: string; url: string };

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(String(reader.result ?? "").replace(/^data:[^;]+;base64,/, ""));
    reader.onerror = () => reject(new Error("Could not read that image file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Check a local image the same way the API will, so the operator gets an
 * immediate message instead of a failed multi-row import.
 */
export function checkLocalImage(file: File): string | null {
  if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) {
    return `${file.name}: choose a JPEG, PNG, WebP or AVIF image.`;
  }
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) {
    return `${file.name}: images must be 5 MB or smaller.`;
  }
  return null;
}

/**
 * Re-encode large photos before upload. The admin API accepts a JSON body with
 * base64 content, and the request is rejected well below 5 MB once encoded, so
 * shrinking here keeps a valid photo from failing with 413.
 */
async function shrinkImage(file: File): Promise<File> {
  const LIMIT_BYTES = 350_000;
  if (file.size <= LIMIT_BYTES || typeof document === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 1200;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82),
    );
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg" });
  } catch {
    return file;
  }
}


/** Upload one local image and return its public catalogue URL. */
export async function uploadProductImage(
  file: File,
): Promise<UploadedProductImage> {
  const problem = checkLocalImage(file);
  if (problem) throw new Error(problem);

  const prepared = await shrinkImage(file);
  const content = await readFileAsBase64(prepared);
  const response = await fetch(`${backend}/admin/buildkart/product-images`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: [{ name: prepared.name, type: prepared.type, content }],
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    files?: UploadedProductImage[];
  };
  if (!response.ok) {
    throw new Error(body.message ?? `Upload failed (${response.status}).`);
  }
  const uploaded = body.files?.[0];
  if (!uploaded?.url) throw new Error("The upload did not return an image URL.");
  return uploaded;
}

/**
 * Remove an upload that will not be referenced by a saved product. Best effort:
 * a failed cleanup must never replace the operator-facing error.
 */
export async function discardUploadedProductImage(id: string): Promise<void> {
  if (!id) return;
  try {
    await fetch(`${backend}/admin/uploads/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "include",
    });
  } catch {
    // Ignore: the import error is the message the operator needs.
  }
}

/** Basename used to match CSV image_file values to selected local files. */
export function imageFileKey(name: string): string {
  return name.split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
}

export const MAX_PRODUCT_VIDEO_BYTES = 15 * 1024 * 1024;
export const MAX_PRODUCT_VIDEO_SECONDS = 5.2;

export type UploadedProductVideo = { id: string; url: string; duration_seconds: number };

/** Immediate local checks for a selected SKU video; the server repeats these and checks duration. */
export function checkLocalVideo(file: File): string | null {
  if (!/^video\/mp4$/i.test(file.type)) {
    return `${file.name}: choose an MP4 video.`;
  }
  if (file.size > MAX_PRODUCT_VIDEO_BYTES) {
    return `${file.name}: videos must be 15 MB or smaller.`;
  }
  return null;
}

/** Best-effort browser duration probe; the server's MP4 mvhd check stays authoritative. */
export function probeLocalVideoDuration(file: File): Promise<number | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 6000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = Number(video.duration);
      finish(Number.isFinite(duration) && duration > 0 ? duration : null);
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

/** Upload one local MP4 SKU video and return its public URL + server-validated duration. */
export async function uploadProductVideo(file: File): Promise<UploadedProductVideo> {
  const problem = checkLocalVideo(file);
  if (problem) throw new Error(problem);
  const content = await readFileAsBase64(file);
  const response = await fetch(`${backend}/admin/buildkart/product-video`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: [{ name: file.name, type: file.type, content }],
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    files?: UploadedProductVideo[];
  };
  if (!response.ok) {
    throw new Error(body.message ?? `Upload failed (${response.status}).`);
  }
  const uploaded = body.files?.[0];
  if (!uploaded?.url) throw new Error("The upload did not return a video URL.");
  return uploaded;
}
