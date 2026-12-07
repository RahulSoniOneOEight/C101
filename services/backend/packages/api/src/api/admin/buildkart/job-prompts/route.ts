import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import { hasPermission } from "../../../../lib/rbac";

/**
 * Job prompts for the storefront's "Start with the job" chips.
 *
 * The Experience API owns the rows and validates them against the live category tree; this route
 * only carries the operator's session to it. Saving is a POST with the whole list, because the
 * console edits the list as a document rather than row by row.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "merchandising.read")) {
    res.status(403).json({ message: "Missing permission: merchandising.read." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/admin/job-prompts", {
    actorId: req.auth_context?.actor_id,
  });
  res.status(result.status).json(result.body as never);
}

export async function POST(
  req: AuthenticatedMedusaRequest<{ prompts?: unknown }>,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "merchandising.update")) {
    res.status(403).json({ message: "Missing permission: merchandising.update." } as never);
    return;
  }
  const result = await experienceAdminFetch("/v1/admin/job-prompts", {
    method: "POST",
    actorId: req.auth_context?.actor_id,
    body: { prompts: req.body?.prompts },
  });
  res.status(result.status).json(result.body as never);
}
