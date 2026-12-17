import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";
import { vendorSellerId } from "../../../../../lib/vendor-seller";

/** Seller pickup queue. The Experience API owns the lifecycle state and OTP checks. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const sellerId = vendorSellerId(req);
  if (!sellerId) {
    res.status(401).json({ message: "Seller authentication required." } as never);
    return;
  }
  if (!hasPermission(req, "order.read")) {
    res.status(403).json({ message: "Missing permission: order.read." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/seller/pickup/orders", {
    actorId: req.auth_context?.actor_id ?? sellerId,
    sellerId,
  });
  res.status(result.status).json(result.body as never);
}
