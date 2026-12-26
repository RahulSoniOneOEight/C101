import {
  PENDING_PICKUP_POINT,
  PICKUP_CSV_COLUMNS,
  canonicalIndianState,
  parseFulfilmentModeCell,
  parseProductFulfilmentMetadata,
  pickupPointMatchesAddress,
  publicProductFulfilment,
  sanitizePublicProductMetadata,
  validatePickupAddress,
} from "../product-fulfilment";
import {
  planFulfilmentRow,
  removedPickupColumnsInRows,
  type ExistingFulfilmentSnapshot,
} from "../product-import-fulfilment";
import type { PickupPointRecord } from "../pickup-points";
import {
  MASTER_DATA_COLUMNS,
  buildMasterRows,
  masterRowsToCsv,
  type MasterBulkData,
} from "../product-master-export";
import {
  parseCodAllowedFlag,
  planExistingSkuUpdate,
  type ExistingOfferSnapshot,
  type ExistingProductSnapshot,
  type UpdatePlanContext,
} from "../product-bulk-update";

const point = (overrides: Partial<PickupPointRecord> = {}): PickupPointRecord => ({
  id: "pp_1",
  seller_id: "sel_1",
  code: "main-store",
  name: "Main Store",
  address_1: "12 Industrial Area",
  address_2: null,
  city: "Banswara",
  state: "Rajasthan",
  pincode: "327001",
  phone: null,
  hours: "10:00-19:00",
  active: true,
  origin: "studio",
  ...overrides,
});

const current = (
  overrides: Partial<ExistingFulfilmentSnapshot> = {},
): ExistingFulfilmentSnapshot => ({
  mode: "both",
  pickup_point_by_seller: {},
  configuration_error: null,
  ...overrides,
});

const mainStoreAddress = {
  pickup_point_name: "Main Store",
  pickup_address_1: "12 Industrial Area",
  pickup_city: "Banswara",
  pickup_state: "Rajasthan",
  pickup_pincode: "327001",
};

describe("product fulfilment contract (Medusa)", () => {
  it("defaults missing metadata to both and rejects malformed explicit records", () => {
    const missing = parseProductFulfilmentMetadata({ brand: "AquaTek" });
    expect(missing.ok && missing.explicit === false).toBe(true);
    expect(missing.ok && missing.config.mode).toBe("both");
    expect(parseProductFulfilmentMetadata({ buildkart_fulfilment: [] }).ok).toBe(false);
    expect(
      parseProductFulfilmentMetadata({
        buildkart_fulfilment: { version: 1, mode: "pickup_only", pickup_point_by_seller: { sel_1: "pp_1" } },
      }),
    ).toMatchObject({
      ok: true,
      explicit: true,
      config: { mode: "pickup_only", pickup_point_by_seller: { sel_1: "pp_1" } },
    });
  });

  it("projects public fulfilment and strips the internal record from metadata", () => {
    expect(
      publicProductFulfilment({ buildkart_fulfilment: { version: 1, mode: "pickup_only" } }),
    ).toEqual({
      mode: "pickup_only",
      allows_delivery: false,
      allows_pickup: true,
      configuration_error: null,
    });
    const broken = publicProductFulfilment({ buildkart_fulfilment: { version: 7 } });
    expect(broken.allows_delivery).toBe(false);
    expect(broken.allows_pickup).toBe(false);
    expect(broken.configuration_error).toBeTruthy();
    expect(
      sanitizePublicProductMetadata({
        brand: "A",
        buildkart_fulfilment: { version: 1, mode: "both" },
      }),
    ).toEqual({ brand: "A" });
  });

  it("parses CSV fulfilment cells and validates pickup addresses", () => {
    expect(parseFulfilmentModeCell("delivery").value).toBe("delivery_only");
    expect(parseFulfilmentModeCell("pickup-only").value).toBe("pickup_only");
    expect(parseFulfilmentModeCell("").value).toBeNull();
    expect(parseFulfilmentModeCell("bad").error).toBeTruthy();
    expect(canonicalIndianState("delhi")).toBe("Delhi");
    expect(PICKUP_CSV_COLUMNS).not.toContain("pickup_address_action");
    expect(PICKUP_CSV_COLUMNS).not.toContain("pickup_point_code");
    const invalid = validatePickupAddress({ point_name: "X" });
    expect(invalid.value).toBeNull();
    expect(invalid.errors.length).toBeGreaterThanOrEqual(4);
    const valid = validatePickupAddress({
      point_name: "Main Store",
      address_1: "12 Industrial Area",
      city: "Banswara",
      state: "RAJASTHAN",
      pincode: "327001",
      phone: "9876543210",
      hours: "",
    });
    expect(valid.value).toMatchObject({
      state: "Rajasthan",
      pincode: "327001",
      hours: "10:00-19:00",
      phone: "9876543210",
    });
    expect(
      pickupPointMatchesAddress(point(), {
        address_1: " 12 industrial area ",
        address_2: null,
        city: "BANSWARA",
        state: "rajasthan",
        pincode: "327001",
      }),
    ).toBe(true);
    // Field boundaries are unambiguous: separators inside values must not collide.
    expect(
      pickupPointMatchesAddress(
        { ...point(), address_1: "A|B", address_2: "C" },
        { ...point(), address_1: "A", address_2: "B|C" },
      ),
    ).toBe(false);
  });
});

