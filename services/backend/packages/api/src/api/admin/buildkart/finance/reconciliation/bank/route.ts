import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Bank statement vs Tryton GL reconciliation monitor. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["company", "as_of"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminFetch("/v1/admin/finance/reconciliation/bank", {
    method: "GET",
    actorId: req.auth_context?.actor_id,
    query: query.toString() || undefined,
  });
  res.status(result.status).json(result.body as never);
}
