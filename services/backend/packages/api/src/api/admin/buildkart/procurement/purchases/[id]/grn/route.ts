import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/** List GRNs (with accepted/rejected quantities) for a Tryton purchase order. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(String(req.params.id))}/grn`,
    { method: "GET", actorId: req.auth_context?.actor_id },
  );
  res.status(result.status).json(result.body as never);
}

/** Create a GRN (partial receipt with QC accept/reject) for a Tryton purchase order. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.post")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.post." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/procurement/purchases/${encodeURIComponent(String(req.params.id))}/grn`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: req.body ?? {},
    },
  );
  res.status(result.status).json(result.body as never);
}
