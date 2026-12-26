import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  removeStudioVariant,
  studioErrorResponse,
} from "../../../../../../../lib/product-studio";
import { vendorSellerId } from "../../../../../../../lib/vendor-seller";

/**
 * Seller-scoped counterpart of the admin remove-variant endpoint. Only variants offered by the
 * authenticated seller account can be removed; order references and reservations still block.
 */
export async function DELETE(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  try {
    const sellerId = vendorSellerId(req);
    if (!sellerId) {
      res.status(401).json({ message: "Seller authentication required." } as never);
      return;
    }
    const actorId =
      (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
      sellerId;
    const result = await removeStudioVariant(
      req.scope,
      "vendor",
      actorId,
      sellerId,
      req.params.id,
      req.params.variant_id,
    );
    res.json(result);
  } catch (error) {
    const { status, body } = studioErrorResponse(error);
    res.status(status).json(body as never);
  }
}
