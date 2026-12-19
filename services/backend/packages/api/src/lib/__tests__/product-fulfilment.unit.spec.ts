import {
  PENDING_PICKUP_POINT,
  canonicalIndianState,
  parseFulfilmentModeCell,
  parseProductFulfilmentMetadata,
  parsePickupAddressActionCell,
  publicProductFulfilment,
  sanitizePublicProductMetadata,
  validatePickupAddress,
} from "../product-fulfilment";
import {
  planFulfilmentRow,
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
    expect(parsePickupAddressActionCell("Link").value).toBe("link");
    expect(parsePickupAddressActionCell("nope").error).toBeTruthy();
    expect(canonicalIndianState("delhi")).toBe("Delhi");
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
  });
});

describe("CSV fulfilment row planner", () => {
  it("leaves fulfilment untouched when every cell is blank", () => {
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

  it("changes mode only while keeping the existing pickup assignment", () => {
    const plan = planFulfilmentRow({
      row: { fulfilment_mode: "delivery_only" },
      sellerId: "sel_1",
      current: current({ mode: "both", pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.saveInput).toEqual({ mode: "delivery_only" });
    expect(plan.effectiveMode).toBe("delivery_only");
  });

  it("links an existing seller point and rejects missing, inactive or foreign codes", () => {
    const linked = planFulfilmentRow({
      row: {
        fulfilment_mode: "pickup_only",
        pickup_address_action: "link",
        pickup_point_code: "main-store",
      },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(linked.errors).toEqual([]);
    expect(linked.saveInput).toEqual({
      mode: "pickup_only",
      pickup_point_by_seller: { sel_1: "pp_1" },
    });
    expect(linked.effectivePinId).toBe("pp_1");

    const missing = planFulfilmentRow({
      row: { pickup_address_action: "link", pickup_point_code: "nope" },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(missing.errors.join(" ")).toContain("was not found");

    const inactive = planFulfilmentRow({
      row: { pickup_address_action: "link", pickup_point_code: "main-store" },
      sellerId: "sel_1",
      current: current(),
      points: [point({ active: false })],
    });
    expect(inactive.errors.join(" ")).toContain("inactive");

    const foreign = planFulfilmentRow({
      row: { pickup_address_action: "link", pickup_point_code: "main-store" },
      sellerId: "sel_1",
      current: current(),
      points: [point({ seller_id: "sel_other" })],
    });
    expect(foreign.errors.join(" ")).toContain("was not found");
  });

  it("replaces with a validated address block and clears an assignment", () => {
    const replaced = planFulfilmentRow({
      row: {
        fulfilment_mode: "pickup_only",
        pickup_address_action: "replace",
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
    expect(replaced.errors).toEqual([]);
    expect(replaced.pendingAddress).toBe(true);
    expect(replaced.saveInput).toEqual({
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

    const cleared = planFulfilmentRow({
      row: { pickup_address_action: "clear" },
      sellerId: "sel_1",
      current: current({ pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(cleared.errors).toEqual([]);
    expect(cleared.saveInput).toEqual({ pickup_point_by_seller: { sel_1: null } });
    expect(cleared.effectivePinId).toBeNull();
  });

  it("rejects address cells without an action on create and changed cells on update", () => {
    const created = planFulfilmentRow({
      row: { pickup_point_name: "New Store", pickup_address_1: "45 Market Road" },
      sellerId: "sel_1",
      current: null,
      points: [],
    });
    expect(created.errors.join(" ")).toContain("pickup_address_action is required");

    const exportedMatch = planFulfilmentRow({
      row: {
        fulfilment_mode: "both",
        pickup_point_code: "main-store",
        pickup_point_name: "Main Store",
        pickup_address_1: "12 Industrial Area",
        pickup_city: "Banswara",
        pickup_state: "Rajasthan",
        pickup_pincode: "327001",
        pickup_hours: "10:00-19:00",
      },
      sellerId: "sel_1",
      current: current({ pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(exportedMatch.errors).toEqual([]);
    expect(exportedMatch.saveInput).toBeNull();
    expect(exportedMatch.informationalOnly).toBe(true);

    const changedWithoutAction = planFulfilmentRow({
      row: { pickup_address_1: "99 Different Street" },
      sellerId: "sel_1",
      current: current({ pickup_point_by_seller: { sel_1: "pp_1" } }),
      points: [point()],
    });
    expect(changedWithoutAction.errors.join(" ")).toContain("without pickup_address_action");
  });

  it("validates address fields and rejects conflicting link columns", () => {
    const badAddress = planFulfilmentRow({
      row: { pickup_address_action: "replace", pickup_point_name: "Only name" },
      sellerId: "sel_1",
      current: current(),
      points: [],
    });
    expect(badAddress.errors.length).toBeGreaterThanOrEqual(3);
    expect(badAddress.saveInput).toBeNull();

    const linkWithAddress = planFulfilmentRow({
      row: {
        pickup_address_action: "link",
        pickup_point_code: "main-store",
        pickup_address_1: "12 Industrial Area",
      },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(linkWithAddress.errors.join(" ")).toContain("Address columns are not allowed");

    const clearWithCode = planFulfilmentRow({
      row: { pickup_address_action: "clear", pickup_point_code: "main-store" },
      sellerId: "sel_1",
      current: current(),
      points: [point()],
    });
    expect(clearWithCode.errors.join(" ")).toContain("Remove pickup point/address columns");

    const clearOnCreate = planFulfilmentRow({
      row: { pickup_address_action: "clear" },
      sellerId: "sel_1",
      current: null,
      points: [],
    });
    expect(clearOnCreate.errors.join(" ")).toContain("existing product");
  });

  it("marks pending replacement pins for readiness checks", () => {
    const plan = planFulfilmentRow({
      row: {
        pickup_address_action: "replace",
        pickup_point_name: "New Store",
        pickup_address_1: "45 Market Road",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
      },
      sellerId: "sel_1",
      current: current(),
      points: [],
    });
    expect(plan.pendingAddress).toBe(true);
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
  it("passes a link change into the studio save input", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        fulfilment_mode: "pickup_only",
        pickup_address_action: "link",
        pickup_point_code: "main-store",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.fulfilment).toEqual({
      mode: "pickup_only",
      pickup_point_by_seller: { sel_1: "pp_1" },
    });
    expect(plan.fulfilmentPlan?.effectivePinId).toBe("pp_1");
  });

  it("passes a replacement address into the studio save input", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        pickup_address_action: "replace",
        pickup_point_name: "New Store",
        pickup_address_1: "45 Market Road",
        pickup_city: "Jaipur",
        pickup_state: "Rajasthan",
        pickup_pincode: "302001",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.fulfilment).toMatchObject({
      pickup_address: {
        seller_id: "sel_1",
        point_name: "New Store",
        pincode: "302001",
      },
    });
    expect(plan.fulfilmentPlan?.pendingAddress).toBe(true);
  });

  it("reports fulfilment errors without dropping the rest of the plan", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        pickup_address_action: "link",
        pickup_point_code: "missing-code",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors.join(" ")).toContain("was not found");
    expect(plan.productInput?.fulfilment).toBeUndefined();
  });
});

describe("master export fulfilment columns", () => {
  it("includes the pickup CSV columns and exported data columns in order", () => {
    for (const column of [
      "fulfilment_mode",
      "pickup_address_action",
      "pickup_point_code",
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
    expect(new Set(MASTER_DATA_COLUMNS).size).toBe(MASTER_DATA_COLUMNS.length);
    expect(MASTER_DATA_COLUMNS.indexOf("channel") + 1).toBe(
      MASTER_DATA_COLUMNS.indexOf("fulfilment_mode"),
    );
  });

  it("exports mode and seller-assigned point cells with a blank action for round-trip", () => {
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
          metadata: {},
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
      fulfilment_mode: "pickup_only",
      pickup_address_action: "",
      pickup_point_code: "main-store",
      pickup_point_name: "Main Store",
      pickup_address_1: "12 Industrial Area",
      pickup_city: "Banswara",
      pickup_state: "Rajasthan",
      pickup_pincode: "327001",
      pickup_hours: "10:00-19:00",
    });
    const csv = masterRowsToCsv(rows);
    expect(csv.split("\n")[0]).toContain("fulfilment_mode");
    expect(csv.split("\n")[0]).toContain("pickup_address_action");
  });
});
