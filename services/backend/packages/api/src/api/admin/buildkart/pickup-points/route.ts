import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import { hasPermission } from "../../../../lib/rbac";

/**
 * Admin Product Studio pickup-point picker. Reads seller-scoped pickup points from
 * the Experience API pickup register (the single pickup-address authority).
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (
    !hasPermission(req, "master-product.create") &&
    !hasPermission(req, "master-product.update") &&
    !hasPermission(req, "acting-for-seller")
  ) {
    res
      .status(403)
      .json({ message: "Missing permission: master-product.update" } as never);
    return;
  }
  const sellerId =
    typeof req.query.seller_id === "string" ? req.query.seller_id.trim() : "";
  if (!sellerId) {
    res.status(400).json({ message: "seller_id is required." } as never);
    return;
  }
  const actorId = req.auth_context?.actor_id ?? null;
  const query = new URLSearchParams({ seller_id: sellerId }).toString();
  const [result, coverage] = await Promise.all([
    experienceAdminFetch("/v1/internal/pickup/points", {
      method: "GET",
      actorId,
      query,
    }),
    experienceAdminFetch("/v1/internal/pickup/coverage", {
      method: "GET",
      actorId,
      query,
    }).catch(() => null),
  ]);
  const routing =
    coverage &&
    coverage.status === 200 &&
    Array.isArray(coverage.body.rows)
      ? (coverage.body.rows as unknown[])
      : [];
  res.status(result.status).json({ ...result.body, routing } as never);
}
