import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { FlatCategory } from "./category-admin";

type ResolvableScope = {
  resolve: (key: string | symbol) => unknown;
};

type KnexRaw = {
  raw: (sql: string, bindings?: unknown[]) => Promise<unknown>;
};

type KnexTransactional = {
  transaction: <T>(handler: (trx: KnexRaw) => Promise<T>) => Promise<T>;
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

/**
 * Keeps the materialized path (`mpath`) aligned with the two-level tree.
 *
 * Medusa's ProductCategory repository writes an empty `mpath` when a subcategory is moved
 * to the top level, and children created under such a root inherit the broken prefix.
 * A root's path is always its own id; a subcategory's path is `<parent id>.<id>`. The
 * UPDATE is a no-op when the path is already correct and never throws into the request.
 */
export async function normalizeCategoryPath(
  scope: ResolvableScope,
  categoryId: string,
): Promise<void> {
  if (!categoryId) return;
  try {
    const db = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as KnexRaw;
    await db.raw(
      `UPDATE product_category AS child
          SET mpath = CASE
                WHEN child.parent_category_id IS NULL THEN child.id
                ELSE child.parent_category_id || '.' || child.id
              END,
              updated_at = now()
        WHERE child.id = ?
          AND child.deleted_at IS NULL
          AND child.mpath IS DISTINCT FROM CASE
                WHEN child.parent_category_id IS NULL THEN child.id
                ELSE child.parent_category_id || '.' || child.id
              END`,
      [categoryId],
    );
  } catch (error) {
    console.error("[category-path] normalize failed:", (error as Error).message);
  }
}

/**
 * Applies an already validated ranking/hierarchy plan as one database transaction.
 *
 * Medusa's ProductCategory repository treats `rank` as a move-to-position command and
 * shifts the other siblings on every single-row update. Sending a whole batch of final
 * positions through `upsertProductCategories()` therefore applies each move against the
 * shifted sibling list, corrupting the target order (and even producing negative ranks).
 * Writing the finalized positions in one transaction keeps the save all-or-nothing and
 * exact. Because the shared planner only allows two levels, a moved category's path is
 * either its own id (top level) or `<parent id>.<id>` (subcategory).
 */
export async function applyCategoryReorder(
  scope: ResolvableScope,
  updates: Array<{ id: string; parent_category_id: string | null; rank: number }>,
): Promise<void> {
  if (!updates.length) return;
  const db = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as KnexTransactional;
  await db.transaction(async (trx) => {
    for (const move of updates) {
      const mpath = move.parent_category_id
        ? `${move.parent_category_id}.${move.id}`
        : move.id;
      await trx.raw(
        `UPDATE product_category
            SET parent_category_id = ?,
                rank = ?,
                mpath = ?,
                updated_at = now()
          WHERE id = ?
            AND deleted_at IS NULL`,
        [move.parent_category_id, move.rank, mpath, move.id],
      );
    }
  });
}
