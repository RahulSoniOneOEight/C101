import { describe, expect, test } from "bun:test";
import {
  buildRelatedDeals,
  type RelatedDealCandidate,
} from "./related-deals.js";

function candidate(
  productId: string,
  price: number,
  mrp: number,
  roots: string[],
  brand: string | null = null,
): RelatedDealCandidate {
  return {
    productId,
    offerId: `offer_${productId}`,
    variantId: `variant_${productId}`,
    sku: `SKU-${productId}`,
    title: `Product ${productId}`,
    seller: "Seller",
    imageUrl: null,
    price,
    mrp,
    roots,
    brand,
    inStock: true,
  };
}

const line = candidate("line", 2000, 2200, ["bath"], "Jaquar");

describe("buildRelatedDeals", () => {
  test("ranks alternatives first and hides fewer than two deals", () => {
    const only = buildRelatedDeals(line, [candidate("one", 1800, 2000, ["bath"])], {
      lineId: "cl_1",
      cartSize: 2,
    });
    expect(only.deals).toHaveLength(0);
    expect(only.autoExpand).toBe(false);
  });

  test("orders cheaper, similar, upgrade then add-on", () => {
    const result = buildRelatedDeals(
      line,
      [
        candidate("addon", 500, 600, ["tools"]),
        candidate("upgrade", 2200, 2400, ["bath"]),
        candidate("same", 1950, 2200, ["bath"], "Jaquar"),
        candidate("cheap", 1800, 2000, ["bath"], "Jaquar"),
        candidate("cheaper-deep", 900, 1100, ["bath"]),
      ],
      { lineId: "cl_1", cartSize: 2, excludeProductIds: new Set(["line"]) },
    );
    expect(result.deals.map((deal) => deal.relation)).toEqual([
      "cheaper",
      "cheaper",
      "same_spec",
      "upgrade",
      "addon",
    ]);
    expect(result.autoExpand).toBe(true); // 2000 - 900 = 1100 >= 1000
    expect(result.deals[0].relationLabel).toBe("Cheaper option");
  });

  test("localizes relation labels", () => {
    const result = buildRelatedDeals(
      line,
      [candidate("a", 1800, 2000, ["bath"]), candidate("b", 1900, 2000, ["bath"])],
      { lineId: "cl_1", cartSize: 2, locale: "hi-IN" },
    );
    expect(result.deals[0].relationLabel).toBe("सस्ता विकल्प");
  });

  test("caps at six deals and reports the maximum saving", () => {
    const candidates = Array.from({ length: 8 }, (_, index) =>
      candidate(`p${index}`, 1000 + index * 10, 1200, ["bath"]),
    );
    const result = buildRelatedDeals(line, candidates, {
      lineId: "cl_1",
      cartSize: 2,
    });
    expect(result.deals).toHaveLength(6);
    expect(result.maxSaving).toBe(200);
  });

  test("a one-line cart always auto-expands when it has at least two deals", () => {
    const result = buildRelatedDeals(
      line,
      [candidate("a", 1900, 2000, ["bath"]), candidate("b", 1950, 2000, ["bath"])],
      { lineId: "cl_1", cartSize: 1 },
    );
    expect(result.autoExpand).toBe(true);
  });
});
