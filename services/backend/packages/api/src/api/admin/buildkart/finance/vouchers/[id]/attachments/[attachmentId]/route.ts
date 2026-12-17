import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  experienceAdminDownload,
  experienceAdminFetch,
} from "../../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../../lib/rbac";

/** Download a voucher attachment. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminDownload(
    `/v1/admin/finance/vouchers/${encodeURIComponent(String(req.params.id))}/attachments/${encodeURIComponent(String(req.params.attachmentId))}`,
    { actorId: req.auth_context?.actor_id },
  );
  res.status(result.status);
  res.setHeader("Content-Type", result.contentType);
  if (result.contentDisposition) {
    res.setHeader("Content-Disposition", result.contentDisposition);
  }
  res.send(Buffer.from(result.body));
}

/** Remove an attachment from a pending voucher. */
export async function DELETE(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/finance/vouchers/${encodeURIComponent(String(req.params.id))}/attachments/${encodeURIComponent(String(req.params.attachmentId))}`,
    { method: "DELETE", actorId: req.auth_context?.actor_id },
  );
  res.status(result.status).json(result.body as never);
}
