import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

export async function POST(
  req: AuthenticatedMedusaRequest<Record<string, unknown>>,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.approve")) {
    res.status(403).json({ message: "Missing permission: finance.approve." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/cod/approvals/${encodeURIComponent(req.params.id)}/approve`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: req.body ?? {},
    },
  );
  res.status(result.status).json(result.body as never);
}
