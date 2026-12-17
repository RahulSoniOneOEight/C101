import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { adminCategoryTree } from "../../../../../lib/category-admin";
import { loadCategoryRows } from "../../../../../lib/category-admin-data";

/**
 * Full two-level category tree for the ops console (list, quick-create, edit and
 * ranking). Unlike the read-only editorial reference endpoint, this one is guarded by
 * product_category:read so catalogue roles can use it without holding promotion:read.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const rows = await loadCategoryRows(req.scope);
  const categories = adminCategoryTree(rows);
  res.json({
    categories,
    total: rows.length,
    truncated: false,
  } as never);
}
