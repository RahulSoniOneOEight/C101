import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import { vendorSellerId } from "../../../../lib/vendor-seller";

/**
 * Seller-portal pickup-point picker. The seller scope comes from the authenticated
 * vendor context, never from a client-supplied seller id.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const sellerId = vendorSellerId(req);
  if (!sellerId) {
    res.status(401).json({ message: "Seller authentication required." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/internal/pickup/points", {
    method: "GET",
    actorId: req.auth_context?.actor_id ?? null,
    sellerId,
  });
  res.status(result.status).json(result.body as never);
}
