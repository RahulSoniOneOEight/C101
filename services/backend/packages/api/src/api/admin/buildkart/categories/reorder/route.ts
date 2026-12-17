import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  adminCategoryTree,
  planCategoryReorder,
  type CategoryIssue,
} from "../../../../../lib/category-admin";
import { loadCategoryRows } from "../../../../../lib/category-admin-data";
import { recordCategoryAudit } from "../../../../../lib/category-audit";

type ProductCategoryService = {
  upsertProductCategories: (
    data: Array<{ id: string; parent_category_id: string | null; rank: number }>,
  ) => Promise<unknown>;
};

function sendIssue(res: MedusaResponse, issue: CategoryIssue): void {
  res.status(issue.status).json({
    type: issue.code,
    code: issue.code,
    message: issue.message,
    ...(issue.field ? { field: issue.field } : {}),
  } as never);
}

/**
 * Saves a ranking/hierarchy edit as one validated batch. The whole tree is checked
 * before any change is written: two levels only, no self/descendant parents, unique
 * positions within each sibling group. The updates then go through one Product module
 * service call (instead of a sequence of per-drag requests), so a failure does not
 * leave the first moves committed.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as {
    moves?: unknown;
  };
  const before = await loadCategoryRows(req.scope);
  const plan = planCategoryReorder(before, body.moves);
  if (!plan.ok) {
    sendIssue(res, plan.issue);
    return;
  }
  if (plan.updates.length === 0) {
    res.json({ updated: 0, categories: adminCategoryTree(before) } as never);
    return;
  }

  const productService = req.scope.resolve("product") as ProductCategoryService;
  await productService.upsertProductCategories(
    plan.updates.map((move) => ({
      id: move.id,
      parent_category_id: move.parent_category_id,
      rank: move.rank,
    })),
  );

  const after = await loadCategoryRows(req.scope);
  const beforeById = new Map(before.map((row) => [row.id, row] as const));
  const nameById = new Map(before.map((row) => [row.id, row.name] as const));
  const actorId = req.auth_context?.actor_id ? String(req.auth_context.actor_id) : null;
  await recordCategoryAudit(
    req.scope,
    plan.updates.map((move) => {
      const previous = beforeById.get(move.id);
      const name = previous?.name ?? move.id;
      const parentName = move.parent_category_id
        ? nameById.get(move.parent_category_id) ?? move.parent_category_id
        : null;
      const moved = previous && (previous.parent_category_id ?? null) !== move.parent_category_id;
      const summary = moved
        ? parentName
          ? `Moved “${name}” under “${parentName}” at position ${move.rank + 1}`
          : `Moved “${name}” to top level at position ${move.rank + 1}`
        : `Moved “${name}” to position ${move.rank + 1}${parentName ? ` under “${parentName}”` : ""}`;
      return {
        categoryId: move.id,
        categoryName: name,
        action: "reordered" as const,
        actorId,
        summary,
        detail: {
          before: previous
            ? { parent_category_id: previous.parent_category_id, rank: previous.rank }
            : null,
          after: { parent_category_id: move.parent_category_id, rank: move.rank },
          batch_size: plan.updates.length,
        },
      };
    }),
  );

  res.json({ updated: plan.updates.length, categories: adminCategoryTree(after) } as never);
}
