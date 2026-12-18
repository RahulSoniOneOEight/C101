import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/**
 * Validate an opening trial balance CSV and build the journal voucher request payload
 * (preview only; no voucher is created).
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await experienceAdminFetch("/v1/admin/finance/opening-balances/preview", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: {
      content: typeof body.content === "string" ? body.content : "",
      ...(typeof body.company === "string" ? { company: body.company } : {}),
      ...(typeof body.journal === "string" ? { journal: body.journal } : {}),
      ...(typeof body.date === "string" ? { date: body.date } : {}),
      ...(typeof body.description === "string" ? { description: body.description } : {}),
    },
  });
  res.status(result.status).json(result.body as never);
}
