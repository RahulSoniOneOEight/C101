// @ts-nocheck — run with `bun test`; bun-types are not part of the API tsconfig.
import { describe, expect, test } from "bun:test";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { applyCategoryReorder, normalizeCategoryPath } from "../category-admin-data";

describe("category admin data helpers", () => {
  test("normalizeCategoryPath repairs root and child paths with one idempotent UPDATE", async () => {
    const calls = [];
    const scope = {
      resolve(key) {
        if (key === ContainerRegistrationKeys.PG_CONNECTION) {
          return {
            raw: async (text, bindings) => {
              calls.push({ text, bindings });
              return { rows: [] };
            },
          };
        }
        return {};
      },
    };
    await normalizeCategoryPath(scope, "cat_cement");
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain("UPDATE product_category AS child");
    expect(calls[0].text).toContain("mpath IS DISTINCT FROM");
    expect(calls[0].bindings).toEqual(["cat_cement"]);
  });

  test("normalizeCategoryPath swallows database errors so it never fails a category write", async () => {
    const scope = {
      resolve() {
        return {
          raw: async () => {
            throw new Error("db unavailable");
          },
        };
      },
    };
    await expect(normalizeCategoryPath(scope, "cat_cement")).resolves.toBeUndefined();
  });

  test("applyCategoryReorder writes the whole validated plan inside one transaction", async () => {
    const statements = [];
    let transactions = 0;
    const scope = {
      resolve(key) {
        if (key === ContainerRegistrationKeys.PG_CONNECTION) {
          return {
            transaction: async (handler) => {
              transactions += 1;
              return handler({
                raw: async (text, bindings) => {
                  statements.push({ text, bindings });
                },
              });
            },
          };
        }
        return {};
      },
    };
    await applyCategoryReorder(scope, [
      { id: "cat_pumps", parent_category_id: null, rank: 0 },
      { id: "cat_building", parent_category_id: null, rank: 1 },
      { id: "cat_cement", parent_category_id: "cat_pumps", rank: 1 },
    ]);
    expect(transactions).toBe(1);
    expect(statements).toHaveLength(3);
    expect(statements[0].bindings).toEqual([null, 0, "cat_pumps", "cat_pumps"]);
    expect(statements[1].bindings).toEqual([null, 1, "cat_building", "cat_building"]);
    expect(statements[2].bindings).toEqual(["cat_pumps", 1, "cat_pumps.cat_cement", "cat_cement"]);
    for (const statement of statements) {
      expect(statement.text).toContain("UPDATE product_category");
      expect(statement.text).toContain("deleted_at IS NULL");
    }
  });

  test("applyCategoryReorder is a no-op for an empty plan and propagates write failures", async () => {
    let opened = 0;
    const noopScope = {
      resolve() {
        return {
          transaction: async () => {
            opened += 1;
          },
        };
      },
    };
    await applyCategoryReorder(noopScope, []);
    expect(opened).toBe(0);

    const failingScope = {
      resolve() {
        return {
          transaction: async (handler) =>
            handler({
              raw: async () => {
                throw new Error("check constraint violated");
              },
            }),
        };
      },
    };
    await expect(
      applyCategoryReorder(failingScope, [{ id: "cat_a", parent_category_id: null, rank: 5 }]),
    ).rejects.toThrow("check constraint violated");
  });
});
