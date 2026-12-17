/**
 * Shared category rules for the API and the ops console.
 *
 * The storefront renders two levels only: a top-level category (aisle) and its direct
 * subcategories. This module is the single source of truth for name/handle/description
 * validation, duplicate detection, hierarchy checks and the atomic reorder plan. It is
 * imported by the Medusa API (middleware + routes) and by the admin app at build time,
 * so it must stay free of server or DOM imports.
 */

export type CategoryNode = {
  id: string;
  name: string;
  handle: string | null;
  description?: string | null;
  parent_category_id?: string | null;
  rank?: number | null;
  is_active?: boolean | null;
  is_internal?: boolean | null;
  category_children?: CategoryNode[] | null;
};

export type FlatCategory = {
  id: string;
  name: string;
  handle: string;
  description: string;
  parent_category_id: string | null;
  rank: number;
  is_active: boolean;
  is_internal: boolean;
};

export type AdminCategoryNode = {
  id: string;
  name: string;
  handle: string;
  description: string;
  parent_category_id: string | null;
  rank: number;
  is_active: boolean;
  is_internal: boolean;
  category_children: AdminCategoryNode[];
};

export const CATEGORY_NAME_MAX = 120;
export const CATEGORY_HANDLE_MAX = 120;
export const CATEGORY_DESCRIPTION_MAX = 2000;
export const CATEGORY_HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Storefront aisles are two levels deep: roots (0) and direct children (1). */
export const CATEGORY_MAX_DEPTH = 1;

export type CategoryConflict = {
  field: "name" | "handle";
  id: string;
  name: string;
  handle: string | null;
  parentId: string | null;
  message: string;
};

export type CategoryConflictResult = {
  name?: CategoryConflict;
  handle?: CategoryConflict;
};

export type CategoryIssue = {
  status: 400 | 404 | 409;
  code: string;
  field?: "name" | "handle" | "description" | "parent_category_id";
  message: string;
  conflict?: {
    id: string;
    name: string;
    handle: string | null;
    field: "name" | "handle";
  };
};

export const ROOT_PARENT = "root";

