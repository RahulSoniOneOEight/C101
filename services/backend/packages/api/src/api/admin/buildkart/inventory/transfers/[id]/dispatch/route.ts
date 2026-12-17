import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** Dispatch a pending transfer to the Transit location (in-transit state). */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/inventory/transfers/${encodeURIComponent(String(req.params.id))}/dispatch`,
    { method: "POST", actorId: req.auth_context?.actor_id, body: {} },
  );
  res.status(result.status).json(result.body as never);
}
