import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** List Tryton purchase orders for the procurement screen. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const limit =
    typeof req.query.limit === "string" && req.query.limit ? req.query.limit : undefined;
  const result = await experienceAdminFetch("/v1/admin/procurement/purchases", {
    method: "GET",
    actorId: req.auth_context?.actor_id,
    query: limit ? `limit=${encodeURIComponent(limit)}` : undefined,
  });
  res.status(result.status).json(result.body as never);
}

/** Create, confirm and process a Tryton purchase order. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await experienceAdminFetch("/v1/admin/procurement/purchases", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: {
      ...(typeof body.supplier_code === "string"
        ? { supplier_code: body.supplier_code }
        : {}),
      ...(typeof body.sku === "string" ? { sku: body.sku } : {}),
      ...(typeof body.quantity === "number" ? { quantity: body.quantity } : {}),
      ...(typeof body.unit_price === "string" || typeof body.unit_price === "number"
        ? { unit_price: body.unit_price }
        : {}),
      ...(typeof body.date === "string" ? { date: body.date } : {}),
      ...(typeof body.reference === "string" ? { reference: body.reference } : {}),
    },
  });
  res.status(result.status).json(result.body as never);
}
