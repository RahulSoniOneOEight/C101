import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const query = [
    typeof req.query.period === "string"
      ? `period=${encodeURIComponent(req.query.period)}`
      : "",
    typeof req.query.seller_id === "string"
      ? `seller_id=${encodeURIComponent(req.query.seller_id)}`
      : "",
  ]
    .filter(Boolean)
    .join("&");
  const result = await experienceAdminFetch("/v1/admin/cod/receipts", {
    actorId: req.auth_context?.actor_id,
    query: query || undefined,
  });
  res.status(result.status).json(result.body as never);
}

export async function POST(
  req: AuthenticatedMedusaRequest<Record<string, unknown>>,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "dues.reconcile")) {
    res.status(403).json({ message: "Missing permission: dues.reconcile." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/admin/cod/receipts", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: req.body ?? {},
  });
  res.status(result.status).json(result.body as never);
}
