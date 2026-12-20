import { describe, expect, it } from "bun:test";
import {
  cartAllowsCod,
  findCartItemOffer,
  offerAllowsCod,
  resolveCartCodLines,
} from "./cod-eligibility.js";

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
    // Falls back to variant + seller only when unique and consistent.
    expect(
      cartAllowsCod({
        items: [{ variant_id: "var_b", seller_id: "sel_1", metadata: null }],
        offers,
      }),
    ).toBe(false);
  });

  it("fails closed for unknown, mismatched or ambiguous offers", () => {
    const offers = [
      { id: "offer_a", variant_id: "var_a", seller_id: "sel_1", metadata: { cod_allowed: true } },
      { id: "offer_c", variant_id: "var_c", seller_id: "sel_2", metadata: {} },
    ];
    expect(
      findCartItemOffer(
        { variant_id: "var_a", seller_id: "sel_1", metadata: { offer_id: "offer_missing" } },
        offers,
      ),
    ).toBeNull();
    expect(
      findCartItemOffer(
        { variant_id: "var_b", seller_id: "sel_1", metadata: { offer_id: "offer_a" } },
        offers,
      ),
    ).toBeNull();
    expect(
      findCartItemOffer(
        { variant_id: "var_a", seller_id: "sel_other", metadata: { offer_id: "offer_a" } },
        offers,
      ),
    ).toBeNull();
    expect(
      cartAllowsCod({
        items: [
          { variant_id: "var_a", seller_id: "sel_1", metadata: { offer_id: "offer_a" } },
          { variant_id: "var_c", seller_id: "sel_2", metadata: { offer_id: "offer_missing" } },
        ],
        offers,
      }),
    ).toBe(false);
    expect(
      cartAllowsCod({
        items: [{ variant_id: "var_unknown", seller_id: "sel_1", metadata: null }],
        offers,
      }),
    ).toBe(false);
    // Same variant listed by two sellers with no offer_id is ambiguous.
    const multiSeller = [
      ...offers,
      { id: "offer_d", variant_id: "var_a", seller_id: "sel_3", metadata: {} },
    ];
    expect(
      findCartItemOffer({ variant_id: "var_a", seller_id: null, metadata: null }, multiSeller),
    ).toBeNull();
  });

  it("resolves fallback-resolved offers into seller policy sellers", () => {
    const offers = [
      { id: "offer_a", variant_id: "var_a", seller_id: "sel_1", metadata: { cod_allowed: true } },
      { id: "offer_c", variant_id: "var_c", seller_id: "sel_2", metadata: {} },
    ];
    const lines = resolveCartCodLines({
      items: [
        // No offer_id and no seller_id: unique variant fallback still resolves seller sel_1.
        { variant_id: "var_a", seller_id: null, metadata: null },
        { variant_id: "var_c", seller_id: "sel_2", metadata: { offer_id: "offer_c" } },
      ],
      offers,
    });
    expect(lines.map((line) => line.sellerId)).toEqual(["sel_1", "sel_2"]);
    expect(lines[0].offer?.id).toBe("offer_a");
  });
});
