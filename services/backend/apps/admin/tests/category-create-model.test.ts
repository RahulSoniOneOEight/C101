import { describe, expect, test } from "bun:test";
import { categoryConflict, categoryHandle, nextCategoryRank, type CategoryNode } from "../src/routes/categories/category-create-model";

const roots: CategoryNode[] = [
  {
    id: "building", name: "Building Materials", handle: "building-materials", rank: 1,
    category_children: [
      { id: "cement", name: "Cement", handle: "cement", parent_category_id: "building", rank: 2 },
      { id: "roofing", name: "Roofing Sheets", handle: "roofing-sheets", parent_category_id: "building", rank: 4 },
    ],
  },
  { id: "pumps", name: "Water Pumps", handle: "water-pumps", rank: 0 },
];

describe("subcategory quick create", () => {
  test("suggests editable URL handles", () => {
    expect(categoryHandle("Plywood & Boards")).toBe("plywood-and-boards");
    expect(categoryHandle("  Cement  ")).toBe("cement");
  });

  test("warns about existing child names regardless of case", () => {
    expect(categoryConflict(roots, "building", " CEMENT ", "cement-new")?.id).toBe("cement");
    expect(categoryConflict(roots, "building", "Tiling", "tiling")).toBeNull();
  });

  test("warns about a conflicting handle anywhere in the tree", () => {
    expect(categoryConflict(roots, "pumps", "New", "roofing-sheets")?.id).toBe("roofing");
  });

  test("appends new roots and children rather than reordering existing rows", () => {
    expect(nextCategoryRank(roots)).toBe(2);
    expect(nextCategoryRank(roots[0].category_children ?? [])).toBe(5);
    expect(nextCategoryRank([])).toBe(0);
  });
});