export function categoryHandle(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function normalizeCategoryName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function normalizeCategoryKey(name: string): string {
  return normalizeCategoryName(name).toLocaleLowerCase();
}

export function normalizeHandleKey(handle: string): string {
  return handle.trim().toLocaleLowerCase();
}

export function flattenCategories(roots: CategoryNode[]): CategoryNode[] {
  const seen = new Set<string>();
  const out: CategoryNode[] = [];
  const walk = (nodes: CategoryNode[] | null | undefined) => {
    for (const node of nodes ?? []) {
      if (!node || seen.has(node.id)) continue;
      seen.add(node.id);
      out.push(node);
      walk(node.category_children);
    }
  };
  walk(roots);
  return out;
}

/** Ranked siblings: rank ascending, then name, then id so equal ranks stay deterministic. */
export function sortSiblings<T extends { rank?: number | null; name: string; id: string }>(
  siblings: T[],
): T[] {
  return [...siblings].sort((left, right) => {
    const rank = (left.rank ?? 0) - (right.rank ?? 0);
    if (rank !== 0) return rank;
    const name = left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
    if (name !== 0) return name;
    return left.id.localeCompare(right.id);
  });
}

/** Parent category is chosen explicitly; new categories append after current siblings. */
export function nextCategoryRank(siblings: Array<{ rank?: number | null }>): number {
  const ranks = siblings
    .map((category) => category.rank)
    .filter((rank): rank is number => typeof rank === "number" && Number.isFinite(rank));
  return ranks.length ? Math.max(...ranks) + 1 : 0;
}

export function validateCategoryName(raw: unknown): { value: string; error: string | null } {
  const value = normalizeCategoryName(String(raw ?? ""));
  if (!value) return { value, error: "Enter a category name." };
  if (value.length > CATEGORY_NAME_MAX) {
    return {
      value,
      error: `Keep the name to ${CATEGORY_NAME_MAX} characters or fewer.`,
    };
  }
  return { value, error: null };
}

export function validateCategoryHandle(
  raw: unknown,
  options: { originalHandle?: string | null } = {},
): { value: string; error: string | null } {
  const value = String(raw ?? "").trim();
  const original = typeof options.originalHandle === "string" ? options.originalHandle.trim() : "";
  if (!value) return { value, error: "Enter a URL handle." };
  if (value.length > CATEGORY_HANDLE_MAX) {
    return {
      value,
      error: `Keep the URL handle to ${CATEGORY_HANDLE_MAX} characters or fewer.`,
    };
  }
  // Existing categories may carry legacy handles such as `seeds-&-fertilizers`. Keep them
  // editable when unchanged; new or changed handles must be lowercase slug words.
  if (original && value === original) return { value, error: null };
  if (!CATEGORY_HANDLE_PATTERN.test(value)) {
    return {
      value,
      error: "Use lowercase letters, numbers and single hyphens (for example, power-tools).",
    };
  }
  return { value, error: null };
}

export function validateCategoryDescription(raw: unknown): { value: string; error: string | null } {
  const value = String(raw ?? "").trim();
  if (value.length > CATEGORY_DESCRIPTION_MAX) {
    return {
      value,
      error: `Keep the description to ${CATEGORY_DESCRIPTION_MAX} characters or fewer.`,
    };
  }
  return { value, error: null };
}

/**
 * Finds an existing category that collides with the proposed name/handle.
 * - Names only need to be unique among siblings (same parent).
 * - Handles are part of the URL contract and must be unique across the whole tree.
 * `excludeId` lets the edit form ignore the category being edited.
 */
export function findCategoryConflicts(
  roots: CategoryNode[],
  args: {
    parentId: string | null;
    name: string;
    handle: string;
    excludeId?: string | null;
  },
): CategoryConflictResult {
  const all = flattenCategories(roots).filter((category) => category.id !== args.excludeId);
  const nameKey = normalizeCategoryKey(args.name);
  const handleKey = normalizeHandleKey(args.handle);
  const result: CategoryConflictResult = {};
  if (nameKey) {
    const sibling = all.find(
      (category) =>
        (category.parent_category_id ?? null) === (args.parentId ?? null) &&
        normalizeCategoryKey(category.name) === nameKey,
    );
    if (sibling) {
      result.name = {
        field: "name",
        id: sibling.id,
        name: sibling.name,
        handle: sibling.handle,
        parentId: sibling.parent_category_id ?? null,
        message: `A category named “${sibling.name}” already exists under this parent.`,
      };
    }
  }
  if (handleKey) {
    const owner = all.find(
      (category) => normalizeHandleKey(category.handle ?? "") === handleKey,
    );
    if (owner) {
      result.handle = {
        field: "handle",
        id: owner.id,
        name: owner.name,
        handle: owner.handle,
        parentId: owner.parent_category_id ?? null,
        message: `The URL handle “${owner.handle}” is already used by “${owner.name}”.`,
      };
    }
  }
  return result;
}

/** Back-compat helper: returns the highest-priority conflict (name before handle). */
export function categoryConflict(
  roots: CategoryNode[],
  parentId: string | null,
  name: string,
  handle: string,
  options: { excludeId?: string | null } = {},
): CategoryConflict | null {
  const conflicts = findCategoryConflicts(roots, {
    parentId,
    name,
    handle,
    excludeId: options.excludeId,
  });
  return conflicts.name ?? conflicts.handle ?? null;
}

export function conflictToIssue(conflict: CategoryConflict): CategoryIssue {
  return {
    status: 409,
    code: "category_conflict",
    field: conflict.field,
    message: conflict.message,
    conflict: {
      id: conflict.id,
      name: conflict.name,
      handle: conflict.handle,
      field: conflict.field,
    },
  };
}

function findNode(roots: CategoryNode[], id: string): CategoryNode | null {
  return flattenCategories(roots).find((category) => category.id === id) ?? null;
}

function hasChildren(roots: CategoryNode[], id: string): boolean {
  return flattenCategories(roots).some((category) => (category.parent_category_id ?? null) === id);
}

function normalizeParentId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const value = String(raw).trim();
  return value && value !== ROOT_PARENT ? value : null;
}

