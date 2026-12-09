import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** Complete the receipt stock moves for a Tryton purchase order. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.post")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.post." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(req.params.id)}/receive`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: {},
    },
  );
  res.status(result.status).json(result.body as never);
}
