import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import { hasPermission } from "../../../../lib/rbac";
import { vendorSellerId } from "../../../../lib/vendor-seller";

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const sellerId = vendorSellerId(req);
  if (!sellerId) {
    res.status(401).json({ message: "Seller authentication required." } as never);
    return;
  }
  if (!hasPermission(req, "payment.read")) {
    res.status(403).json({ message: "Missing permission: payment.read." } as never);
    return;
  }
  const period =
    typeof req.query.period === "string"
      ? `period=${encodeURIComponent(req.query.period)}`
      : "";
  const result = await experienceAdminFetch("/v1/seller/dues", {
    actorId: req.auth_context?.actor_id ?? sellerId,
    sellerId,
    query: period || undefined,
  });
  res.status(result.status).json(result.body as never);
}
