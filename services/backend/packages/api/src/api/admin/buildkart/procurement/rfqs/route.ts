import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

/** List RFQs with supplier quotes and award state. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.read")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["status", "limit"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminFetch("/v1/admin/procurement/rfqs", {
    method: "GET",
    actorId: req.auth_context?.actor_id,
    query: query.toString() || undefined,
  });
  res.status(result.status).json(result.body as never);
}

/** Create an RFQ for one or more SKUs. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/admin/procurement/rfqs", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: req.body ?? {},
  });
  res.status(result.status).json(result.body as never);
}
