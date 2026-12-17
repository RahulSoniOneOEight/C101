import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** Low-stock dashboard: active policies at/below reorder point with draft PO suggestions. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const asOf = req.query.as_of;
  const query = new URLSearchParams();
  if (typeof asOf === "string" && asOf) query.set("as_of", asOf);
  const result = await experienceAdminFetch("/v1/admin/inventory/low-stock", {
    method: "GET",
    actorId: req.auth_context?.actor_id,
    query: query.toString() || undefined,
  });
  res.status(result.status).json(result.body as never);
}
