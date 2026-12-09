import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminDownload } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** XLSX/PDF export of the Trading stock valuation. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["company", "as_of", "format"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminDownload(
    "/v1/admin/finance/reports/stock-valuation/export",
    {
      actorId: req.auth_context?.actor_id,
      query: query.toString() || undefined,
    },
  );
  res.status(result.status);
  res.setHeader("Content-Type", result.contentType);
  if (result.contentDisposition) {
    res.setHeader("Content-Disposition", result.contentDisposition);
  }
  res.send(Buffer.from(result.body));
}
