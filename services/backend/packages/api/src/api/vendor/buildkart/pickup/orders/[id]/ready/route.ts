import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";
import { vendorSellerId } from "../../../../../../../lib/vendor-seller";

/** Mark a pickup order ready (issues a fresh 6-digit collection code and emails the buyer). */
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
    `/v1/seller/pickup/orders/${encodeURIComponent(req.params.id)}/ready`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id ?? sellerId,
      sellerId,
      body: req.body ?? {},
    },
  );
  res.status(result.status).json(result.body as never);
}
