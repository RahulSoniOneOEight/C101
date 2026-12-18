import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Validate an opening stock CSV (preview only; no requests are created). */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({ message: "Missing permission: inventory-adjustment.submit." } as never);
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await experienceAdminFetch("/v1/admin/inventory/opening-stock/preview", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: {
      content: typeof body.content === "string" ? body.content : "",
      ...(typeof body.default_company_name === "string"
        ? { default_company_name: body.default_company_name }
        : {}),
    },
  });
  res.status(result.status).json(result.body as never);
}
