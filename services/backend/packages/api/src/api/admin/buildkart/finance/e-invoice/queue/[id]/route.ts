import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** E-invoice / e-way bill queue entry detail with payload and status history. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/finance/e-invoice/queue/${encodeURIComponent(String(req.params.id))}`,
    { method: "GET", actorId: req.auth_context?.actor_id },
  );
  res.status(result.status).json(result.body as never);
}
