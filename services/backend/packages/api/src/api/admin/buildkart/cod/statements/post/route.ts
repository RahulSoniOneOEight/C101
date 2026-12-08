import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Post the selected COD settlement period to the Tryton outbox. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const body = (req.body ?? {}) as { period?: unknown; seller_id?: unknown };
  const result = await experienceAdminFetch("/v1/admin/cod/settlement-statements/post", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: {
      ...(typeof body.period === "string" ? { period: body.period } : {}),
      ...(typeof body.seller_id === "string" ? { seller_id: body.seller_id } : {}),
    },
  });
  res.status(result.status).json(result.body as never);
}
