import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { listCategoryAudit } from "../../../../../lib/category-audit";

function single(value: unknown): string | null {
  if (Array.isArray(value)) return single(value[0]);
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

/**
 * Category change history for the detail page. Append-only rows are written by the
 * category write middleware and the atomic reorder endpoint.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const categoryId = single(query.category_id);
  const rawLimit = Number(single(query.limit) ?? 20);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 20;
  try {
    const items = await listCategoryAudit(req.scope, { categoryId, limit });
    res.json({ items, category_id: categoryId } as never);
  } catch (error) {
    console.error("[category-audit] read failed:", (error as Error).message);
    res.status(500).json({
      code: "category_audit_unavailable",
      message: "Category history could not be loaded.",
    } as never);
  }
}
