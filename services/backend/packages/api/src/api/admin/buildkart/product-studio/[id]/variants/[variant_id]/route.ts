import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  removeStudioVariant,
  studioErrorResponse,
} from "../../../../../../../lib/product-studio";
import { hasPermission } from "../../../../../../../lib/rbac";

/**
 * Removes a single variant/SKU from an existing studio product (including published or offered
 * products). Order references, stock reservations and seller scope are enforced server-side;
 * the removal is audited and cleans up the variant's offer/inventory links.
 */
export async function DELETE(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  try {
    if (!hasPermission(req, "listing.update")) {
      res.status(403).json({ message: "Missing permission: listing.update." } as never);
      return;
    }
    if (!hasPermission(req, "acting-for-seller")) {
      res
        .status(403)
        .json({ message: "Missing permission: acting-for-seller." } as never);
      return;
    }
    const actorId =
      (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
      "system";
    const result = await removeStudioVariant(
      req.scope,
      "admin",
      actorId,
      null,
      req.params.id,
      req.params.variant_id,
    );
    res.json(result);
  } catch (error) {
    const { status, body } = studioErrorResponse(error);
    res.status(status).json(body as never);
  }
}
