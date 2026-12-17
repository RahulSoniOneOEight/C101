import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";
import { vendorSellerId } from "../../../../../../../lib/vendor-seller";

/** Collect a ready pickup order: verify the buyer's 6-digit code and record cash/UPI payment. */
export async function POST(
  req: AuthenticatedMedusaRequest<Record<string, unknown>>,
  res: MedusaResponse,
): Promise<void> {
  const sellerId = vendorSellerId(req);
  if (!sellerId) {
    res.status(401).json({ message: "Seller authentication required." } as never);
    return;
  }
  if (!hasPermission(req, "order.fulfil")) {
    res.status(403).json({ message: "Missing permission: order.fulfil." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/seller/pickup/orders/${encodeURIComponent(req.params.id)}/collect`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id ?? sellerId,
      sellerId,
      body: req.body ?? {},
    },
  );
  res.status(result.status).json(result.body as never);
}
