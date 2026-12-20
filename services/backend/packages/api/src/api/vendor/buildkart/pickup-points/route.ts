import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import { vendorSellerId } from "../../../../lib/vendor-seller";

/**
 * Seller-portal pickup-point picker. The seller scope comes from the authenticated
 * vendor context, never from a client-supplied seller id.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const sellerId = vendorSellerId(req);
  if (!sellerId) {
    res.status(401).json({ message: "Seller authentication required." } as never);
    return;
  }
  const actorId = req.auth_context?.actor_id ?? null;
  const [result, coverage] = await Promise.all([
    experienceAdminFetch("/v1/internal/pickup/points", {
      method: "GET",
      actorId,
      sellerId,
    }),
    experienceAdminFetch("/v1/internal/pickup/coverage", {
      method: "GET",
      actorId,
      sellerId,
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
