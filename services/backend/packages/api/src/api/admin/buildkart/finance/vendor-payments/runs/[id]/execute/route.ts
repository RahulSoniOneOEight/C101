import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../../lib/rbac";

/** Execute (post to Tryton) all scheduled/failed payments in a payment run. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/finance/vendor-payments/runs/${encodeURIComponent(String(req.params.id))}/execute`,
    { method: "POST", actorId: req.auth_context?.actor_id, body: req.body ?? {} },
  );
  res.status(result.status).json(result.body as never);
}
