import { describe, expect, test } from "bun:test";
import {
  evaluateCartFulfilment,
  type CartFulfilmentDeps,
} from "./fulfilment-evaluator.js";
import type { StoreCart, StoreOffer, StoreProduct } from "../medusa/store-client.js";
import type { PickupCoverageMode } from "../pickup/coverage-mode.js";
import type { PickupPoint, PickupResolution } from "../store/pickup-store.js";

const product = (
  id: string,
  metadata: Record<string, unknown> | null,
): StoreProduct => ({
  id,
  title: `Product ${id}`,
  metadata,
  variants: [{ id: `var_${id}`, sku: `SKU-${id}` }],
});

const offer = (id: string, productId: string, sellerId: string, sku: string): StoreOffer => ({
  id,
  product_id: productId,
  variant_id: `var_${productId}`,
  seller_id: sellerId,
  sku,
  seller: { id: sellerId, name: sellerId },
  calculated_price: null,
});

const cart = (
  lines: Array<{ id: string; productId: string; sellerId?: string; sku?: string; offerId?: string }>,
): StoreCart => ({
  id: "cart_1",
  currency_code: "inr",
  region_id: "reg_1",
  items: lines.map((line) => ({
    id: line.id,
    title: "Line",
    product_title: "Product",
    product_id: line.productId,
    variant_id: `var_${line.productId}`,
    sku: line.sku ?? null,
    seller_id: line.sellerId ?? null,
    quantity: 1,
    unit_price: 100,
    metadata: line.offerId ? { offer_id: line.offerId } : null,
  })),
  subtotal: 100,
  total: 100,
});

const point = (id: string, overrides: Partial<PickupPoint> = {}): PickupPoint => ({
  id,
  seller_id: "sel_1",
  code: id,
  name: `Point ${id}`,
  address_1: "12 Industrial Area",
  address_2: null,
  city: "Banswara",
  state: "Rajasthan",
  pincode: "327001",
  phone: null,
  hours: "10:00-19:00",
  active: true,
  origin: "ops",
  created_at: "",
  updated_at: "",
  ...overrides,
});

function deps(input: {
  products: StoreProduct[];
  offers: StoreOffer[];
  coverageMode?: PickupCoverageMode;
  resolution?: PickupResolution;
  points?: PickupPoint[];
  routedSkus?: string[];
}): CartFulfilmentDeps {
  const productMap = new Map(input.products.map((p) => [p.id, p]));
  const points = new Map((input.points ?? []).map((p) => [p.id, p]));
  const routed = new Set((input.routedSkus ?? []).map((sku) => sku.toUpperCase()));
  return {
    loadProduct: async (id) => productMap.get(id) ?? null,
    listOffers: async () => input.offers,
    coverageMode: input.coverageMode ?? "pilot",
    pickupStore: {
      resolveForCart: async () =>
        input.resolution ?? {
          eligible: false,
          reason: "no_coverage",
          message: "Pickup is not available for this pincode.",
        },
      getPointById: async (id) => points.get(id) ?? null,
      routedSkusForSeller: async (_sellerId, skus) =>
        new Set(
          skus
            .map((sku) => (sku ?? "").trim().toUpperCase())
            .filter((sku) => routed.has(sku)),
        ),
    },
  };
}

const explicit = (
  mode: "both" | "delivery_only" | "pickup_only",
  pins: Record<string, string> = {},
) => ({ buildkart_fulfilment: { version: 1, mode, pickup_point_by_seller: pins } });

