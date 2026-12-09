import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../lib/rbac";

type StockCountRequest = {
  sku?: string;
  counted_quantity?: number;
  reason?: string;
  company_name?: string;
  seller_id?: string | null;
  location_id?: number | null;
};

/** Draft a stock count; a different operator must approve it before posting. */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "inventory-adjustment.submit")) {
    res.status(403).json({
      message: "Missing permission: inventory-adjustment.submit.",
    } as never);
    return;
  }
  const body = (req.body ?? {}) as StockCountRequest;
  const counted = body.counted_quantity;
  if (
    !body.sku?.trim() ||
    !Number.isInteger(counted) ||
    counted === undefined ||
    counted < 0 ||
    !body.reason?.trim()
  ) {
    res.status(422).json({
      message: "sku, a non-negative integer counted_quantity and reason are required.",
    } as never);
    return;
  }
  const actorId =
    (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
    "admin_console";
  const result = await experienceAdminFetch("/v1/internal/inventory/count", {
    method: "POST",
    actorId,
    body: {
      sku: body.sku.trim(),
      counted_quantity: counted,
      reason: body.reason.trim(),
      company_name: body.company_name?.trim() || "BazarBee India",
      seller_id: body.seller_id?.trim() || null,
      location_id:
        Number.isSafeInteger(body.location_id) && Number(body.location_id) > 0
          ? body.location_id
          : null,
    },
  });
  res.status(result.status).json(result.body as never);
}