function rankValue(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

export type CategoryCreateInput = {
  name: string;
  handle: string;
  description: string;
  parent_category_id: string | null;
  rank: number;
  is_active?: boolean;
  is_internal?: boolean;
};

export type CategoryUpdateInput = {
  name: string;
  handle: string;
  description: string;
  parent_category_id?: string | null;
  rank?: number;
  is_active?: boolean;
  is_internal?: boolean;
};

export type WriteResult<T> =
  | { ok: true; normalized: T }
  | { ok: false; issue: CategoryIssue };

/**
 * Validates and normalizes a create payload. The append rank is always computed from the
 * current siblings so two open forms cannot claim the same position.
 */
export function validateCategoryCreate(
  body: Record<string, unknown>,
  roots: CategoryNode[],
): WriteResult<CategoryCreateInput> {
  const name = validateCategoryName(body.name);
  if (name.error) {
    return { ok: false, issue: { status: 400, code: "invalid_name", field: "name", message: name.error } };
  }
  const handle = validateCategoryHandle(body.handle, { originalHandle: null });
  if (handle.error) {
    return {
      ok: false,
      issue: { status: 400, code: "invalid_handle", field: "handle", message: handle.error },
    };
  }
  const description = validateCategoryDescription(body.description);
  if (description.error) {
    return {
      ok: false,
      issue: { status: 400, code: "invalid_description", field: "description", message: description.error },
    };
  }
  const parentId = normalizeParentId(body.parent_category_id);
  if (parentId) {
    const parent = findNode(roots, parentId);
    if (!parent) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_parent_missing",
          field: "parent_category_id",
          message: "The selected parent category no longer exists. Choose another top-level category or save as a top-level category.",
        },
      };
    }
    if (parent.parent_category_id) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_hierarchy",
          field: "parent_category_id",
          message: "Only top-level categories can be parents. Categories have two levels.",
        },
      };
    }
  }
  const conflicts = findCategoryConflicts(roots, {
    parentId,
    name: name.value,
    handle: handle.value,
  });
  const conflict = conflicts.name ?? conflicts.handle;
  if (conflict) return { ok: false, issue: conflictToIssue(conflict) };

  const siblings = flattenCategories(roots).filter(
    (category) => (category.parent_category_id ?? null) === parentId,
  );
  const normalized: CategoryCreateInput = {
    name: name.value,
    handle: handle.value,
    description: description.value,
    parent_category_id: parentId,
    rank: nextCategoryRank(siblings),
  };
  if (typeof body.is_active === "boolean") normalized.is_active = body.is_active;
  if (typeof body.is_internal === "boolean") normalized.is_internal = body.is_internal;
  return { ok: true, normalized };
}

/**
 * Validates and normalizes an update payload. Changing the parent is explicitly allowed
 * only when it keeps the tree at two levels: the target must be a top-level category and
 * the moved category must not have children of its own.
 */
export function validateCategoryUpdate(
  body: Record<string, unknown>,
  roots: CategoryNode[],
  existingId: string,
): WriteResult<CategoryUpdateInput> {
  const existing = findNode(roots, existingId);
  if (!existing) {
    return {
      ok: false,
      issue: { status: 404, code: "category_not_found", message: "Category not found." },
    };
  }
  const name = validateCategoryName(body.name !== undefined ? body.name : existing.name);
  if (name.error) {
    return { ok: false, issue: { status: 400, code: "invalid_name", field: "name", message: name.error } };
  }
  const handle = validateCategoryHandle(
    body.handle !== undefined ? body.handle : existing.handle,
    { originalHandle: existing.handle },
  );
  if (handle.error) {
    return {
      ok: false,
      issue: { status: 400, code: "invalid_handle", field: "handle", message: handle.error },
    };
  }
  const description = validateCategoryDescription(
    body.description !== undefined ? body.description : existing.description ?? "",
  );
  if (description.error) {
    return {
      ok: false,
      issue: { status: 400, code: "invalid_description", field: "description", message: description.error },
    };
  }

  const parentProvided = Object.prototype.hasOwnProperty.call(body, "parent_category_id");
  let parentId = existing.parent_category_id ?? null;
  let parentChanged = false;
  if (parentProvided) {
    const target = normalizeParentId(body.parent_category_id);
    parentChanged = target !== parentId;
    parentId = target;
  }
  if (parentId) {
    if (parentId === existingId) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_hierarchy",
          field: "parent_category_id",
          message: "A category cannot be its own parent.",
        },
      };
    }
    const parent = findNode(roots, parentId);
    if (!parent) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_parent_missing",
          field: "parent_category_id",
          message: "The selected parent category no longer exists. Choose another top-level category or save as a top-level category.",
        },
      };
    }
    if (parent.parent_category_id) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_hierarchy",
          field: "parent_category_id",
          message: "Only top-level categories can be parents. Categories have two levels.",
        },
      };
    }
    if (hasChildren(roots, existingId)) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_has_children",
          field: "parent_category_id",
          message: `“${existing.name}” has subcategories. Move its subcategories first; categories have two levels.`,
        },
      };
    }
  }

  const conflicts = findCategoryConflicts(roots, {
    parentId,
    name: name.value,
    handle: handle.value,
    excludeId: existingId,
  });
  const conflict = conflicts.name ?? conflicts.handle;
  if (conflict) return { ok: false, issue: conflictToIssue(conflict) };

  const normalized: CategoryUpdateInput = {
    name: name.value,
    handle: handle.value,
    description: description.value,
  };
  if (parentProvided) {
    normalized.parent_category_id = parentId;
    if (parentChanged) {
      const targetSiblings = flattenCategories(roots).filter(
        (category) =>
          category.id !== existingId && (category.parent_category_id ?? null) === parentId,
      );
      normalized.rank = nextCategoryRank(targetSiblings);
    } else {
      const requestedRank = rankValue(body.rank);
      if (requestedRank !== null) normalized.rank = requestedRank;
    }
  } else {
    const requestedRank = rankValue(body.rank);
    if (requestedRank !== null) normalized.rank = requestedRank;
  }
  if (typeof body.is_active === "boolean") normalized.is_active = body.is_active;
  if (typeof body.is_internal === "boolean") normalized.is_internal = body.is_internal;
  return { ok: true, normalized };
}

