import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { hasPermission } from "../../../../lib/rbac";
import { buildPickupRoutingMasterCsv } from "../../../../lib/product-master-export";

/**
 * Companion master: pickup pincode routing grouped from pickup_coverage.
 * Uses the same columns as the Pickup pincode routing CSV upload so an operator
 * can edit it and upload it straight back. Product rows are not duplicated per pincode.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }
  try {
    const csv = await buildPickupRoutingMasterCsv(req.scope);
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="pickup-routing-master-${date}.csv"`,
    );
    res.send(csv);
  } catch (error) {
    console.error(
      "[pickup-routing-export] master export failed:",
      (error as Error).message,
    );
    res.status(500).json({
      message: `Could not build the pickup routing master: ${(error as Error).message}`,
    } as never);
  }
}
