import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminDownload } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** Server-side PDF of one seller's COD dues statement for a period. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["period", "seller_id"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminDownload(
    "/v1/admin/cod/settlement-statements/pdf",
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
