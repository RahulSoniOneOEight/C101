import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  MAX_PRODUCT_IMAGE_BYTES,
  uploadProductImages,
  type IncomingProductImage,
} from "../../../../lib/product-image-upload";
import { hasPermission } from "../../../../lib/rbac";

type UploadBody = {
  files?: IncomingProductImage[];
};

const MAX_FILES_PER_REQUEST = 5;

/**
 * Product-image upload for Product Studio and local CSV import packages.
 *
 * Images are written with `access: "public"` because they are catalogue media.
 * The returned URL is the one the operator sees and the one saved on the
 * product — never a storage credential or a temporary signed link.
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
    res.status(422).json({ message: "At least one image is required." } as never);
    return;
  }
  if (files.length > MAX_FILES_PER_REQUEST) {
    res.status(422).json({
      message: `Upload at most ${MAX_FILES_PER_REQUEST} images per request.`,
    } as never);
    return;
  }

  try {
    const uploaded = await uploadProductImages(req.scope, files);
    res.status(201).json({ files: uploaded } as never);
  } catch (error) {
    const status =
      typeof (error as { status?: number }).status === "number"
        ? (error as { status: number }).status
        : 400;
    res.status(status).json({
      message: (error as Error).message || "Image upload failed.",
      max_bytes: MAX_PRODUCT_IMAGE_BYTES,
    } as never);
  }
}
