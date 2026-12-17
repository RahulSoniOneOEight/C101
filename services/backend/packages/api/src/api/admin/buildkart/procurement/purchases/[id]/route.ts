import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Purchase order detail (lines, totals, state, invoices/moves) from Tryton. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(String(req.params.id))}`,
    { actorId: req.auth_context?.actor_id },
  );
  res.status(result.status).json(result.body as never);
}
