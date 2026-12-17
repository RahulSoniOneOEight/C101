import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** Dated finance tax configuration (TCS 194-O rate history and the rate in force today). */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/admin/finance/tax-config", {
    actorId: req.auth_context?.actor_id,
  });
  res.status(result.status).json(result.body as never);
}
