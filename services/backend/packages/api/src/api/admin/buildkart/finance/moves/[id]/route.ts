import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Voucher / Tryton move detail for account-ledger drill-down. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const query = new URLSearchParams();
  const company = req.query.company;
  if (typeof company === "string" && company) query.set("company", company);
  const result = await experienceAdminFetch(
    `/v1/admin/finance/moves/${encodeURIComponent(String(req.params.id))}`,
    {
      method: "GET",
      actorId: req.auth_context?.actor_id,
      query: query.toString() || undefined,
    },
  );
  res.status(result.status).json(result.body as never);
}
