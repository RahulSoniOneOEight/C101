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

/** Upload one local image and return its public catalogue URL. */
export async function uploadProductImage(
  file: File,
): Promise<UploadedProductImage> {
  const problem = checkLocalImage(file);
  if (problem) throw new Error(problem);

  const content = await readFileAsBase64(file);
  const response = await fetch(`${backend}/admin/buildkart/product-images`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: [{ name: file.name, type: file.type, content }],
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