describe("CSV fulfilment row planner", () => {
  it("leaves fulfilment untouched when every cell is blank on an existing product", () => {
    const plan = planFulfilmentRow({
      row: { variant_sku: "SKU-1" },
      sellerId: "sel_1",
      current: current({ mode: "pickup_only", pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.provided).toBe(false);
    expect(plan.saveInput).toBeNull();
    expect(plan.effectiveMode).toBe("pickup_only");
    expect(plan.effectivePinId).toBe("pp_1");
  });

  it("routing-active rows clear the single pin and never create a product pin", () => {
    const plan = planFulfilmentRow({
      row: {
        fulfilment_mode: "both",
        pickup_point_name: "Arihant Jaipur",
        pickup_address_1: "12 Industrial Area",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
      },
      sellerId: "sel_1",
      current: current({
        mode: "both",
        pickup_point_by_seller: { sel_1: "pp_1" },
      }),
      points: [point()],
      routingActive: true,
      routingSellerId: "sel_1",
      coveredPoints: [
        point({ name: "Arihant Jaipur", city: "Jaipur", pincode: "302001" }),
      ],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.routingActive).toBe(true);
    expect(plan.matchedPointId).toBeNull();
    expect(plan.pendingAddress).toBe(false);
    expect(plan.effectivePinId).toBeNull();
    expect(plan.cleared).toBe(true);
    expect(plan.saveInput).toEqual({
      mode: "both",
      pickup_point_by_seller: { sel_1: null },
    });
  });

  it("routing-active rows reject pickup addresses outside the covered points", () => {
    const plan = planFulfilmentRow({
      row: {
        fulfilment_mode: "both",
        pickup_point_name: "Arihant Jaipur",
        pickup_address_1: "12 Industrial Area",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
      },
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: {} }),
      points: [point()],
      routingActive: true,
      routingSellerId: "sel_1",
      coveredPoints: [point()],
    });
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0]).toContain("Pickup pincode routing is configured");
    expect(plan.saveInput).toBeNull();
  });

  it("routing-active rows still reject invalid pickup address cells when provided", () => {
    const plan = planFulfilmentRow({
      row: {
        fulfilment_mode: "both",
        pickup_point_name: "Broken",
        pickup_pincode: "123",
      },
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: {} }),
      points: [],
      routingActive: true,
      routingSellerId: "sel_1",
    });
    expect(plan.errors.length).toBeGreaterThan(0);
    expect(plan.errors.join(" ")).toContain("pickup_address_1 is required");
  });

  it("delivery_only ignores pickup cells and clears an existing pin", () => {
    const plan = planFulfilmentRow({
      row: {
        fulfilment_mode: "delivery_only",
        pickup_point_name: "Ignored Store",
        pickup_address_1: "Somewhere",
      },
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.saveInput).toEqual({
      mode: "delivery_only",
      pickup_point_by_seller: { sel_1: null },
    });
    expect(plan.cleared).toBe(true);
    expect(plan.effectivePinId).toBeNull();
  });

  it("clears every seller pickup pin when a multi-seller product switches to delivery_only", () => {
    const plan = planFulfilmentRow({
      row: { fulfilment_mode: "delivery_only" },
      sellerId: "sel_2",
      current: current({
        mode: "both",
        pickup_point_by_seller: { sel_1: "pp_1", sel_2: "pp_2" },
      }),
      points: [point(), point({ id: "pp_2", seller_id: "sel_2" })],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.cleared).toBe(true);
    expect(plan.effectivePinId).toBeNull();
    expect(plan.saveInput).toEqual({
      mode: "delivery_only",
      pickup_point_by_seller: { sel_1: null, sel_2: null },
    });

    // Even when the row's seller has no pin, pins assigned to other sellers clear.
    const otherSellerPinned = planFulfilmentRow({
      row: { fulfilment_mode: "delivery_only" },
      sellerId: "sel_2",
      current: current({
        mode: "both",
        pickup_point_by_seller: { sel_1: "pp_1" },
      }),
      points: [point()],
    });
    expect(otherSellerPinned.errors).toEqual([]);
    expect(otherSellerPinned.cleared).toBe(true);
    expect(otherSellerPinned.saveInput).toEqual({
      mode: "delivery_only",
      pickup_point_by_seller: { sel_1: null },
    });

    // Offerless rows have no resolved seller but still clear product-level pins.
    const offerless = planFulfilmentRow({
      row: { fulfilment_mode: "delivery_only" },
      sellerId: null,
      current: current({
        mode: "pickup_only",
        pickup_point_by_seller: { sel_1: "pp_1" },
      }),
      points: [point()],
    });
    expect(offerless.errors).toEqual([]);
    expect(offerless.cleared).toBe(true);
    expect(offerless.saveInput).toEqual({
      mode: "delivery_only",
      pickup_point_by_seller: { sel_1: null },
    });
  });

  it("requires pickup address details for both and pickup_only", () => {
    for (const mode of ["both", "pickup_only"]) {
      const missing = planFulfilmentRow({
        row: { fulfilment_mode: mode },
        sellerId: "sel_1",
        current: current(),
        points: [point()],
      });
      expect(missing.errors.join(" ")).toContain("pickup_point_name is required.");
      expect(missing.errors.join(" ")).toContain("pickup_address_1 is required.");
      expect(missing.errors.join(" ")).toContain("pickup_city is required.");
      expect(missing.errors.join(" ")).toContain("pickup_state must be a valid Indian state");
      expect(missing.errors.join(" ")).toContain("pickup_pincode must be a six-digit pincode.");
      expect(missing.saveInput).toBeNull();
    }

    // New products default to both and require the address unless delivery_only.
    const newRow = planFulfilmentRow({
      row: { variant_sku: "NEW-1" },
      sellerId: "sel_1",
      current: null,
      points: [],
    });
    expect(newRow.errors.join(" ")).toContain("pickup_point_name is required.");
  });

  it("reuses an existing active seller point with the same address", () => {
    const matched = planFulfilmentRow({
      row: {
        fulfilment_mode: "pickup_only",
        ...mainStoreAddress,
        pickup_address_2: "",
        pickup_phone: "",
        pickup_hours: "",
      },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(matched.errors).toEqual([]);
    expect(matched.matchedPointId).toBe("pp_1");
    expect(matched.pendingAddress).toBe(false);
    expect(matched.saveInput).toEqual({
      mode: "pickup_only",
      pickup_point_by_seller: { sel_1: "pp_1" },
    });

    // Same address on an inactive or foreign-seller point is not reused.
    const inactive = planFulfilmentRow({
      row: { fulfilment_mode: "both", ...mainStoreAddress },
      sellerId: "sel_1",
      current: current(),
      points: [point({ active: false })],
    });
    expect(inactive.matchedPointId).toBeNull();
    expect(inactive.pendingAddress).toBe(true);

    const foreign = planFulfilmentRow({
      row: { fulfilment_mode: "both", ...mainStoreAddress },
      sellerId: "sel_1",
      current: current(),
      points: [point({ seller_id: "sel_other" })],
    });
    expect(foreign.matchedPointId).toBeNull();
    expect(foreign.pendingAddress).toBe(true);
  });

  it("plans a new pickup point when no existing address matches", () => {
    const plan = planFulfilmentRow({
      row: {
        fulfilment_mode: "pickup_only",
        pickup_point_name: "New Store",
        pickup_address_1: "45 Market Road",
        pickup_city: "Jaipur",
        pickup_state: "rajasthan",
        pickup_pincode: "302001",
      },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.pendingAddress).toBe(true);
    expect(plan.effectivePinId).toBeNull();
    expect(plan.saveInput).toEqual({
      mode: "pickup_only",
      pickup_address: {
        seller_id: "sel_1",
        point_name: "New Store",
        address_1: "45 Market Road",
        address_2: null,
        city: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
        phone: null,
        hours: "10:00-19:00",
      },
    });
  });

  it("keeps exported matching rows informational and resolves changed addresses", () => {
    const exportedMatch = planFulfilmentRow({
      row: {
        fulfilment_mode: "both",
        ...mainStoreAddress,
        pickup_hours: "10:00-19:00",
      },
      sellerId: "sel_1",
      current: current({ pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(exportedMatch.errors).toEqual([]);
    expect(exportedMatch.informationalOnly).toBe(true);
    expect(exportedMatch.saveInput).toBeNull();
    // Informational rows still claim mode and pin so conflicting sibling rows
    // (for example delivery_only on another variant) are caught at Validate.
    expect(exportedMatch.modeSignature).toBe("both");
    expect(exportedMatch.assignmentSellerId).toBe("sel_1");
    expect(exportedMatch.pickupSignature).toContain('"action":"link"');
    expect(exportedMatch.pickupSignature).toContain('"pointId":"pp_1"');

    const changed = planFulfilmentRow({
      row: {
        pickup_point_name: "New Store",
        pickup_address_1: "99 Different Street",
        pickup_city: "Banswara",
        pickup_state: "Rajasthan",
        pickup_pincode: "327001",
      },
      sellerId: "sel_1",
      current: current({ pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(changed.errors).toEqual([]);
    expect(changed.pendingAddress).toBe(true);
    expect(changed.saveInput).toMatchObject({
      pickup_address: {
        seller_id: "sel_1",
        point_name: "New Store",
        address_1: "99 Different Street",
      },
    });
  });

  it("rejects removed pickup action/code columns", () => {
    expect(
      removedPickupColumnsInRows([
        { variant_sku: "SKU-1", pickup_address_action: "" },
        { variant_sku: "SKU-2", pickup_point_code: "main-store" },
      ]),
    ).toEqual(["pickup_address_action", "pickup_point_code"]);
    expect(removedPickupColumnsInRows([{ variant_sku: "SKU-1", pickup_city: "Jaipur" }])).toEqual([]);
    expect(PENDING_PICKUP_POINT).toBe("__pending_new__");
  });
});

function offer(overrides: Partial<ExistingOfferSnapshot> = {}): ExistingOfferSnapshot {
  return {
    offerId: "offer_1",
    sellerId: "sel_1",
    sellerName: "Seller One",
    variantId: "variant_1",
    sku: "SKU-1",
    listPriceMinor: 10000,
    gstInclusive: true,
    codAllowed: true,
    prices: [
      { id: "price_1", amount: 9000, currency_code: "inr", min_quantity: null, max_quantity: null },
    ],
    b2b: {
      configured: false,
      amount: null,
      listPriceMinor: null,
      moq: null,
      tiers: [],
      gstInclusive: true,
      startsAt: null,
      endsAt: null,
    },
    ...overrides,
  };
}

function snapshot(overrides: Partial<ExistingProductSnapshot> = {}): ExistingProductSnapshot {
  return {
    productId: "prod_1",
    variantId: "variant_1",
    sku: "SKU-1",
    title: "Existing Product",
    subtitle: "",
    description: "",
    categoryId: "cat_1",
    categoryName: "Cement",
    brand: "Brand",
    manufacturer: "",
    modelNumber: "",
    productType: "",
    hsnCode: "",
    unitOfMeasure: "",
    thumbnail: "https://img.example/1.jpg",
    tags: [],
    specifications: [],
    options: [],
    salesChannelIds: ["ch_1"],
    variants: [
      {
        id: "variant_1",
        title: "Default",
        sku: "SKU-1",
        details: "Details",
        imageUrl: "https://img.example/1.jpg",
        images: ["https://img.example/1.jpg"],
        videoUrl: null,
        videoDurationSeconds: null,
        sellerId: "sel_1",
        ean: "",
        upc: "",
        barcode: "",
        options: {},
      },
    ],
    variantOffers: [offer()],
    fulfilment: current(),
    pickupPoints: [point()],
    ...overrides,
  };
}

function ctx(): UpdatePlanContext {
  return {
    categoryIdByName: new Map([["cement", "cat_1"]]),
    sellerIdByName: new Map([["seller one", "sel_1"]]),
    sellerIdByLowerId: new Map([["sel_1", "sel_1"]]),
    sellersWithStockLocation: new Set(["sel_1"]),
    channels: [{ id: "ch_1", name: "Default Sales Channel", is_disabled: false }],
    configuredStorefrontId: null,
    b2bConfigured: false,
    offerSellerIdsForSku: new Set(["sel_1"]),
  };
}

describe("existing SKU planner fulfilment integration", () => {
  it("reuses an existing seller point by address for pickup_only", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        fulfilment_mode: "pickup_only",
        ...mainStoreAddress,
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.fulfilment).toEqual({
      mode: "pickup_only",
      pickup_point_by_seller: { sel_1: "pp_1" },
    });
    expect(plan.fulfilmentPlan?.matchedPointId).toBe("pp_1");
  });

  it("plans a new pickup point from address cells and clears it for delivery_only", () => {
    const created = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        fulfilment_mode: "both",
        pickup_point_name: "New Store",
        pickup_address_1: "45 Market Road",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
      },
      snapshot(),
      ctx(),
    );
    expect(created.errors).toEqual([]);
    expect(created.productInput?.fulfilment).toMatchObject({
      mode: "both",
      pickup_address: {
        seller_id: "sel_1",
        point_name: "New Store",
        pincode: "302001",
      },
    });
    expect(created.fulfilmentPlan?.pendingAddress).toBe(true);

    const cleared = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        fulfilment_mode: "delivery_only",
        pickup_city: "Ignored",
      },
      snapshot({
        fulfilment: current({
          mode: "both",
          pickup_point_by_seller: { sel_1: "pp_1" },
        }),
      }),
      ctx(),
    );
    expect(cleared.errors).toEqual([]);
    expect(cleared.productInput?.fulfilment).toEqual({
      mode: "delivery_only",
      pickup_point_by_seller: { sel_1: null },
    });
  });

  it("reports missing pickup address errors and drops the fulfilment payload", () => {
    const plan = planExistingSkuUpdate(
      { variant_sku: "SKU-1", fulfilment_mode: "pickup_only" },
      snapshot(),
      ctx(),
    );
    expect(plan.errors.join(" ")).toContain("pickup_point_name is required.");
    expect(plan.productInput?.fulfilment).toBeUndefined();
  });

  it("plans cod_allowed yes/no per offer and rejects invalid values", () => {
    expect(parseCodAllowedFlag("Yes").value).toBe(true);
    expect(parseCodAllowedFlag("no").value).toBe(false);
    expect(parseCodAllowedFlag("").value).toBeNull();
    expect(parseCodAllowedFlag("maybe").error).toContain("cod_allowed");
    // Contract is strictly yes/no; boolean/numeric aliases are rejected.
    for (const alias of ["true", "false", "1", "0", "y", "n"]) {
      expect(parseCodAllowedFlag(alias).error).toContain("must be yes or no");
    }

    const off = planExistingSkuUpdate(
      { variant_sku: "SKU-1", cod_allowed: "no" },
      snapshot(),
      ctx(),
    );
    expect(off.errors).toEqual([]);
    expect(off.codAllowed).toBe(false);
    expect(off.b2cPricing).toBeNull();
    expect(off.b2bPricing).toBeNull();

    const on = planExistingSkuUpdate(
      { variant_sku: "SKU-1", cod_allowed: "yes", b2c_selling_price: "95" },
      snapshot({ variantOffers: [offer({ codAllowed: false })] }),
      ctx(),
    );
    expect(on.errors).toEqual([]);
    expect(on.codAllowed).toBe(true);
    expect(on.b2cPricing?.prices[0].amount).toBe(9500);

    const invalid = planExistingSkuUpdate(
      { variant_sku: "SKU-1", cod_allowed: "maybe" },
      snapshot(),
      ctx(),
    );
    expect(invalid.errors.join(" ")).toContain("cod_allowed");

    // Blank cod_allowed on an existing offer means "keep current", not reset to yes.
    const keepCurrent = planExistingSkuUpdate(
      { variant_sku: "SKU-1" },
      snapshot({ variantOffers: [offer({ codAllowed: false })] }),
      ctx(),
    );
    expect(keepCurrent.errors).toEqual([]);
    expect(keepCurrent.codAllowed).toBeNull();
  });

  it("gives conflicting sibling-row plans different fulfilment signatures", () => {
    const sameProductPinned = current({
      mode: "both",
      pickup_point_by_seller: { sel_1: "pp_1" },
    });
    const retainBoth = planExistingSkuUpdate(
      { variant_sku: "SKU-1", fulfilment_mode: "both", ...mainStoreAddress },
      snapshot({ fulfilment: sameProductPinned, pickupPoints: [point()] }),
      ctx(),
    );
    const toDeliveryOnly = planExistingSkuUpdate(
      { variant_sku: "SKU-1", fulfilment_mode: "delivery_only" },
      snapshot({ fulfilment: sameProductPinned, pickupPoints: [point()] }),
      ctx(),
    );
    expect(retainBoth.errors).toEqual([]);
    expect(toDeliveryOnly.errors).toEqual([]);
    expect(retainBoth.fulfilmentPlan?.modeSignature).toBe("both");
    expect(toDeliveryOnly.fulfilmentPlan?.modeSignature).toBe("delivery_only");
    expect(retainBoth.fulfilmentPlan?.pickupSignature).not.toBe(
      toDeliveryOnly.fulfilmentPlan?.pickupSignature,
    );
  });
});

describe("master export fulfilment columns", () => {
  it("includes new pickup columns and cod_allowed, and removes action/code", () => {
    for (const column of [
      "cod_allowed",
      "fulfilment_mode",
      "pickup_point_name",
      "pickup_address_1",
      "pickup_address_2",
      "pickup_city",
      "pickup_state",
      "pickup_pincode",
      "pickup_phone",
      "pickup_hours",
    ]) {
      expect(MASTER_DATA_COLUMNS).toContain(column);
    }
    expect(MASTER_DATA_COLUMNS).not.toContain("pickup_address_action");
    expect(MASTER_DATA_COLUMNS).not.toContain("pickup_point_code");
    expect(new Set(MASTER_DATA_COLUMNS).size).toBe(MASTER_DATA_COLUMNS.length);
    expect(MASTER_DATA_COLUMNS.indexOf("channel") + 1).toBe(
      MASTER_DATA_COLUMNS.indexOf("cod_allowed"),
    );
    expect(MASTER_DATA_COLUMNS.indexOf("cod_allowed") + 1).toBe(
      MASTER_DATA_COLUMNS.indexOf("fulfilment_mode"),
    );
  });

  it("exports mode, address cells and cod_allowed for round-trip", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_1",
          title: "Product",
          status: "published",
          metadata: {
            buildkart_fulfilment: {
              version: 1,
              mode: "pickup_only",
              pickup_point_by_seller: { sel_1: "pp_1" },
            },
          },
          categories: [{ id: "cat_1", name: "Cement" }],
          tags: [],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [{ id: "variant_1", product_id: "prod_1", title: "Default", sku: "SKU-1", metadata: {} }],
      offers: [
        {
          id: "offer_1",
          product_id: "prod_1",
          variant_id: "variant_1",
          seller_id: "sel_1",
          sku: "SKU-1",
          metadata: { cod_allowed: false },
          prices: [{ amount: 9000, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map(),
      stock: {
        locationBySeller: new Map([["sel_1", "loc_1"]]),
        itemBySku: new Map([["SKU-1", "iitem_1"]]),
        levelByItemLocation: new Map([["iitem_1:loc_1", 5]]),
      },
      readiness: new Map(),
      pickupPoints: [point()],
    };
    const rows = buildMasterRows(data);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      cod_allowed: "no",
      fulfilment_mode: "pickup_only",
      pickup_point_name: "Main Store",
      pickup_address_1: "12 Industrial Area",
      pickup_city: "Banswara",
      pickup_state: "Rajasthan",
      pickup_pincode: "327001",
      pickup_hours: "10:00-19:00",
    });
    expect(rows[0].pickup_point_code).toBeUndefined();
    expect(rows[0].pickup_address_action).toBeUndefined();
    const csv = masterRowsToCsv(rows);
    expect(csv.split("\n")[0]).toContain("cod_allowed");
    expect(csv.split("\n")[0]).not.toContain("pickup_address_action");
    expect(csv.split("\n")[0]).not.toContain("pickup_point_code");
  });

  it("leaves legacy unpinned both rows blank so the exported master round-trips Validate", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_legacy",
          title: "Legacy Product",
          status: "published",
          metadata: {
            buildkart_fulfilment: {
              version: 1,
              mode: "both",
              pickup_point_by_seller: {},
            },
          },
          categories: [{ id: "cat_1", name: "Cement" }],
          tags: [],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [
        { id: "variant_1", product_id: "prod_legacy", title: "Default", sku: "SKU-LEGACY", metadata: {} },
        { id: "variant_2", product_id: "prod_legacy", title: "No offer", sku: "SKU-NOOFFER", metadata: {} },
      ],
      offers: [
        {
          id: "offer_1",
          product_id: "prod_legacy",
          variant_id: "variant_1",
          seller_id: "sel_1",
          sku: "SKU-LEGACY",
          metadata: {},
          prices: [{ amount: 9000, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map(),
      stock: {
        locationBySeller: new Map([["sel_1", "loc_1"]]),
        itemBySku: new Map([["SKU-LEGACY", "iitem_1"]]),
        levelByItemLocation: new Map([["iitem_1:loc_1", 5]]),
      },
      readiness: new Map(),
      pickupPoints: [],
    };
    const rows = buildMasterRows(data);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.fulfilment_mode).toBe("");
      expect(row.pickup_point_name).toBe("");
      expect(row.pickup_address_1).toBe("");
    }
    // Selling price without list_price_minor metadata exports a valid list price
    // equal to the selling price rather than a blank that fails pricing validation.
    expect(rows[0].b2c_selling_price).toBe("90");
    expect(rows[0].b2c_list_price).toBe("90");
    // Re-importing the exported row leaves the existing product untouched and valid.
    const plan = planFulfilmentRow({
      row: rows[0] as Record<string, string>,
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: {} }),
      points: [],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.provided).toBe(false);
    expect(plan.saveInput).toBeNull();
    // Full SKU planner (pricing + fulfilment) accepts the exported row.
    const fullPlan = planExistingSkuUpdate(
      rows[0] as Record<string, string>,
      snapshot({
        productId: "prod_legacy",
        sku: "SKU-LEGACY",
        variants: [
          {
            id: "variant_1",
            title: "Default",
            sku: "SKU-LEGACY",
            details: "Details",
            imageUrl: "https://img.example/1.jpg",
            images: ["https://img.example/1.jpg"],
            videoUrl: null,
            videoDurationSeconds: null,
            sellerId: "sel_1",
            ean: "",
            upc: "",
            barcode: "",
            options: {},
          },
        ],
        variantOffers: [
          offer({
            sku: "SKU-LEGACY",
            listPriceMinor: null,
          }),
        ],
      }),
      ctx(),
    );
    expect(fullPlan.errors).toEqual([]);
    expect(fullPlan.fulfilmentPlan?.provided).toBe(false);
    // With a pinned pickup point the exported row restores both mode + address
    // and is informational only on re-import.
    const pinnedRows = buildMasterRows({
      ...data,
      products: [
        {
          ...data.products[0],
          metadata: {
            buildkart_fulfilment: {
              version: 1,
              mode: "both",
              pickup_point_by_seller: { sel_1: "pp_1" },
            },
          },
        },
      ],
      pickupPoints: [point()],
    });
    expect(pinnedRows[0].fulfilment_mode).toBe("both");
    expect(pinnedRows[0].pickup_point_name).toBe("Main Store");
    const pinnedPlan = planFulfilmentRow({
      row: pinnedRows[0] as Record<string, string>,
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(pinnedPlan.errors).toEqual([]);
    expect(pinnedPlan.informationalOnly).toBe(true);
    expect(pinnedPlan.modeSignature).toBe("both");
  });

  it("exports unpinned pickup_only rows blank so coverage-backed products round-trip", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_pickup",
          title: "Coverage Pickup Product",
          status: "published",
          metadata: {
            buildkart_fulfilment: {
              version: 1,
              mode: "pickup_only",
              pickup_point_by_seller: {},
            },
          },
          categories: [{ id: "cat_1", name: "Cement" }],
          tags: [],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [
        { id: "variant_1", product_id: "prod_pickup", title: "Default", sku: "SKU-PICKUP", metadata: {} },
      ],
      offers: [
        {
          id: "offer_1",
          product_id: "prod_pickup",
          variant_id: "variant_1",
          seller_id: "sel_1",
          sku: "SKU-PICKUP",
          metadata: {},
          prices: [{ amount: 9000, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map(),
      stock: {
        locationBySeller: new Map([["sel_1", "loc_1"]]),
        itemBySku: new Map([["SKU-PICKUP", "iitem_1"]]),
        levelByItemLocation: new Map([["iitem_1:loc_1", 5]]),
      },
      readiness: new Map(),
      pickupPoints: [],
    };
    const rows = buildMasterRows(data);
    expect(rows).toHaveLength(1);
    expect(rows[0].fulfilment_mode).toBe("");
    expect(rows[0].pickup_point_name).toBe("");
    const plan = planFulfilmentRow({
      row: rows[0] as Record<string, string>,
      sellerId: "sel_1",
      current: current({ mode: "pickup_only", pickup_point_by_seller: {} }),
      points: [],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.provided).toBe(false);
    expect(plan.saveInput).toBeNull();
    expect(plan.effectiveMode).toBe("pickup_only");
  });
});
