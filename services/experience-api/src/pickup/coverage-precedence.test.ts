import { describe, expect, test } from "bun:test";
import {
  buildPickupCoverageIndex,
  pickPickupCoverageRow,
} from "./coverage-precedence.js";

const row = (
  overrides: Record<string, unknown>,
): Record<string, unknown> => ({
  active: true,
  pickup_point_id: "pp_1",
  ...overrides,
});

describe("pickup coverage precedence", () => {
  test("exact route wins over seller pincode default, SKU default and seller default", () => {
    const index = buildPickupCoverageIndex([
      row({ sku: "ANKUR-1", customer_pincode: "302001", pickup_point_id: "pp_exact" }),
      row({ sku: null, customer_pincode: "302001", pickup_point_id: "pp_pin_default" }),
      row({ sku: "ANKUR-1", customer_pincode: null, pickup_point_id: "pp_sku_default" }),
      row({ sku: null, customer_pincode: null, pickup_point_id: "pp_seller_default" }),
    ]);
    const picked = pickPickupCoverageRow(index, {
      sku: "ankur-1",
      customerPincode: "302001",
    });
    expect(picked?.source).toBe("exact");
    expect(picked?.row.pickup_point_id).toBe("pp_exact");
  });

  test("seller pincode default wins over SKU default and seller default", () => {
    const index = buildPickupCoverageIndex([
      row({ sku: null, customer_pincode: "302001", pickup_point_id: "pp_pin_default" }),
      row({ sku: "ANKUR-1", customer_pincode: null, pickup_point_id: "pp_sku_default" }),
      row({ sku: null, customer_pincode: null, pickup_point_id: "pp_seller_default" }),
    ]);
    const picked = pickPickupCoverageRow(index, {
      sku: "ANKUR-1",
      customerPincode: "302001",
    });
    expect(picked?.source).toBe("pincode_default");
    expect(picked?.row.pickup_point_id).toBe("pp_pin_default");
  });

  test("SKU default wins over seller default when only defaults exist", () => {
    const index = buildPickupCoverageIndex([
      row({ sku: "ANKUR-1", customer_pincode: null, pickup_point_id: "pp_sku_default" }),
      row({ sku: null, customer_pincode: null, pickup_point_id: "pp_seller_default" }),
    ]);
    const picked = pickPickupCoverageRow(index, {
      sku: "ANKUR-1",
      customerPincode: "327001",
    });
    expect(picked?.source).toBe("sku_default");
    expect(picked?.row.pickup_point_id).toBe("pp_sku_default");
    // Another SKU in the same seller falls through to the seller default.
    const other = pickPickupCoverageRow(index, {
      sku: "OTHER-SKU",
      customerPincode: "327001",
    });
    expect(other?.source).toBe("seller_default");
    expect(other?.row.pickup_point_id).toBe("pp_seller_default");
  });

  test("inactive higher-priority row still wins so it blocks fallback", () => {
    const index = buildPickupCoverageIndex([
      row({
        sku: "ANKUR-1",
        customer_pincode: "302001",
        pickup_point_id: "pp_inactive",
        active: false,
      }),
      row({ sku: "ANKUR-1", customer_pincode: null, pickup_point_id: "pp_sku_default" }),
    ]);
    const picked = pickPickupCoverageRow(index, {
      sku: "ANKUR-1",
      customerPincode: "302001",
    });
    expect(picked?.source).toBe("exact");
    expect(picked?.row.active).toBe(false);
  });

  test("returns null when no route matches", () => {
    const index = buildPickupCoverageIndex([
      row({ sku: "ANKUR-1", customer_pincode: "302001", pickup_point_id: "pp_exact" }),
    ]);
    expect(
      pickPickupCoverageRow(index, { sku: "ANKUR-2", customerPincode: "302001" }),
    ).toBeNull();
    expect(
      pickPickupCoverageRow(index, { sku: "ANKUR-1", customerPincode: "302002" }),
    ).toBeNull();
    expect(
      pickPickupCoverageRow(index, { sku: null, customerPincode: "302001" }),
    ).toBeNull();
  });
});
