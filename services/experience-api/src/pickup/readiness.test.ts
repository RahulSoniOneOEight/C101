import { describe, expect, test } from "bun:test";
import { checkPickupReadiness, PENDING_PICKUP_POINT } from "./readiness.js";
import type { PickupCoverage, PickupPoint } from "../store/pickup-store.js";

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

const coverage = (
  overrides: Partial<PickupCoverage> = {},
): PickupCoverage => ({
  id: "cov_1",
  seller_id: "sel_1",
  sku: null,
  customer_pincode: null,
  pickup_point_id: "pp_1",
  active: true,
  batch_id: "batch_1",
  ...overrides,
});

const sellers = [{ seller_id: "sel_1", skus: ["SKU-1", "SKU-2"] }];

describe("pickup fulfilment readiness", () => {
  test("delivery_only never blocks pickup readiness", () => {
    const result = checkPickupReadiness({
      coverageMode: "legacy",
      mode: "delivery_only",
      pickupPointBySeller: {},
      sellers,
      points: [],
      coverage: [],
    });
    expect(result).toEqual({ ok: true, blockers: [], warnings: [] });
  });

  test("legacy blocks pickup_only and warns for both", () => {
    const strict = checkPickupReadiness({
      coverageMode: "legacy",
      mode: "pickup_only",
      pickupPointBySeller: {},
      sellers,
      points: [],
      coverage: [],
    });
    expect(strict.ok).toBe(false);
    expect(strict.blockers[0].code).toBe("pickup_coverage_disabled");

    const relaxed = checkPickupReadiness({
      coverageMode: "legacy",
      mode: "both",
      pickupPointBySeller: {},
      sellers,
      points: [],
      coverage: [],
    });
    expect(relaxed.ok).toBe(true);
    expect(relaxed.warnings.length).toBeGreaterThan(0);
  });

  test("pilot pickup_only requires a pin for an unconfigured seller or active coverage", () => {
    const noPin = checkPickupReadiness({
      coverageMode: "pilot",
      mode: "pickup_only",
      pickupPointBySeller: {},
      sellers,
      points: [],
      coverage: [],
    });
    expect(noPin.ok).toBe(false);
    expect(noPin.blockers.some((issue) => issue.code === "pickup_point_required")).toBe(true);

    const pinned = checkPickupReadiness({
      coverageMode: "pilot",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: "pp_1" },
      sellers,
      points: [point("pp_1")],
      coverage: [],
    });
    expect(pinned.ok).toBe(true);
  });

  test("pinned point must belong to the seller and be active", () => {
    const result = checkPickupReadiness({
      coverageMode: "pilot",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: "pp_1" },
      sellers,
      points: [point("pp_1", { active: false })],
      coverage: [],
    });
    expect(result.ok).toBe(false);
    expect(result.blockers[0].code).toBe("pickup_point_invalid");
  });

  test("enforced requires active coverage for every SKU, pinned or not", () => {
    const missingSku = checkPickupReadiness({
      coverageMode: "enforced",
      mode: "pickup_only",
      pickupPointBySeller: {},
      sellers,
      points: [point("pp_1")],
      coverage: [coverage({ sku: "SKU-1" })],
    });
    expect(missingSku.ok).toBe(false);
    expect(missingSku.blockers.some((issue) => issue.sku === "SKU-2")).toBe(true);

    const covered = checkPickupReadiness({
      coverageMode: "enforced",
      mode: "pickup_only",
      pickupPointBySeller: {},
      sellers,
      points: [point("pp_1")],
      coverage: [coverage()],
    });
    expect(covered.ok).toBe(true);

    const pinNotRouted = checkPickupReadiness({
      coverageMode: "enforced",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: "pp_2" },
      sellers,
      points: [point("pp_1"), point("pp_2")],
      coverage: [coverage()],
    });
    expect(pinNotRouted.ok).toBe(false);
    expect(pinNotRouted.blockers.every((issue) => issue.code === "pickup_coverage_missing")).toBe(
      true,
    );
  });

  test("pending new address is allowed for an unconfigured pilot seller only", () => {
    const okPilot = checkPickupReadiness({
      coverageMode: "pilot",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: PENDING_PICKUP_POINT },
      sellers,
      points: [],
      coverage: [],
    });
    expect(okPilot.ok).toBe(true);

    const coveredSeller = checkPickupReadiness({
      coverageMode: "pilot",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: PENDING_PICKUP_POINT },
      sellers,
      points: [point("pp_1")],
      coverage: [coverage()],
    });
    expect(coveredSeller.ok).toBe(false);
    expect(coveredSeller.blockers[0].code).toBe("pickup_point_uncovered");

    const enforced = checkPickupReadiness({
      coverageMode: "enforced",
      mode: "pickup_only",
      pickupPointBySeller: { sel_1: PENDING_PICKUP_POINT },
      sellers,
      points: [],
      coverage: [],
    });
    expect(enforced.ok).toBe(false);
  });
});
