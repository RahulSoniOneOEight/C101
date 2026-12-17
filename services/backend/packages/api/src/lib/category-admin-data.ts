import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { FlatCategory } from "./category-admin";

type ResolvableScope = {
  resolve: (key: string | symbol) => unknown;
};

type QueryGraph = {
  graph: (input: {
    entity: string;
    fields: string[];
    filters?: Record<string, unknown>;
    pagination?: { take: number; skip: number };
  }) => Promise<{ data: Array<Record<string, unknown>>; metadata?: { count?: number } }>;
};

const CATEGORY_ROW_FIELDS = [
  "id",
  "name",
  "handle",
  "description",
  "parent_category_id",
  "rank",
  "is_active",
  "is_internal",
];

const PAGE_SIZE = 1000;
const MAX_ROWS = 50_000;

export function mapCategoryRow(row: Record<string, unknown>): FlatCategory {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    handle: String(row.handle ?? ""),
    description: typeof row.description === "string" ? row.description : "",
    parent_category_id:
      typeof row.parent_category_id === "string" && row.parent_category_id
        ? row.parent_category_id
        : null,
    rank: typeof row.rank === "number" && Number.isFinite(row.rank) ? row.rank : 0,
    is_active: row.is_active !== false,
    is_internal: row.is_internal === true,
  };
}

/** Loads every live product category (paginated) for validation and tree screens. */
export async function loadCategoryRows(scope: ResolvableScope): Promise<FlatCategory[]> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY) as QueryGraph;
  const rows: FlatCategory[] = [];
  let skip = 0;
  while (rows.length < MAX_ROWS) {
    const { data } = await query.graph({
      entity: "product_category",
      fields: CATEGORY_ROW_FIELDS,
      pagination: { take: PAGE_SIZE, skip },
    });
    const page = Array.isArray(data) ? data : [];
    for (const item of page) rows.push(mapCategoryRow(item));
    if (page.length < PAGE_SIZE) break;
    skip += PAGE_SIZE;
  }
  return rows;
}
