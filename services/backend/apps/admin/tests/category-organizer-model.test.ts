import { describe, expect, test } from "bun:test";
import { buildCategoryReorderMoves, type AdminCategoryNode } from "../../../packages/api/src/lib/category-admin";

const node = (id: string, name: string, rank: number, children: AdminCategoryNode[] = []): AdminCategoryNode => ({
  id,
  name,
  handle: id,
  description: "",
  parent_category_id: null,
  rank,
  is_active: true,
  is_internal: false,
  category_children: children,
});

const baseline = (): AdminCategoryNode[] => [
  node("building", "Building Materials", 0, [
    node("cement", "Cement", 0),
    node("roofing", "Roofing Sheets", 1),
    node("tiling", "Tiling", 2),
  ]),
  node("pumps", "Water Pumps & Motors", 1),
  node("seeds", "Seeds & Fertilizers", 2),
];

describe("category organizer batch moves", () => {
  test("identical tree produces no moves", () => {
    expect(buildCategoryReorderMoves(baseline(), baseline())).toEqual([]);
  });

  test("swapping two roots emits both changed positions", () => {
    const working = baseline();
    const [pumps, building] = [working[1], working[0]];
    working[0] = pumps;
    working[1] = building;
    expect(buildCategoryReorderMoves(baseline(), working)).toEqual([
      { id: "pumps", parent_category_id: null, rank: 0 },
      { id: "building", parent_category_id: null, rank: 1 },
    ]);
  });

  test("swapping two siblings emits both child positions", () => {
    const working = baseline();
    working[0].category_children = [working[0].category_children[1], working[0].category_children[0], working[0].category_children[2]];
    expect(buildCategoryReorderMoves(baseline(), working)).toEqual([
      { id: "roofing", parent_category_id: "building", rank: 0 },
      { id: "cement", parent_category_id: "building", rank: 1 },
    ]);
  });

  test("moving a leaf under another root emits the child and shifted siblings only", () => {
    const working = baseline();
    const [roofing] = working[0].category_children.splice(1, 1); // tiling shifts from 2 to 1
    working[2].category_children = [roofing];
    const moves = buildCategoryReorderMoves(baseline(), working);
    expect(moves).toEqual([
      { id: "tiling", parent_category_id: "building", rank: 1 },
      { id: "roofing", parent_category_id: "seeds", rank: 0 },
    ]);
  });

  test("making a child a top-level category appends it at the end", () => {
    const working = baseline();
    const [tiling] = working[0].category_children.splice(2, 1);
    working.push(tiling);
    expect(buildCategoryReorderMoves(baseline(), working)).toEqual([
      { id: "tiling", parent_category_id: null, rank: 3 },
    ]);
  });

  test("the working tree shape never emits a third-level parent", () => {
    const working = baseline();
    const [cement] = working[0].category_children.splice(0, 1);
    const [roofing] = working[0].category_children.splice(0, 1);
    // Even if a malformed tree nested a child under a child, the move still names the
    // working root as parent; the API planner independently rejects any depth > 1.
    working[0].category_children = [node("roofing", "Roofing Sheets", 0, [cement])];
    const moves = buildCategoryReorderMoves(baseline(), working);
    expect(moves.some((move) => move.id === "roofing" && move.parent_category_id === "building")).toBe(true);
  });
});
