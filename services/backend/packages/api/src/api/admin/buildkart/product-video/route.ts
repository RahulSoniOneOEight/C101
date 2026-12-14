import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  MAX_PRODUCT_VIDEO_BYTES,
  MAX_PRODUCT_VIDEO_SECONDS,
  uploadProductVideos,
  type IncomingProductImage,
} from "../../../../lib/product-image-upload";
import { hasPermission } from "../../../../lib/rbac";

type UploadBody = {
  files?: IncomingProductImage[];
};

/**
 * Per-SKU short video upload (MP4, ≤ 5 s, ≤ 15 MB) for Product Studio.
 * Duration is read from the MP4 moov/mvhd box on the server; the file is stored with public
 * read access exactly like product images and returned as a stable URL + duration.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }

  const body = (req.body ?? {}) as UploadBody;
  const files = Array.isArray(body.files) ? body.files : [];
  if (files.length === 0) {
    res.status(422).json({ message: "A video file is required." } as never);
    return;
  }
  if (files.length > 1) {
    res.status(422).json({ message: "Upload one product video per request." } as never);
    return;
  }

  try {
    const uploaded = await uploadProductVideos(req.scope, files);
    res.status(201).json({ files: uploaded } as never);
  } catch (error) {
    const status =
      typeof (error as { status?: number }).status === "number"
        ? (error as { status: number }).status
        : 400;
    res.status(status).json({
      message: (error as Error).message || "Video upload failed.",
      max_bytes: MAX_PRODUCT_VIDEO_BYTES,
      max_seconds: MAX_PRODUCT_VIDEO_SECONDS,
    } as never);
  }
}
