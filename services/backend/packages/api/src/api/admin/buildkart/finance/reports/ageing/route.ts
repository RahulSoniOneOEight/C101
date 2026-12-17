import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** AR / AP ageing report from open Tryton receivable/payable move lines. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const params = new URLSearchParams();
  for (const key of ["kind", "as_of", "company"] as const) {
    const value = req.query[key];
    if (typeof value === "string" && value) params.set(key, value);
  }
  const result = await experienceAdminFetch("/v1/admin/finance/reports/ageing", {
    actorId: req.auth_context?.actor_id,
    query: params.toString() || undefined,
  });
  res.status(result.status).json(result.body as never);
}