describe("cart fulfilment evaluator", () => {
  test("default both products allow delivery and legacy pickup", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", null)],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "legacy",
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(result.delivery.eligible).toBe(true);
    expect(result.pickup.eligible).toBe(true);
    expect(result.pickupDecision).toEqual({ action: "legacy" });
    expect(result.lines[0].seller_id).toBe("sel_1");
    expect(result.lines[0].sku).toBe("SKU-1");
  });

  test("pickup_only blocks delivery and delivery_only blocks pickup", async () => {
    const pickupOnly = await evaluateCartFulfilment(
      deps({
        products: [
          product("p1", explicit("pickup_only", { sel_1: "pp_1" })),
          product("p2", explicit("delivery_only")),
        ],
        offers: [
          offer("off_1", "p1", "sel_1", "SKU-1"),
          offer("off_2", "p2", "sel_1", "SKU-2"),
        ],
        coverageMode: "pilot",
        points: [point("pp_1")],
        resolution: {
          eligible: true,
          point: point("pp_1"),
          source: "seller_default",
          batch_id: "b1",
        },
      }),
      {
        cart: cart([
          { id: "li_1", productId: "p1", offerId: "off_1" },
          { id: "li_2", productId: "p2", offerId: "off_2" },
        ]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(pickupOnly.delivery.eligible).toBe(false);
    expect(pickupOnly.delivery.reasons).toContain("delivery_not_offered");
    expect(pickupOnly.delivery.affected_line_ids).toEqual(["li_1"]);
    expect(pickupOnly.pickup.eligible).toBe(false);
    expect(pickupOnly.pickup.reasons).toContain("pickup_not_offered");
    expect(pickupOnly.pickup.affected_line_ids).toEqual(["li_2"]);
  });

  test("pickup refuses multiple sellers even when they share a product id", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("both"))],
        offers: [
          offer("off_1", "p1", "sel_1", "SKU-1"),
          offer("off_2", "p1", "sel_2", "SKU-1"),
        ],
        coverageMode: "pilot",
      }),
      {
        cart: cart([
          { id: "li_1", productId: "p1", offerId: "off_1" },
          { id: "li_2", productId: "p1", offerId: "off_2" },
        ]),
        channel: "b2b",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(result.pickup.eligible).toBe(false);
    expect(result.pickup.reasons).toContain("pickup_multiple_sellers");
    expect(result.delivery.eligible).toBe(true);
  });

  test("requires a pincode when pickup coverage is active and none was provided", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("pickup_only", { sel_1: "pp_1" }))],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "pilot",
        points: [point("pp_1")],
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: null,
        pickupOptionAvailable: true,
      },
    );
    expect(result.pickup.status).toBe("requires_pincode");
    expect(result.pickup.reasons).toContain("pickup_pincode_missing");
  });

  test("pin mismatch and missing pickup option make pickup ineligible", async () => {
    const mismatch = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("both", { sel_1: "pp_1" }))],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "enforced",
        points: [point("pp_1"), point("pp_2")],
        resolution: {
          eligible: true,
          point: point("pp_2"),
          source: "seller_default",
          batch_id: "b1",
        },
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(mismatch.pickup.eligible).toBe(false);
    expect(mismatch.pickup.reasons).toContain("pickup_pin_mismatch");

    const noOption = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("both"))],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "legacy",
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: false,
      },
    );
    expect(noOption.pickup.eligible).toBe(false);
    expect(noOption.pickup.reasons).toContain("pickup_option_unavailable");
  });

  test("SKU pincode routing ignores a stale product pin and uses the routed point", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("both", { sel_1: "pp_1" }))],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "enforced",
        points: [point("pp_1"), point("pp_2")],
        routedSkus: ["SKU-1"],
        resolution: {
          eligible: true,
          point: point("pp_2"),
          source: "exact",
          batch_id: "b1",
        },
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(result.pickup.eligible).toBe(true);
    expect(result.pickupDecision).toMatchObject({
      action: "point",
      point: { id: "pp_2" },
      source: "exact",
    });
  });

  test("malformed product configuration fails closed for both modes", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", { buildkart_fulfilment: { version: 1, mode: "nope" } })],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "pilot",
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2c",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(result.delivery.eligible).toBe(false);
    expect(result.pickup.eligible).toBe(false);
    expect(result.delivery.reasons).toContain("fulfilment_misconfigured");
    expect(result.pickup.reasons).toContain("fulfilment_misconfigured");
  });

  test("b2b pickup is evaluated identically to b2c", async () => {
    const result = await evaluateCartFulfilment(
      deps({
        products: [product("p1", explicit("pickup_only", { sel_1: "pp_1" }))],
        offers: [offer("off_1", "p1", "sel_1", "SKU-1")],
        coverageMode: "pilot",
        points: [point("pp_1")],
        resolution: {
          eligible: true,
          point: point("pp_1"),
          source: "exact",
          batch_id: "b1",
        },
      }),
      {
        cart: cart([{ id: "li_1", productId: "p1", offerId: "off_1" }]),
        channel: "b2b",
        pincode: "327001",
        pickupOptionAvailable: true,
      },
    );
    expect(result.pickup.eligible).toBe(true);
    expect(result.pickupDecision).toMatchObject({ action: "point", point: { id: "pp_1" } });
  });
});
