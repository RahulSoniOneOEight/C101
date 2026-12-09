import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** Pay a posted supplier bill and reconcile it to the payable line. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(req.params.id)}/pay`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: {},
    },
  );
  res.status(result.status).json(result.body as never);
}
