import { describe, expect, it } from "bun:test";
import { cartAllowsCod, offerAllowsCod } from "./cod-eligibility.js";

describe("COD eligibility per offer", () => {
  it("defaults missing offer metadata to COD allowed", () => {
    expect(offerAllowsCod(null)).toBe(true);
    expect(offerAllowsCod({ metadata: {} })).toBe(true);
    expect(offerAllowsCod({ metadata: { cod_allowed: true } })).toBe(true);
    expect(offerAllowsCod({ metadata: { cod_allowed: false } })).toBe(false);
  });

  it("requires every cart line offer to allow COD (whole-cart block)", () => {
    const offers = [
      { id: "offer_a", variant_id: "var_a", seller_id: "sel_1", metadata: { cod_allowed: true } },
      { id: "offer_b", variant_id: "var_b", seller_id: "sel_1", metadata: { cod_allowed: false } },
      { id: "offer_c", variant_id: "var_c", seller_id: "sel_2", metadata: {} },
    ];
    expect(
      cartAllowsCod({
        items: [
          { variant_id: "var_a", seller_id: "sel_1", metadata: { offer_id: "offer_a" } },
          { variant_id: "var_c", seller_id: "sel_2", metadata: { offer_id: "offer_c" } },
        ],
        offers,
      }),
    ).toBe(true);
    expect(
      cartAllowsCod({
        items: [
          { variant_id: "var_a", seller_id: "sel_1", metadata: { offer_id: "offer_a" } },
          { variant_id: "var_b", seller_id: "sel_1", metadata: { offer_id: "offer_b" } },
        ],
        offers,
      }),
    ).toBe(false);
    // Falls back to variant + seller when the line has no offer_id metadata.
    expect(
      cartAllowsCod({
        items: [{ variant_id: "var_b", seller_id: "sel_1", metadata: null }],
        offers,
      }),
    ).toBe(false);
  });
});
