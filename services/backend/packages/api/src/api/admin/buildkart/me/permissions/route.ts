import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { permissionsForRoles, resolveActorRoles } from "../../../../../lib/rbac";

/**
 * Current admin operator's BuildKart roles and permissions, so the console can show
 * permission-aware action buttons. The server routes still enforce every permission.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const roles = resolveActorRoles(req);
  const permissions = [...permissionsForRoles(roles)].sort();
  res.status(200).json({
    actor_id: req.auth_context?.actor_id ?? null,
    actor_type: req.auth_context?.actor_type ?? null,
    roles,
    permissions,
  } as never);
}
