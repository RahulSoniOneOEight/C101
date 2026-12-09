import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Trading stock valuation by product/location, reconciled to the inventory GL. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["company", "as_of"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminFetch(
    "/v1/admin/finance/reports/stock-valuation",
    {
      method: "GET",
      actorId: req.auth_context?.actor_id,
      query: query.toString() || undefined,
    },
  );
  res.status(result.status).json(result.body as never);
}
