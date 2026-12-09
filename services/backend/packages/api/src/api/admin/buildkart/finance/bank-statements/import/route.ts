import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";

/** Import a CSV/MT940 bank statement as a draft Tryton statement. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await experienceAdminFetch("/v1/admin/finance/bank-statements/import", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: {
      ...(typeof body.company_id === "number" ? { company_id: body.company_id } : {}),
      ...(typeof body.statement_journal_id === "number"
        ? { statement_journal_id: body.statement_journal_id }
        : {}),
      ...(typeof body.format === "string" ? { format: body.format } : {}),
      ...(typeof body.content === "string" ? { content: body.content } : {}),
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.date === "string" ? { date: body.date } : {}),
    },
  });
  res.status(result.status).json(result.body as never);
}
