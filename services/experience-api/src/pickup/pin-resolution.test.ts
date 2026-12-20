import { describe, expect, test } from "bun:test";
import { decidePinnedPickup } from "./pin-resolution.js";
import type { PickupPoint, PickupResolution } from "../store/pickup-store.js";

const point = (overrides: Partial<PickupPoint> = {}): PickupPoint => ({
  id: "pp_pin",
  seller_id: "sel_1",
  code: "studio-abc",
  name: "Studio Point",
  address_1: "12 Industrial Area",
  address_2: null,
  city: "Banswara",
  state: "Rajasthan",
  pincode: "327001",
  phone: null,
  hours: "10:00-19:00",
  active: true,
  origin: "studio",
  created_at: "",
  updated_at: "",
  ...overrides,
});

const eligible = (p: PickupPoint = point(), source: "exact" | "sku_default" | "pincode_default" | "seller_default" = "pincode_default"): PickupResolution => ({
  eligible: true,
  point: p,
  source,
  batch_id: "batch_1",
});

const refused = (
  reason: "no_coverage" | "inactive" | "mixed_points" | "seller_missing" | "pincode_missing",
): PickupResolution => ({
  eligible: false,
  reason,
  message: `${reason} message`,
});

describe("pinned pickup resolution", () => {
  test("legacy keeps unassigned both products, refuses pins and pickup_only", () => {
    expect(
      decidePinnedPickup({
        coverageMode: "legacy",
        sellerId: "sel_1",
        hasPin: false,
        pinPoint: null,
        requiresConfiguredRoute: false,
        resolution: null,
      }),
    ).toEqual({ action: "legacy" });
    expect(
      decidePinnedPickup({
        coverageMode: "legacy",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point(),
        requiresConfiguredRoute: false,
        resolution: null,
      }),
    ).toMatchObject({ action: "refuse", reason: "coverage_disabled" });
    expect(
      decidePinnedPickup({
        coverageMode: "legacy",
        sellerId: "sel_1",
        hasPin: false,
        pinPoint: null,
        requiresConfiguredRoute: true,
        resolution: null,
      }),
    ).toMatchObject({ action: "refuse", reason: "coverage_disabled" });
  });

  test("pilot accepts a pin when coverage resolves to it", () => {
    const decision = decidePinnedPickup({
      coverageMode: "pilot",
      sellerId: "sel_1",
      hasPin: true,
      pinPoint: point(),
      requiresConfiguredRoute: true,
      resolution: eligible(point()),
    });
    expect(decision).toMatchObject({
      action: "point",
      source: "pincode_default",
      point: { id: "pp_pin" },
    });
  });

  test("pilot accepts an active pin when the pincode has no coverage rule", () => {
    const decision = decidePinnedPickup({
      coverageMode: "pilot",
      sellerId: "sel_1",
      hasPin: true,
      pinPoint: point(),
      requiresConfiguredRoute: true,
      resolution: refused("no_coverage"),
    });
    expect(decision).toMatchObject({
      action: "point",
      source: "product",
      point: { id: "pp_pin" },
    });
  });

  test("pilot refuses explicit inactive, mixed points and a different resolved point", () => {
    for (const reason of ["inactive", "mixed_points"] as const) {
      expect(
        decidePinnedPickup({
          coverageMode: "pilot",
          sellerId: "sel_1",
          hasPin: true,
          pinPoint: point(),
          requiresConfiguredRoute: true,
          resolution: refused(reason),
        }),
      ).toMatchObject({ action: "refuse", reason });
    }
    expect(
      decidePinnedPickup({
        coverageMode: "pilot",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point(),
        requiresConfiguredRoute: false,
        resolution: eligible(point({ id: "pp_other", code: "other" })),
      }),
    ).toMatchObject({ action: "refuse", reason: "pin_mismatch" });
  });

  test("pilot refuses an inactive or foreign pin and keeps unpinned fallback", () => {
    expect(
      decidePinnedPickup({
        coverageMode: "pilot",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point({ active: false }),
        requiresConfiguredRoute: false,
        resolution: eligible(point()),
      }),
    ).toMatchObject({ action: "refuse", reason: "pin_inactive" });
    expect(
      decidePinnedPickup({
        coverageMode: "pilot",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point({ seller_id: "sel_other" }),
        requiresConfiguredRoute: false,
        resolution: eligible(point()),
      }),
    ).toMatchObject({ action: "refuse", reason: "pin_inactive" });
    expect(
      decidePinnedPickup({
        coverageMode: "pilot",
        sellerId: "sel_1",
        hasPin: false,
        pinPoint: null,
        requiresConfiguredRoute: false,
        resolution: refused("no_coverage"),
      }),
    ).toEqual({ action: "legacy" });
    expect(
      decidePinnedPickup({
        coverageMode: "pilot",
        sellerId: "sel_1",
        hasPin: false,
        pinPoint: null,
        requiresConfiguredRoute: true,
        resolution: refused("no_coverage"),
      }),
    ).toMatchObject({ action: "refuse", reason: "no_coverage" });
  });

  test("enforced requires active coverage and a matching pin", () => {
    expect(
      decidePinnedPickup({
        coverageMode: "enforced",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point(),
        requiresConfiguredRoute: false,
        resolution: refused("no_coverage"),
      }),
    ).toMatchObject({ action: "refuse", reason: "no_coverage" });
    expect(
      decidePinnedPickup({
        coverageMode: "enforced",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point(),
        requiresConfiguredRoute: false,
        resolution: eligible(point({ id: "pp_other", code: "other" })),
      }),
    ).toMatchObject({ action: "refuse", reason: "pin_mismatch" });
    expect(
      decidePinnedPickup({
        coverageMode: "enforced",
        sellerId: "sel_1",
        hasPin: true,
        pinPoint: point(),
        requiresConfiguredRoute: false,
        resolution: eligible(point()),
      }),
    ).toMatchObject({ action: "point", point: { id: "pp_pin" } });
    expect(
      decidePinnedPickup({
        coverageMode: "enforced",
        sellerId: "sel_1",
        hasPin: false,
        pinPoint: null,
        requiresConfiguredRoute: false,
        resolution: null,
      }),
    ).toMatchObject({ action: "refuse", reason: "no_coverage" });
  });
});
