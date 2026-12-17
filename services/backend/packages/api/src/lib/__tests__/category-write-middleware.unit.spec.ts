// @ts-nocheck — run with `bun test`; bun-types are not part of the API tsconfig.
import { describe, expect, test } from "bun:test";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  categoryCreateGuard,
  categoryDeleteGuard,
  categoryUpdateGuard,
} from "../category-write-middleware";

const ROWS = [
  { id: "cat_b", name: "Building Materials", handle: "building-materials", description: "Building", parent_category_id: null, rank: 0, is_active: true, is_internal: false },
  { id: "cat_pumps", name: "Water Pumps & Motors", handle: "water-pumps-motors", description: "", parent_category_id: null, rank: 1, is_active: true, is_internal: false },
  { id: "cat_cement", name: "Cement", handle: "cement", description: "", parent_category_id: "cat_b", rank: 0, is_active: true, is_internal: false },
  { id: "cat_roofing", name: "Roofing Sheets", handle: "roofing-sheets", description: "", parent_category_id: "cat_b", rank: 1, is_active: true, is_internal: false },
  { id: "cat_seeds", name: "Seeds & Fertilizers", handle: "seeds-&-fertilizers", description: "", parent_category_id: null, rank: 2, is_active: true, is_internal: false },
];

function makeScope(pgRaw) {
  const sql = [];
  return {
    sql,
    scope: {
      resolve(key) {
        if (key === ContainerRegistrationKeys.QUERY) {
          return {
            graph: async ({ pagination }) => {
              const skip = pagination?.skip ?? 0;
              const take = pagination?.take ?? 1000;
              return { data: ROWS.slice(skip, skip + take) };
            },
          };
        }
        if (key === ContainerRegistrationKeys.PG_CONNECTION) {
          return {
            raw: async (text, bindings) => {
              sql.push({ text, bindings });
              if (pgRaw) return pgRaw(text, bindings);
              return { rows: [] };
            },
          };
        }
        return {};
      },
    },
  };
}

function makeReq(body, params = {}) {
  const { scope } = makeScope();
  return { body, params, scope, auth_context: { actor_id: "user_test" } };
}

