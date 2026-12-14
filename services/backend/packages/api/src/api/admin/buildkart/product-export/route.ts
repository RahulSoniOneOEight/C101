import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { hasPermission } from "../../../../lib/rbac";
import { buildProductMasterCsv } from "../../../../lib/product-master-export";

/**
 * Download master: every live SKU with its current commercial fields and status.
 *
 * The file uses the bulk-import column names plus status columns at the end, so an operator can
 * edit prices or sellers and upload it straight back to the import page.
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
    const csv = await buildProductMasterCsv(req.scope);
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="product-master-${date}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error("[product-export] master export failed:", (error as Error).message);
    res.status(500).json({
      message: `Could not build the product master: ${(error as Error).message}`,
    } as never);
  }
}
