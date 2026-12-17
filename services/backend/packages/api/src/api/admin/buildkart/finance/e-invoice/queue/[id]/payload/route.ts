import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminDownload } from "../../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../../lib/rbac";

/** Download the frozen IRP e-invoice or EWB e-way bill JSON payload for one entry. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminDownload(
    `/v1/admin/finance/e-invoice/queue/${encodeURIComponent(String(req.params.id))}/payload`,
    { actorId: req.auth_context?.actor_id },
  );
  res.status(result.status);
  res.setHeader("Content-Type", result.contentType);
  if (result.contentDisposition) {
    res.setHeader("Content-Disposition", result.contentDisposition);
  }
  res.send(Buffer.from(result.body));
}