function makeRes() {
  const res = {
    statusCode: 200,
    payload: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
  return res;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("category write middleware", () => {
  test("create rejects duplicate sibling name/handle with structured 409 conflict", async () => {
    const req = makeReq({ name: " cement ", handle: "cement-2", parent_category_id: "cat_b" });
    const res = makeRes();
    let nextCalled = false;
    await categoryCreateGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe("category_conflict");
    expect(res.payload.existing_category_id).toBe("cat_cement");
    expect(res.payload.existing_category_name).toBe("Cement");
    expect(res.payload.field).toBe("name");
  });

  test("create blocks a third level (only top-level categories can be parents)", async () => {
    const req = makeReq({ name: "Mosaic", handle: "mosaic", parent_category_id: "cat_cement" });
    const res = makeRes();
    await categoryCreateGuard(req, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe("category_hierarchy");
  });

  test("create normalizes the payload, overwrites rank with append position and audits the result", async () => {
    const pgCalls = [];
    const { scope, sql } = makeScope(async (text, bindings) => {
      pgCalls.push({ text, bindings });
      return { rows: [] };
    });
    const rawBody = { name: "  Tiling  ", handle: "tiling", description: "  Tiles ", parent_category_id: "cat_b", rank: 0, is_active: true, is_internal: false };
    // Simulate Medusa's core validateAndTransformBody running before project middlewares.
    const req = { body: { ...rawBody }, validatedBody: { ...rawBody }, params: {}, scope, auth_context: { actor_id: "user_audit" } };
    const res = makeRes();
    let nextCalled = false;
    await categoryCreateGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(req.body.name).toBe("Tiling");
    expect(req.body.handle).toBe("tiling");
    expect(req.body.rank).toBe(2); // after cement (0) and roofing (1), ignoring client rank 0
    // The core create handler reads req.validatedBody, so the normalized values must land there too.
    expect(req.validatedBody.name).toBe("Tiling");
    expect(req.validatedBody.description).toBe("Tiles");
    expect(req.validatedBody.rank).toBe(2);
    // The core handler would now answer with the created category; the wrapped res.json writes audit first.
    res.json({ product_category: { id: "cat_new", name: "Tiling" } });
    await tick();
    const insert = sql.find((call) => /INSERT INTO buildkart_category_audit/.test(call.text));
    expect(insert).toBeTruthy();
    expect(insert.bindings[0]).toBe("cat_new");
    expect(insert.bindings[2]).toBe("created");
    expect(insert.bindings[3]).toBe("user_audit");
    expect(res.payload.product_category.id).toBe("cat_new");
  });

  test("update rejects invalid handle format with 400 (create/edit share one rule)", async () => {
    const req = makeReq({ handle: "Bad Handle!" }, { id: "cat_cement" });
    const res = makeRes();
    await categoryUpdateGuard(req, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe("invalid_handle");
    expect(res.payload.message).toContain("lowercase letters");
  });

  test("update blocks moving a category that has children under another category", async () => {
    const req = makeReq({ parent_category_id: "cat_pumps" }, { id: "cat_b" });
    const res = makeRes();
    let nextCalled = false;
    await categoryUpdateGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe("category_has_children");
  });

  test("update blocks moving a leaf under a subcategory (grandchild)", async () => {
    const req = makeReq({ parent_category_id: "cat_cement" }, { id: "cat_roofing" });
    const res = makeRes();
    await categoryUpdateGuard(req, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe("category_hierarchy");
  });

  test("update allows keeping a legacy handle unchanged and moving a leaf under a root with append rank", async () => {
    const rawBody = { name: "Seeds & Fertilizers", handle: "seeds-&-fertilizers", parent_category_id: "cat_pumps" };
    const req = { body: { ...rawBody }, validatedBody: { ...rawBody }, params: { id: "cat_seeds" }, scope: makeScope().scope, auth_context: { actor_id: "user_test" } };
    const res = makeRes();
    let nextCalled = false;
    await categoryUpdateGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(req.body.parent_category_id).toBe("cat_pumps");
    expect(req.body.rank).toBe(0);
    // The core update handler reads req.validatedBody; the computed append rank must be applied there.
    expect(req.validatedBody.parent_category_id).toBe("cat_pumps");
    expect(req.validatedBody.rank).toBe(0);
    expect(req.validatedBody.handle).toBe("seeds-&-fertilizers");
  });

  test("update normalizes bad handle when it is a change away from a legacy handle", async () => {
    const req = makeReq({ handle: "seeds-&-new" }, { id: "cat_seeds" });
    const res = makeRes();
    await categoryUpdateGuard(req, res, () => {});
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe("invalid_handle");
  });

  test("delete blocks a parent with subcategories and audits an allowed leaf deletion", async () => {
    const blocked = makeReq({}, { id: "cat_b" });
    const blockedRes = makeRes();
    let blockedNext = false;
    await categoryDeleteGuard(blocked, blockedRes, () => { blockedNext = true; });
    expect(blockedNext).toBe(false);
    expect(blockedRes.statusCode).toBe(409);
    expect(blockedRes.payload.code).toBe("category_has_children");

    const { scope, sql } = makeScope();
    const req = { body: {}, params: { id: "cat_cement" }, scope, auth_context: { actor_id: "user_del" } };
    const res = makeRes();
    let nextCalled = false;
    await categoryDeleteGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    res.json({ id: "cat_cement", deleted: true });
    await tick();
    const insert = sql.find((call) => /INSERT INTO buildkart_category_audit/.test(call.text));
    expect(insert).toBeTruthy();
    expect(insert.bindings[0]).toBe("cat_cement");
    expect(insert.bindings[2]).toBe("deleted");
  });

  test("an audit write failure never blocks the category response", async () => {
    const { scope } = makeScope(async () => {
      throw new Error("audit table unavailable");
    });
    const req = { body: {}, params: { id: "cat_cement" }, scope, auth_context: { actor_id: "u" } };
    const res = makeRes();
    let nextCalled = false;
    await categoryDeleteGuard(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    res.json({ id: "cat_cement", deleted: true });
    await tick();
    expect(res.payload).toEqual({ id: "cat_cement", deleted: true });
  });
});
