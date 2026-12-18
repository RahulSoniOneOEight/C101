import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  addStudioVariant,
  studioErrorResponse,
  type StudioVariantInput,
} from "../../../../../../lib/product-studio";
import { vendorSellerId } from "../../../../../../lib/vendor-seller";

/**
 * Seller-scoped counterpart of the admin add-variant endpoint. The new variant's seller is always
 * the authenticated seller; existing SKUs and variants stay locked.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  try {
    const sellerId = vendorSellerId(req);
    if (!sellerId) {
      res.status(401).json({
        message: "Seller authentication required.",
      } as never);
      return;
    }
    const result = await addStudioVariant(
      req.scope,
      "vendor",
      sellerId,
      sellerId,
      req.params.id,
      (req.body ?? {}) as StudioVariantInput,
    );
    res.status(201).json(result);
  } catch (error) {
    const { status, body } = studioErrorResponse(error);
    res.status(status).json(body as never);
  }
}
