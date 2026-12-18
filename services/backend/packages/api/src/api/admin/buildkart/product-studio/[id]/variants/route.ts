import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  addStudioVariant,
  studioErrorResponse,
  type StudioVariantInput,
} from "../../../../../../lib/product-studio";
import { hasPermission } from "../../../../../../lib/rbac";

/**
 * Adds a single new variant/SKU to an existing studio product (including published or offered
 * products). Existing variants, SKUs and option axes stay locked; the new variant receives its own
 * seller offer, inventory item and audit entry.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  try {
    const actorId =
      (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
      "system";
    if (!hasPermission(req, "listing.update")) {
      res.status(403).json({
        message: "Missing permission: listing.update.",
      } as never);
      return;
    }
    const input = (req.body ?? {}) as StudioVariantInput;
    if (input.seller_id && !hasPermission(req, "acting-for-seller")) {
      res.status(403).json({
        message: "Missing permission: acting-for-seller.",
      } as never);
      return;
    }
    const result = await addStudioVariant(
      req.scope,
      "admin",
      actorId,
      null,
      req.params.id,
      input,
    );
    res.status(201).json(result);
  } catch (error) {
    const { status, body } = studioErrorResponse(error);
    res.status(status).json(body as never);
  }
}
