import { describe, expect, test } from "bun:test";
import { categoryReferenceTree } from "../packages/api/src/api/admin/buildkart/categories/category-tree";

describe("admin category reference tree", () => {
  test("returns ranked roots and only their direct children", () => {
    const categories = categoryReferenceTree([
      { id: "cement", name: "Cement", handle: "cement", parent_category_id: "building", rank: 4 },
      { id: "building", name: "Building Materials", handle: "building-materials", parent_category_id: null, rank: 1 },
      { id: "pipes", name: "Pipes", handle: "pipes", parent_category_id: null, rank: 0 },
      { id: "roofing", name: "Roofing Sheets", handle: "roofing-sheets", parent_category_id: "building", rank: 2 },
      { id: "nested", name: "Nested", handle: "nested", parent_category_id: "roofing", rank: 0 },
    ]);
    expect(categories.map((root) => root.id)).toEqual(["pipes", "building"]);
    expect(categories[1].category_children.map((child) => child.id)).toEqual(["roofing", "cement"]);
    expect(categories[1].category_children.every((child) => child.parent_category_id === "building")).toBe(true);
  });
});
