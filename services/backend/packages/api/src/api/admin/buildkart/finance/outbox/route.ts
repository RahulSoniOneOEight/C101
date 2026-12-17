import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** Outbox monitor: list Tryton posting queue entries and status counts. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const params = new URLSearchParams();
  if (typeof req.query.status === "string" && req.query.status) params.set("status", req.query.status);
  if (typeof req.query.limit === "string" && req.query.limit) params.set("limit", req.query.limit);
  const result = await experienceAdminFetch("/v1/admin/finance/outbox", {
    actorId: req.auth_context?.actor_id,
    query: params.toString() || undefined,
  });
  res.status(result.status).json(result.body as never);
}
