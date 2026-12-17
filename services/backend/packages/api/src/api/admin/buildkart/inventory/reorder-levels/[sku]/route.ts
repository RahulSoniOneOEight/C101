import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Reorder level for one SKU. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/inventory/reorder-levels/${encodeURIComponent(String(req.params.sku))}`,
    { method: "GET", actorId: req.auth_context?.actor_id },
  );
  res.status(result.status).json(result.body as never);
}

/** Create/replace a reorder level (reorder_point, reorder_qty, supplier_code, lead_time_days, active). */
export async function PUT(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/inventory/reorder-levels/${encodeURIComponent(String(req.params.sku))}`,
    { method: "PUT", actorId: req.auth_context?.actor_id, body: req.body ?? {} },
  );
  res.status(result.status).json(result.body as never);
}

export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/inventory/reorder-levels/${encodeURIComponent(String(req.params.sku))}`,
    { method: "POST", actorId: req.auth_context?.actor_id, body: req.body ?? {} },
  );
  res.status(result.status).json(result.body as never);
}
