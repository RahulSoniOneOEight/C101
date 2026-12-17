// @ts-nocheck — run with `bun test`; bun-types are not part of the API tsconfig.
import { describe, expect, test } from "bun:test";
import {
  adminCategoryTree,
  categoryConflict,
  categoryHandle,
  findCategoryConflicts,
  flattenCategories,
  nextCategoryRank,
  planCategoryReorder,
  validateCategoryCreate,
  validateCategoryForm,
  validateCategoryHandle,
  validateCategoryName,
  validateCategoryUpdate,
  type CategoryNode,
  type FlatCategory,
} from "../category-admin";

const roots: CategoryNode[] = [
  {
    id: "building",
    name: "Building Materials",
    handle: "building-materials",
    description: "Cement, roofing and structural supplies",
    parent_category_id: null,
    rank: 0,
    is_active: true,
    is_internal: false,
    category_children: [
      { id: "cement", name: "Cement", handle: "cement", parent_category_id: "building", rank: 0 },
      { id: "roofing", name: "Roofing Sheets", handle: "roofing-sheets", parent_category_id: "building", rank: 1 },
    ],
  },
  {
    id: "pumps",
    name: "Water Pumps & Motors",
    handle: "water-pumps-&-motors",
    description: "",
    parent_category_id: null,
    rank: 1,
    category_children: [],
  },
  {
    id: "seeds",
    name: "Seeds & Fertilizers",
    handle: "seeds-&-fertilizers",
    parent_category_id: null,
    rank: 2,
    category_children: [],
  },
];

const flatRows: FlatCategory[] = [
  { id: "building", name: "Building Materials", handle: "building-materials", description: "", parent_category_id: null, rank: 0, is_active: true, is_internal: false },
  { id: "pumps", name: "Water Pumps & Motors", handle: "water-pumps-&-motors", description: "", parent_category_id: null, rank: 1, is_active: true, is_internal: false },
  { id: "seeds", name: "Seeds & Fertilizers", handle: "seeds-&-fertilizers", description: "", parent_category_id: null, rank: 2, is_active: true, is_internal: false },
  { id: "cement", name: "Cement", handle: "cement", description: "", parent_category_id: "building", rank: 0, is_active: true, is_internal: false },
  { id: "roofing", name: "Roofing Sheets", handle: "roofing-sheets", description: "", parent_category_id: "building", rank: 1, is_active: true, is_internal: false },
  { id: "tiling", name: "Tiling", handle: "tiling", description: "", parent_category_id: "building", rank: 2, is_active: true, is_internal: false },
];

describe("category admin shared validation", () => {
  test("suggests slug handles", () => {
    expect(categoryHandle("Plywood & Boards")).toBe("plywood-and-boards");
    expect(categoryHandle("  Tiling & Flooring ")).toBe("tiling-and-flooring");
    expect(categoryHandle("Safety  Belts")).toBe("safety-belts");
  });

  test("name validation trims, collapses spaces and caps length", () => {
    expect(validateCategoryName("  Safety   Belts ")).toEqual({ value: "Safety Belts", error: null });
    expect(validateCategoryName("   ").error).toBe("Enter a category name.");
    expect(validateCategoryName("A".repeat(121)).error).toContain("120 characters");
  });

  test("handle validation rejects bad input but preserves legacy handles", () => {
    expect(validateCategoryHandle("power-tools")).toEqual({ value: "power-tools", error: null });
    expect(validateCategoryHandle("Bad Handle!").error).toContain("lowercase letters");
    expect(validateCategoryHandle("")).toEqual({ value: "", error: "Enter a URL handle." });
    // Existing legacy handles stay valid when unchanged…
    expect(validateCategoryHandle("seeds-&-fertilizers", { originalHandle: "seeds-&-fertilizers" }).error).toBeNull();
    // …but a changed handle must follow the slug rules.
    expect(validateCategoryHandle("new-&-bad", { originalHandle: "seeds-&-fertilizers" }).error).not.toBeNull();
    expect(validateCategoryHandle("A".repeat(121)).error).toContain("120 characters");
  });

  test("duplicate detection: sibling names, global handles, exclude self", () => {
    expect(findCategoryConflicts(roots, { parentId: "building", name: " CEMENT ", handle: "x" }).name?.id).toBe("cement");
    // Same name under a different parent is allowed, unless the handle collides globally.
    expect(findCategoryConflicts(roots, { parentId: "pumps", name: "Cement", handle: "cement" }).name).toBeUndefined();
    expect(findCategoryConflicts(roots, { parentId: "pumps", name: "Cement", handle: "cement" }).handle?.id).toBe("cement");
    // A root name is not a sibling of a child, so reusing that name under a root is fine.
    expect(findCategoryConflicts(roots, { parentId: "building", name: "Building Materials", handle: "new-building" })).toEqual({});
    // Editing itself never conflicts with itself.
    expect(findCategoryConflicts(roots, { parentId: "building", name: "Building Materials", handle: "building-materials", excludeId: "building" })).toEqual({});
    // Legacy handle comparison stays case-insensitive and legacy-safe.
    expect(categoryConflict(roots, null, "New", "Seeds-&-Fertilizers")?.id).toBe("seeds");
  });

  test("flatten includes descendants and next rank appends deterministically", () => {
    const nested: CategoryNode[] = [{ ...roots[0], category_children: [{ id: "cement", name: "Cement", handle: "cement", parent_category_id: "building", rank: 0, category_children: [{ id: "grand", name: "Grand", handle: "grand", parent_category_id: "cement", rank: 0 }] }] }];
    expect(flattenCategories(nested).map((n) => n.id)).toEqual(["building", "cement", "grand"]);
    expect(nextCategoryRank(roots)).toBe(3);
    expect(nextCategoryRank(roots[0].category_children ?? [])).toBe(2);
    expect(nextCategoryRank([])).toBe(0);
  });

  test("adminCategoryTree sorts roots and children deterministically", () => {
    const tree = adminCategoryTree([...flatRows].reverse());
    expect(tree.map((r) => r.id)).toEqual(["building", "pumps", "seeds"]);
    expect(tree[0].category_children.map((c) => c.id)).toEqual(["cement", "roofing", "tiling"]);
    expect(tree[0].category_children[0].parent_category_id).toBe("building");
  });

  test("validateCategoryForm returns friendly field errors", () => {
    const bad = validateCategoryForm({ name: "", handle: "Bad Handle!", description: "x".repeat(2001) });
    expect(bad.errors.name).toBe("Enter a category name.");
    expect(bad.errors.handle).toContain("lowercase letters");
    expect(bad.errors.description).toContain("2000 characters");
    const ok = validateCategoryForm({ name: "  New  Root ", handle: "new-root", description: " hi ", originalHandle: null });
    expect(ok.errors).toEqual({});
    expect(ok.values).toEqual({ name: "New Root", handle: "new-root", description: "hi" });
  });
});

