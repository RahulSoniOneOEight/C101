import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../lib/rbac";

/**
 * Match a draft Tryton bank statement to posted invoices/bills.
 *
 * The Experience API performs exact party/account/currency/amount matching and
 * returns ambiguous lines instead of guessing. This route only proxies the
 * operator session and finance permission.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const body = (req.body ?? {}) as {
    lookback_days?: unknown;
    future_days?: unknown;
    company_id?: unknown;
  };
  const result = await experienceAdminFetch(
    `/v1/admin/finance/bank-statements/${encodeURIComponent(req.params.id)}/match`,
    {
      method: "POST",
      actorId: req.auth_context?.actor_id,
      body: {
        ...(typeof body.lookback_days === "number"
          ? { lookback_days: body.lookback_days }
          : {}),
        ...(typeof body.future_days === "number" ? { future_days: body.future_days } : {}),
        ...(typeof body.company_id === "number" ? { company_id: body.company_id } : {}),
      },
    },
  );
  res.status(result.status).json(result.body as never);
}
