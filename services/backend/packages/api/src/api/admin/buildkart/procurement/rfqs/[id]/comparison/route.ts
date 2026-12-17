import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** Supplier quotation comparison for an RFQ. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  const asOf = req.query.as_of;
  if (typeof asOf === "string" && asOf) query.set("as_of", asOf);
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/rfqs/${encodeURIComponent(String(req.params.id))}/comparison`,
    {
      method: "GET",
      actorId: req.auth_context?.actor_id,
      query: query.toString() || undefined,
    },
  );
  res.status(result.status).json(result.body as never);
}