describe("category create validation (server authority)", () => {
  test("root create gets an appended rank and normalized values", () => {
    const result = validateCategoryCreate(
      { name: "  Safety   Tools ", handle: "safety-tools", description: "  PPE ", parent_category_id: null, rank: 0, is_active: true, is_internal: false },
      roots,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.normalized).toEqual({
        name: "Safety Tools",
        handle: "safety-tools",
        description: "PPE",
        parent_category_id: null,
        rank: 3,
        is_active: true,
        is_internal: false,
      });
    }
  });

  test("subcategory create appends under the chosen root only", () => {
    const result = validateCategoryCreate({ name: "Tiling", handle: "tiling", parent_category_id: "building", rank: 99 }, roots);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.normalized.rank).toBe(2);
    const grandchild = validateCategoryCreate({ name: "Mosaic", handle: "mosaic", parent_category_id: "cement" }, roots);
    expect(grandchild.ok).toBe(false);
    if (!grandchild.ok) {
      expect(grandchild.issue.status).toBe(400);
      expect(grandchild.issue.code).toBe("category_hierarchy");
    }
  });

  test("missing parent, duplicate name and duplicate handle are rejected with actionable issues", () => {
    const missing = validateCategoryCreate({ name: "X", handle: "x", parent_category_id: "gone" }, roots);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.issue.code).toBe("category_parent_missing");
    const dupName = validateCategoryCreate({ name: " cement ", handle: "new-cement", parent_category_id: "building" }, roots);
    expect(dupName.ok).toBe(false);
    if (!dupName.ok) {
      expect(dupName.issue.status).toBe(409);
      expect(dupName.issue.conflict).toEqual({ id: "cement", name: "Cement", handle: "cement", field: "name" });
    }
    const dupHandle = validateCategoryCreate({ name: "New", handle: "roofing-sheets", parent_category_id: null }, roots);
    expect(dupHandle.ok).toBe(false);
    if (!dupHandle.ok) expect(dupHandle.issue.conflict?.id).toBe("roofing");
  });
});

describe("category update validation", () => {
  test("edit validates format, keeps legacy handles, and excludes itself from conflicts", () => {
    const same = validateCategoryUpdate({ name: "Seeds & Fertilizers", handle: "seeds-&-fertilizers", description: "" }, roots, "seeds");
    expect(same.ok).toBe(true);
    const invalidHandle = validateCategoryUpdate({ handle: "Bad Handle!" }, roots, "building");
    expect(invalidHandle.ok).toBe(false);
    if (!invalidHandle.ok) {
      expect(invalidHandle.issue.code).toBe("invalid_handle");
      expect(invalidHandle.issue.status).toBe(400);
    }
    const dup = validateCategoryUpdate({ name: "Cement", handle: "cement-2" }, roots, "roofing");
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.issue.conflict?.id).toBe("cement");
  });

  test("re-parenting a leaf appends under the new root; moving a parent with children is blocked", () => {
    const moved = validateCategoryUpdate({ parent_category_id: "pumps" }, roots, "cement");
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.normalized.parent_category_id).toBe("pumps");
      expect(moved.normalized.rank).toBe(0);
    }
    const blocked = validateCategoryUpdate({ parent_category_id: "pumps" }, roots, "building");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.issue.code).toBe("category_has_children");
      expect(blocked.issue.status).toBe(400);
    }
    const grandchild = validateCategoryUpdate({ parent_category_id: "cement" }, roots, "roofing");
    expect(grandchild.ok).toBe(false);
    if (!grandchild.ok) expect(grandchild.issue.code).toBe("category_hierarchy");
    const self = validateCategoryUpdate({ parent_category_id: "building" }, roots, "building");
    expect(self.ok).toBe(false);
    const toRoot = validateCategoryUpdate({ parent_category_id: null }, roots, "cement");
    expect(toRoot.ok).toBe(true);
    if (toRoot.ok) {
      expect(toRoot.normalized.parent_category_id).toBeNull();
      expect(toRoot.normalized.rank).toBe(3);
    }
  });
});

