import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** Close a fully counted cycle and return the variance valuation report. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/inventory/count-cycles/${encodeURIComponent(String(req.params.id))}/close`,
    { method: "POST", actorId: req.auth_context?.actor_id, body: {} },
  );
  res.status(result.status).json(result.body as never);
}
