import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../../../lib/rbac";

/** Set/override a vendor bill due date (due_date and/or credit_days). */
export async function PUT(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/finance/vendor-payments/bills/${encodeURIComponent(String(req.params.id))}/schedule`,
    { method: "PUT", actorId: req.auth_context?.actor_id, body: req.body ?? {} },
  );
  res.status(result.status).json(result.body as never);
}

/** Alias for PUT (some clients only send POST). */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "finance.configure")) {
    res.status(403).json({ message: "Missing permission: finance.configure." } as never);
    return;
  }
  const result = await experienceAdminFetch(
    `/v1/admin/finance/vendor-payments/bills/${encodeURIComponent(String(req.params.id))}/schedule`,
    { method: "POST", actorId: req.auth_context?.actor_id, body: req.body ?? {} },
  );
  res.status(result.status).json(result.body as never);
}
