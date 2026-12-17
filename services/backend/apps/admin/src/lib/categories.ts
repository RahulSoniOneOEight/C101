import type { QueryClient } from "@tanstack/react-query";
import { backendBaseUrl } from "./client";
import type {
  AdminCategoryNode,
  CategoryNode,
  CategoryReorderMove,
} from "../../../../packages/api/src/lib/category-admin";

export {
  adminCategoryTree,
  adminRowsFromTree,
  buildCategoryReorderMoves,
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_HANDLE_MAX,
  CATEGORY_HANDLE_PATTERN,
  CATEGORY_NAME_MAX,
  categoryConflict,
  categoryHandle,
  categoryPathLabel,
  conflictToIssue,
  findCategoryConflicts,
  flattenCategories,
  nextCategoryRank,
  normalizeCategoryKey,
  normalizeCategoryName,
  planCategoryReorder,
  ROOT_PARENT,
  sortSiblings,
  validateCategoryForm,
  validateCategoryName,
  validateCategoryDescription,
  validateCategoryHandle,
} from "../../../../packages/api/src/lib/category-admin";

export type { AdminCategoryNode, CategoryIssue, CategoryNode, CategoryReorderMove, FlatCategory } from "../../../../packages/api/src/lib/category-admin";

export type AdminCategoryTreeResponse = {
  categories: AdminCategoryNode[];
  total: number;
  truncated?: boolean;
};

export type CategoryAuditItem = {
  id: number | string;
  at: string;
  category_id: string;
  category_name: string | null;
  action: "created" | "updated" | "deleted" | "reordered" | "bulk_updated";
  actor_id: string | null;
  actor_email: string | null;
  summary: string;
  detail: unknown;
};

export const categoryTreeKey = ["buildkart", "categories", "tree"] as const;
export const categoryAuditKey = (categoryId: string) =>
  ["buildkart", "categories", "audit", categoryId] as const;

/** Error carrying the structured conflict fields returned by the category middleware. */
export class CategoryApiError extends Error {
  status: number;
  code: string | null;
  field: string | null;
  existingCategoryId: string | null;
  existingCategoryName: string | null;

  constructor(status: number, payload: Record<string, unknown> | null) {
    const message =
      (typeof payload?.message === "string" && payload.message) ||
      (typeof (payload?.error as { message?: unknown } | undefined)?.message === "string"
        ? String((payload?.error as { message?: unknown }).message)
        : "") ||
      `The request could not be completed (HTTP ${status}).`;
    super(message);
    this.name = "CategoryApiError";
    this.status = status;
    this.code = typeof payload?.code === "string" ? payload.code : null;
    this.field = typeof payload?.field === "string" ? payload.field : null;
    this.existingCategoryId =
      typeof payload?.existing_category_id === "string" ? payload.existing_category_id : null;
    this.existingCategoryName =
      typeof payload?.existing_category_name === "string" ? payload.existing_category_name : null;
  }
}

async function categoryRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${backendBaseUrl}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new CategoryApiError(
      response.status,
      payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null,
    );
  }
  return payload as T;
}

export function fetchCategoryTree(): Promise<AdminCategoryTreeResponse> {
  return categoryRequest<AdminCategoryTreeResponse>("/admin/buildkart/categories/tree", {
    method: "GET",
    cache: "no-store",
  });
}

export function createCategoryRequest(payload: Record<string, unknown>): Promise<{
  product_category: { id: string; name?: string };
}> {
  return categoryRequest("/admin/product-categories", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateCategoryRequest(
  id: string,
  payload: Record<string, unknown>,
): Promise<{ product_category: { id: string; name?: string } }> {
  return categoryRequest(`/admin/product-categories/${encodeURIComponent(id)}`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteCategoryRequest(id: string): Promise<{ id: string; deleted: boolean }> {
  return categoryRequest(`/admin/product-categories/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function reorderCategoriesRequest(moves: CategoryReorderMove[]): Promise<{
  updated: number;
  categories: AdminCategoryNode[];
}> {
  return categoryRequest("/admin/buildkart/categories/reorder", {
    method: "POST",
    body: JSON.stringify({ moves }),
  });
}

export function fetchCategoryAudit(
  categoryId: string,
  limit = 15,
): Promise<{ items: CategoryAuditItem[] }> {
  const params = new URLSearchParams({ category_id: categoryId, limit: String(limit) });
  return categoryRequest(`/admin/buildkart/categories/audit?${params.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
}

/** Product count for the delete impact preview; null when the count cannot be read. */
export async function fetchCategoryProductCount(categoryId: string): Promise<number | null> {
  try {
    const result = await categoryRequest<{ count?: number }>(
      `/admin/products?category_id=${encodeURIComponent(categoryId)}&limit=1&fields=id`,
      { method: "GET", cache: "no-store" },
    );
    return typeof result.count === "number" ? result.count : null;
  } catch {
    return null;
  }
}

/** Cancels/invalidates every query that reads the category tree or pickers. */
export function invalidateCategoryQueries(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["buildkart", "categories"] }),
    queryClient.invalidateQueries({ queryKey: ["buildkart", "category-create-tree"] }),
    queryClient.invalidateQueries({ queryKey: ["buildkart", "commerce-categories"] }),
    queryClient.invalidateQueries({ queryKey: ["categories"] }),
  ]);
}

/** Flat list of every node in an admin tree (roots + direct children). */
export function adminTreeNodes(tree: AdminCategoryNode[]): AdminCategoryNode[] {
  return tree.flatMap((root) => [root, ...(root.category_children ?? [])]);
}

/** Finds a node by id in an admin tree. */
export function findAdminCategory(
  tree: AdminCategoryNode[],
  id: string,
): { category: AdminCategoryNode; parent: AdminCategoryNode | null } | null {
  for (const root of tree) {
    if (root.id === id) return { category: root, parent: null };
    for (const child of root.category_children ?? []) {
      if (child.id === id) return { category: child, parent: root };
    }
  }
  return null;
}

/** Converts the admin tree to root nodes compatible with the shared validation helpers. */
export function treeAsRoots(tree: AdminCategoryNode[]): CategoryNode[] {
  return tree as unknown as CategoryNode[];
}
