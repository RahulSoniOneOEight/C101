import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { categoryReferenceTree, type CategoryTreeRow } from "./category-tree";

/**
 * Root commerce categories for editorial reference pickers and the quick-create parent selector.
 *
 * Category identity, hierarchy and membership stay Medusa-owned; this exposes only the read-only
 * identity an operator needs to attach a banner or avoid creating a duplicate child. The existing
 * root list remains intact; direct children and ranks are additional read-only fields.
 */
export interface AdminCategoryListResponse {
  categories: Array<{
    id: string;
    name: string;
    handle: string | null;
    parent_category_id: string | null;
    rank: number | null;
    category_children: Array<{
      id: string;
      name: string;
      handle: string | null;
      parent_category_id: string;
      rank: number | null;
    }>;
  }>;
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminCategoryListResponse>,
): Promise<void> {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "handle", "parent_category_id", "rank"],
    pagination: { take: 1000, skip: 0 },
  });

  // Query.graph's selected fields have the same shape; normalize nullable ranks/handles
  // before composing the response so no ORM-specific values escape this read-only route.
  const rows = (data as Array<Record<string, unknown>>).map((category): CategoryTreeRow => ({
    id: String(category.id),
    name: String(category.name ?? ""),
    handle: typeof category.handle === "string" ? category.handle : null,
    parent_category_id:
      typeof category.parent_category_id === "string" ? category.parent_category_id : null,
    rank: typeof category.rank === "number" ? category.rank : null,
  }));
  res.json({ categories: categoryReferenceTree(rows) });
}