export type CategoryReorderMove = {
  id: string;
  parent_category_id: string | null;
  rank: number;
};

export type ReorderResult =
  | { ok: true; updates: CategoryReorderMove[] }
  | { ok: false; issue: CategoryIssue };

/**
 * Validates a full reorder plan against a snapshot of the tree before anything is saved.
 * The plan is rejected as a whole if it would create a third level, a self/descendant
 * parent, a missing parent, duplicate ranks within a sibling group or an unknown category.
 */
export function planCategoryReorder(rows: FlatCategory[], rawMoves: unknown): ReorderResult {
  if (!Array.isArray(rawMoves) || rawMoves.length === 0) {
    return {
      ok: false,
      issue: { status: 400, code: "category_reorder_empty", message: "There are no changes to save." },
    };
  }
  const byId = new Map(rows.map((row) => [row.id, row] as const));
  const seen = new Set<string>();
  const moves: CategoryReorderMove[] = [];
  for (const raw of rawMoves) {
    if (!raw || typeof raw !== "object") {
      return {
        ok: false,
        issue: { status: 400, code: "invalid_reorder", message: "Each move needs a category id, parent and position." },
      };
    }
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id || !byId.has(id)) {
      return {
        ok: false,
        issue: { status: 400, code: "category_not_found", message: "One of the categories being moved no longer exists. Reload and try again." },
      };
    }
    if (seen.has(id)) {
      return {
        ok: false,
        issue: { status: 400, code: "duplicate_move", message: "The same category is listed more than once." },
      };
    }
    seen.add(id);
    const parentRaw = record.parent_category_id;
    const parentId =
      parentRaw === null || parentRaw === undefined || parentRaw === ROOT_PARENT || parentRaw === ""
        ? null
        : String(parentRaw).trim();
    if (parentId !== null && !byId.has(parentId)) {
      return {
        ok: false,
        issue: { status: 400, code: "category_parent_missing", message: "A target parent category no longer exists. Reload and try again." },
      };
    }
    const rank = rankValue(record.rank);
    if (rank === null) {
      return {
        ok: false,
        issue: { status: 400, code: "invalid_rank", message: "Every moved category needs a whole-number position." },
      };
    }
    moves.push({ id, parent_category_id: parentId, rank });
  }

  // Apply the moves to a snapshot and validate the resulting whole tree.
  const parentOf = new Map<string, string | null>(
    rows.map((row) => [row.id, row.parent_category_id ?? null] as const),
  );
  const rankOf = new Map<string, number>(rows.map((row) => [row.id, row.rank ?? 0] as const));
  for (const move of moves) {
    if (move.parent_category_id === move.id) {
      return {
        ok: false,
        issue: { status: 400, code: "category_hierarchy", message: "A category cannot be its own parent." },
      };
    }
    parentOf.set(move.id, move.parent_category_id);
    rankOf.set(move.id, move.rank);
  }
  for (const row of rows) {
    const parentId = parentOf.get(row.id) ?? null;
    if (parentId === null) continue;
    const parent = byId.get(parentId);
    if (!parent) {
      return {
        ok: false,
        issue: { status: 400, code: "category_parent_missing", message: "A target parent category no longer exists. Reload and try again." },
      };
    }
    const grandParentId = parentOf.get(parentId) ?? null;
    if (grandParentId !== null) {
      return {
        ok: false,
        issue: {
          status: 400,
          code: "category_hierarchy",
          message: "Categories have two levels. A subcategory cannot be moved under another subcategory.",
        },
      };
    }
  }
  // Unique positions inside each sibling group.
  const groupRanks = new Map<string, Map<number, string>>();
  for (const row of rows) {
    const parentId = parentOf.get(row.id) ?? null;
    const rank = rankOf.get(row.id) ?? 0;
    const key = parentId ?? ROOT_PARENT;
    const group = groupRanks.get(key) ?? new Map<number, string>();
    const owner = group.get(rank);
    if (owner && owner !== row.id) {
      return {
        ok: false,
        issue: {
          status: 409,
          code: "category_rank_conflict",
          message: "Two categories would share the same position. Reload the tree and try again.",
        },
      };
    }
    group.set(rank, row.id);
    groupRanks.set(key, group);
  }

  const updates = moves.filter((move) => {
    const before = byId.get(move.id)!;
    return (before.parent_category_id ?? null) !== move.parent_category_id || (before.rank ?? 0) !== move.rank;
  });
  return { ok: true, updates };
}