describe("atomic reorder planner", () => {
  test("accepts a valid sibling reorder and returns only changed rows", () => {
    const plan = planCategoryReorder(flatRows, [
      { id: "cement", parent_category_id: "building", rank: 1 },
      { id: "roofing", parent_category_id: "building", rank: 0 },
      { id: "cement", parent_category_id: "building", rank: 1 },
    ]);
    expect(plan.ok).toBe(false); // duplicate move id
    const valid = planCategoryReorder(flatRows, [
      { id: "cement", parent_category_id: "building", rank: 1 },
      { id: "roofing", parent_category_id: "building", rank: 0 },
    ]);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.updates).toEqual([
        { id: "cement", parent_category_id: "building", rank: 1 },
        { id: "roofing", parent_category_id: "building", rank: 0 },
      ]);
    }
  });

  test("accepts moving a leaf under another root with a full sibling renumber", () => {
    const plan = planCategoryReorder(flatRows, [
      { id: "cement", parent_category_id: "pumps", rank: 0 },
      { id: "roofing", parent_category_id: "building", rank: 0 },
      { id: "tiling", parent_category_id: "building", rank: 1 },
    ]);
    expect(plan.ok).toBe(true);
  });

  test("rejects third-level nesting, self-parenting and missing targets", () => {
    const grandchild = planCategoryReorder(flatRows, [{ id: "roofing", parent_category_id: "cement", rank: 0 }]);
    expect(grandchild.ok).toBe(false);
    if (!grandchild.ok) expect(grandchild.issue.code).toBe("category_hierarchy");
    const rootWithChildren = planCategoryReorder(flatRows, [{ id: "building", parent_category_id: "pumps", rank: 0 }]);
    expect(rootWithChildren.ok).toBe(false);
    if (!rootWithChildren.ok) expect(rootWithChildren.issue.code).toBe("category_hierarchy");
    const self = planCategoryReorder(flatRows, [{ id: "building", parent_category_id: "building", rank: 0 }]);
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.issue.code).toBe("category_hierarchy");
    const missingParent = planCategoryReorder(flatRows, [{ id: "cement", parent_category_id: "gone", rank: 0 }]);
    expect(missingParent.ok).toBe(false);
    if (!missingParent.ok) expect(missingParent.issue.code).toBe("category_parent_missing");
    const missingId = planCategoryReorder(flatRows, [{ id: "gone", parent_category_id: null, rank: 0 }]);
    expect(missingId.ok).toBe(false);
    if (!missingId.ok) expect(missingId.issue.code).toBe("category_not_found");
  });

  test("rejects duplicate positions within a sibling group", () => {
    const conflict = planCategoryReorder(flatRows, [
      { id: "roofing", parent_category_id: "building", rank: 1 },
      { id: "tiling", parent_category_id: "building", rank: 1 },
    ]);
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.issue.status).toBe(409);
      expect(conflict.issue.code).toBe("category_rank_conflict");
    }
    // Moving a child onto a rank already used by the destination group is also rejected.
    const targetConflict = planCategoryReorder(flatRows, [{ id: "cement", parent_category_id: "pumps", rank: 0 }]);
    // pumps has no children yet, so rank 0 is free.
    expect(targetConflict.ok).toBe(true);
    const occupied = planCategoryReorder(
      [...flatRows, { id: "pump-child", name: "Pump Child", handle: "pump-child", description: "", parent_category_id: "pumps", rank: 0, is_active: true, is_internal: false }],
      [{ id: "cement", parent_category_id: "pumps", rank: 0 }],
    );
    expect(occupied.ok).toBe(false);
    if (!occupied.ok) expect(occupied.issue.code).toBe("category_rank_conflict");
  });

  test("empty or malformed moves are rejected", () => {
    expect(planCategoryReorder(flatRows, []).ok).toBe(false);
    expect(planCategoryReorder(flatRows, [{ id: "cement", parent_category_id: "building", rank: -1 }]).ok).toBe(false);
    expect(planCategoryReorder(flatRows, [{ id: "cement", parent_category_id: "building", rank: 1.5 }]).ok).toBe(false);
  });
});
