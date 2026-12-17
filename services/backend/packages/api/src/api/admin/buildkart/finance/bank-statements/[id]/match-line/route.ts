import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/**
 * Accept a suggested / manual invoice for one draft bank statement line
 * (validates posted invoice, company, party, account, currency and writes related_to).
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
  const result = await experienceAdminFetch(
    `/v1/admin/finance/bank-statements/${encodeURIComponent(req.params.id)}/match-line`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: {
        ...(body.line_id !== undefined ? { line_id: body.line_id } : {}),
        ...(body.invoice_id !== undefined ? { invoice_id: body.invoice_id } : {}),
        ...(body.company_id !== undefined ? { company_id: body.company_id } : {}),
      },
    },
  );
  res.status(result.status).json(result.body as never);
}