/** Flat rows → ranked two-level tree for the admin screens. */
export function adminCategoryTree(rows: FlatCategory[]): AdminCategoryNode[] {
  const roots = rows.filter((row) => !row.parent_category_id);
  const childrenOf = (parentId: string) =>
    rows.filter((row) => row.parent_category_id === parentId);
  return sortSiblings(roots).map((root) => ({
    ...root,
    parent_category_id: null,
    category_children: sortSiblings(childrenOf(root.id)).map((child) => ({
      ...child,
      parent_category_id: root.id,
      category_children: [],
    })),
  }));
}

export type CategoryEditPayload = {
  name: string;
  handle: string;
  description: string;
  is_active: boolean;
  is_internal: boolean;
  parent_category_id?: string | null;
  rank?: number;
};

/** Field-level validation for the admin create/edit forms. */
export function validateCategoryForm(input: {
  name: string;
  handle: string;
  description: string;
  originalHandle?: string | null;
}): { errors: { name?: string; handle?: string; description?: string }; values: { name: string; handle: string; description: string } } {
  const errors: { name?: string; handle?: string; description?: string } = {};
  const name = validateCategoryName(input.name);
  if (name.error) errors.name = name.error;
  const handle = validateCategoryHandle(input.handle, { originalHandle: input.originalHandle });
  if (handle.error) errors.handle = handle.error;
  const description = validateCategoryDescription(input.description);
  if (description.error) errors.description = description.error;
  return {
    errors,
    values: { name: name.value, handle: handle.value, description: description.value },
  };
}

export function categoryPathLabel(
  roots: CategoryNode[],
  category: { id: string; parent_category_id?: string | null },
): string {
  if (!category.parent_category_id) return "Top level";
  const parent = findNode(roots, category.parent_category_id);
  return parent ? parent.name : "Unknown parent";
}

function organizerPositions(
  tree: AdminCategoryNode[],
): Map<string, { parentId: string | null; rank: number }> {
  const map = new Map<string, { parentId: string | null; rank: number }>();
  tree.forEach((root, rootIndex) => {
    map.set(root.id, { parentId: null, rank: rootIndex });
    (root.category_children ?? []).forEach((child, childIndex) => {
      map.set(child.id, { parentId: root.id, rank: childIndex });
    });
  });
  return map;
}

/**
 * Compares the working two-level tree with the saved tree and returns only the categories
 * whose parent or position changed. Ranks come from array order, so a swap emits both
 * siblings and the API can validate/save the whole plan as one batch.
 */
export function buildCategoryReorderMoves(
  baseline: AdminCategoryNode[],
  working: AdminCategoryNode[],
): CategoryReorderMove[] {
  const before = organizerPositions(baseline);
  const moves: CategoryReorderMove[] = [];
  working.forEach((root, rootIndex) => {
    const rootBefore = before.get(root.id);
    if (!rootBefore || rootBefore.parentId !== null || rootBefore.rank !== rootIndex) {
      moves.push({ id: root.id, parent_category_id: null, rank: rootIndex });
    }
    (root.category_children ?? []).forEach((child, childIndex) => {
      const childBefore = before.get(child.id);
      if (!childBefore || childBefore.parentId !== root.id || childBefore.rank !== childIndex) {
        moves.push({ id: child.id, parent_category_id: root.id, rank: childIndex });
      }
    });
  });
  return moves;
}

export function adminRowsFromTree(roots: AdminCategoryNode[]): FlatCategory[] {
  const out: FlatCategory[] = [];
  for (const root of roots) {
    const { category_children, ...rest } = root;
    out.push({ ...rest, parent_category_id: null });
    for (const child of category_children ?? []) {
      const { category_children: _ignored, ...childRest } = child;
      out.push({ ...childRest, parent_category_id: root.id });
    }
  }
  return out;
}
