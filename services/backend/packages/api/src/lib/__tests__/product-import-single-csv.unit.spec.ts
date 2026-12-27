import {
  hasNonPickupProductFields,
  isDefaultPickupServiceToken,
  routeOnlyPickupRowIndexes,
  routingRowFromProductRow,
} from "../product-import-single-csv";

const pickup = {
  pickup_point_name: "Main Store",
  pickup_address_1: "12 Industrial Area",
  pickup_city: "Jaipur",
  pickup_state: "Rajasthan",
  pickup_pincode: "302001",
  pickup_hours: "10:00-19:00",
};

describe("single product CSV pickup routing helpers", () => {
  it("returns null when pickup_service_pincodes is blank (keep current)", () => {
    expect(routingRowFromProductRow({ variant_sku: "SKU-1", seller: "Seller" })).toBeNull();
    expect(
      routingRowFromProductRow({
        variant_sku: "SKU-1",
        seller: "Seller",
        pickup_service_pincodes: "  ",
      }),
    ).toBeNull();
    // Product CSV routing is SKU-specific; blank SKU must never become seller-wide.
    expect(
      routingRowFromProductRow({
        variant_sku: "",
        seller: "Seller",
        pickup_service_pincodes: "302001",
        ...pickup,
      }),
    ).toBeNull();
  });

  it("translates ALL and * into a default routing row", () => {
    for (const token of ["ALL", "all", "*"]) {
      expect(isDefaultPickupServiceToken(token)).toBe(true);
      expect(
        routingRowFromProductRow({
          variant_sku: "sku-1",
          seller: "Seller",
          pickup_service_pincodes: token,
          ...pickup,
        }),
      ).toEqual({
        seller: "Seller",
        variant_sku: "sku-1",
        pickup_service_pincodes: "",
        pickup_point_name: "Main Store",
        pickup_address_1: "12 Industrial Area",
        pickup_address_2: "",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
        pickup_phone: "",
        pickup_hours: "10:00-19:00",
        active: "yes",
      });
    }
  });

  it("ignores the removed active column for yes but refuses legacy no", () => {
    expect(
      routingRowFromProductRow({
        variant_sku: "SKU-1",
        seller: "Seller",
        pickup_service_pincodes: "302001",
        pickup_routing_active: "yes",
        ...pickup,
      })?.active,
    ).toBe("yes");
    expect(
      routingRowFromProductRow({
        variant_sku: "SKU-1",
        seller: "Seller",
        pickup_service_pincodes: "302001",
        pickup_routing_active: "no",
        ...pickup,
      }),
    ).toBeNull();
  });

  it("preserves explicit pincode groups and defaults active to yes", () => {
    const row = routingRowFromProductRow({
      variant_sku: "SKU-1",
      seller: "Seller",
      pickup_service_pincodes: "302001-302020,327001",
      ...pickup,
    });
    expect(row?.pickup_service_pincodes).toBe("302001-302020,327001");
    expect(row?.active).toBe("yes");
  });

  it("detects product fields but ignores identity and pickup routing cells", () => {
    expect(
      hasNonPickupProductFields({
        variant_sku: "SKU-1",
        seller: "Seller",
        ...pickup,
        pickup_service_pincodes: "302001",
      }),
    ).toBe(false);
    expect(hasNonPickupProductFields({ ...pickup, b2c_selling_price: "99" })).toBe(true);
    expect(hasNonPickupProductFields({ ...pickup, product_title: "Title" })).toBe(true);
    expect(hasNonPickupProductFields({ ...pickup, fulfilment_mode: "both" })).toBe(true);
  });

  it("allows only pickup-routing-only repeats of the same seller + SKU", () => {
    const indexed = routeOnlyPickupRowIndexes(
      [
        { variant_sku: "SKU-1", seller: "Seller", product_title: "Primary", ...pickup },
        {
          variant_sku: "sku-1",
          seller: "seller",
          ...pickup,
          pickup_service_pincodes: "302001",
        },
        {
          variant_sku: "SKU-1",
          seller: "Seller",
          b2c_selling_price: "100",
          ...pickup,
          pickup_service_pincodes: "302002",
        },
        { variant_sku: "SKU-1", seller: "Seller", ...pickup },
        {
          variant_sku: "SKU-1",
          seller: "Other Seller",
          ...pickup,
          pickup_service_pincodes: "302003",
        },
        {
          variant_sku: "SKU-1",
          seller: "Seller",
          ...pickup,
          fulfilment_mode: "both",
          pickup_service_pincodes: "302004",
        },
      ],
      (raw) => String(raw ?? "").toLowerCase(),
    );
    expect([...indexed].sort()).toEqual([1]);
  });
});
