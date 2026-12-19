import { describe, expect, test } from "bun:test";
import {
  canonicalIndianState,
  defaultProductFulfilment,
  parseFulfilmentModeCell,
  parseProductFulfilmentMetadata,
  publicProductFulfilment,
  sanitizePublicProductMetadata,
  validatePickupAddress,
} from "./product-fulfilment.js";

describe("product fulfilment metadata contract", () => {
  test("missing metadata defaults to both", () => {
    const parsed = parseProductFulfilmentMetadata(null);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.explicit).toBe(false);
      expect(parsed.config).toEqual(defaultProductFulfilment());
      expect(parsed.config.mode).toBe("both");
    }
    const other = parseProductFulfilmentMetadata({ brand: "AquaTek" });
    expect(other.ok && other.explicit === false).toBe(true);
  });

  test("parses a canonical explicit record and drops empty pins", () => {
    const parsed = parseProductFulfilmentMetadata({
      buildkart_fulfilment: {
        version: 1,
        mode: "pickup_only",
        pickup_point_by_seller: { sel_1: "pp_1", sel_2: "" },
      },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.explicit).toBe(true);
      expect(parsed.config.mode).toBe("pickup_only");
      expect(parsed.config.pickup_point_by_seller).toEqual({ sel_1: "pp_1" });
    }
  });

  test("malformed explicit records are configuration errors, not both", () => {
    expect(parseProductFulfilmentMetadata({ buildkart_fulfilment: "both" }).ok).toBe(false);
    expect(
      parseProductFulfilmentMetadata({ buildkart_fulfilment: { version: 2, mode: "both" } }).ok,
    ).toBe(false);
    expect(
      parseProductFulfilmentMetadata({ buildkart_fulfilment: { version: 1, mode: "ship" } }).ok,
    ).toBe(false);
    expect(
      parseProductFulfilmentMetadata({
        buildkart_fulfilment: { version: 1, mode: "both", pickup_point_by_seller: [] },
      }).ok,
    ).toBe(false);
    expect(
      parseProductFulfilmentMetadata({
        buildkart_fulfilment: { version: 1, mode: "both", pickup_point_by_seller: { sel: 5 } },
      }).ok,
    ).toBe(false);
  });

  test("public projection fails closed on misconfiguration and strips internal metadata", () => {
    expect(
      publicProductFulfilment({ buildkart_fulfilment: { version: 1, mode: "delivery_only" } }),
    ).toEqual({
      mode: "delivery_only",
      allows_delivery: true,
      allows_pickup: false,
      configuration_error: null,
    });
    const broken = publicProductFulfilment({ buildkart_fulfilment: { version: 9 } });
    expect(broken.mode).toBeNull();
    expect(broken.allows_delivery).toBe(false);
    expect(broken.allows_pickup).toBe(false);
    expect(broken.configuration_error).toBeTruthy();
    expect(
      sanitizePublicProductMetadata({
        brand: "AquaTek",
        buildkart_fulfilment: { version: 1, mode: "both" },
      }),
    ).toEqual({ brand: "AquaTek" });
    expect(sanitizePublicProductMetadata({ buildkart_fulfilment: {} })).toBeNull();
  });

  test("CSV mode cell accepts canonical values and aliases", () => {
    expect(parseFulfilmentModeCell("both").value).toBe("both");
    expect(parseFulfilmentModeCell("Delivery Only").value).toBe("delivery_only");
    expect(parseFulfilmentModeCell("pickup").value).toBe("pickup_only");
    expect(parseFulfilmentModeCell("").value).toBeNull();
    expect(parseFulfilmentModeCell("ship").error).toBeTruthy();
  });

  test("pickup address validation canonicalises state and pincode", () => {
    expect(canonicalIndianState("rajasthan")).toBe("Rajasthan");
    expect(canonicalIndianState("Atlantis")).toBeNull();
    const invalid = validatePickupAddress({});
    expect(invalid.value).toBeNull();
    expect(invalid.errors.length).toBeGreaterThanOrEqual(4);
    const valid = validatePickupAddress({
      point_name: "Main Store",
      address_1: "12 Industrial Area",
      city: "Banswara",
      state: "rajasthan",
      pincode: "327001",
      hours: "",
    });
    expect(valid.errors).toEqual([]);
    expect(valid.value?.state).toBe("Rajasthan");
    expect(valid.value?.hours).toBe("10:00-19:00");
  });
});
