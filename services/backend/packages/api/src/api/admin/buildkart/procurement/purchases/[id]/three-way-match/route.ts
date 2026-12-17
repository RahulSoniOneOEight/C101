import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** 3-way match preview: purchase order ↔ GRN accepted quantities ↔ draft vendor bill. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["qty_tolerance_percent", "price_tolerance_percent"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(String(req.params.id))}/three-way-match`,
    {
      method: "GET",
      actorId: req.auth_context?.actor_id,
      query: query.toString() || undefined,
    },
  );
  res.status(result.status).json(result.body as never);
}
