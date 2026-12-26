import {
  MASTER_COLUMNS,
  MASTER_DATA_COLUMNS,
  MASTER_STATUS_COLUMNS,
  buildMasterRows,
  csvEscape,
  majorString,
  masterRowsToCsv,
  specificationsCell,
  tiersCell,
  type MasterBulkData,
} from "../product-master-export";
import type {
  PickupCoverageRowRecord,
  PickupPointRecord,
} from "../pickup-points";

describe("product master export formatting", () => {
  it("has the import data columns plus status columns", () => {
    expect(MASTER_DATA_COLUMNS).toContain("variant_sku");
    expect(MASTER_DATA_COLUMNS).toContain("b2c_gst_inclusive");
    expect(MASTER_DATA_COLUMNS).toContain("seller");
    expect(MASTER_DATA_COLUMNS.indexOf("b2c_gst_inclusive")).toBe(
      MASTER_DATA_COLUMNS.indexOf("b2c_selling_price") + 1,
    );
    expect(MASTER_STATUS_COLUMNS).toEqual([
      "product_status",
      "lifecycle_state",
      "b2c_live",
      "b2b_live",
      "readiness_blockers",
      "status_note",
      "image_count",
      "has_video",
    ]);
    expect(MASTER_DATA_COLUMNS).toEqual(
      expect.arrayContaining([
        "image_url_1",
        "image_url_2",
        "image_url_3",
        "video_url",
        "pickup_service_pincodes",
        "pickup_routing_active",
        "image_file_1",
        "image_file_2",
        "image_file_3",
        "video_file",
      ]),
    );
    expect(MASTER_COLUMNS.length).toBe(MASTER_DATA_COLUMNS.length + MASTER_STATUS_COLUMNS.length);
  });

  it("formats minor units as major-unit cells", () => {
    expect(majorString(32500)).toBe("325");
    expect(majorString(9050)).toBe("90.5");
    expect(majorString(null)).toBe("");
    expect(majorString(undefined)).toBe("");
  });

  it("formats specifications and B2B tiers in the import grammar", () => {
    expect(
      specificationsCell([
        { name: "Material", value: "PPR", unit: "grade" },
        { name: "Length", value: "3 m", unit: "" },
        { name: "", value: "ignored", unit: "" },
      ]),
    ).toBe("Material=PPR=grade|Length=3 m");
    expect(
      tiersCell([
        { min_quantity: 5, amount: 95000 },
        { min_quantity: 10, amount: 90000 },
      ]),
    ).toBe("5:950|10:900");
  });

  it("escapes CSV cells and outputs the header plus rows", () => {
    expect(csvEscape("plain")).toBe("plain");
    expect(csvEscape('a,"b"')).toBe('"a,""b"""');
    expect(csvEscape("line1\nline2")).toBe('"line1\nline2"');

    const csv = masterRowsToCsv([
      {
        product_title: 'Pipe, 25mm "heavy"',
        variant_sku: "SKU-1",
        description: "line1\nline2",
        status_note: "out of stock; missing price",
      },
    ]);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe(MASTER_COLUMNS.join(","));
    expect(csv).toContain('"Pipe, 25mm ""heavy"""');
    expect(csv).toContain('"line1\nline2"');
    expect(csv).toContain("out of stock; missing price");
  });

  it("round-trips exact channels, finite B2B tier bounds and unpriced offers", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_a",
          title: "Wiring Cable",
          status: "published",
          metadata: {},
          categories: [{ id: "cat_1", name: "Electrical" }],
          sales_channels: [
            { id: "sc_custom", name: "Contractors" },
            { id: "sc_b2b", name: "B2B Trade" },
          ],
        },
        {
          id: "prod_b",
          title: "Unassigned Draft",
          status: "draft",
          metadata: {},
          categories: [{ id: "cat_1", name: "Electrical" }],
          sales_channels: [],
        },
      ],
      attributes: [],
      variants: [
        { id: "v_a", product_id: "prod_a", title: "Default", sku: "CABLE-1", metadata: { buildkart_variant_details: "Copper" } },
        { id: "v_b", product_id: "prod_b", title: "Default", sku: "DRAFT-1", metadata: { buildkart_variant_details: "Draft" } },
      ],
      offers: [
        {
          id: "offer_a",
          seller_id: "sel_1",
          variant_id: "v_a",
          product_id: "prod_a",
          sku: "CABLE-1",
          metadata: { list_price_minor: 18000, gst_inclusive: true },
          prices: [{ amount: 15000, currency_code: "inr", min_quantity: null }],
        },
        {
          id: "offer_b",
          seller_id: "sel_1",
          variant_id: "v_b",
          product_id: "prod_b",
          sku: "DRAFT-1",
          metadata: { list_price_minor: 9000, gst_inclusive: false },
          prices: [],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map([
        [
          "offer_a",
          {
            id: "pl_1",
            title: "BuildKart B2B Studio offer_a",
            metadata: { moq: 5, list_price_minor: 13000 },
            prices: [
              { amount: 120, currency_code: "inr", min_quantity: null },
              { amount: 110, currency_code: "inr", min_quantity: 10, max_quantity: 20 },
            ],
          },
        ],
      ]),
      stock: {
        locationBySeller: new Map(),
        itemBySku: new Map(),
        levelByItemLocation: new Map(),
      },
      readiness: new Map(),
    };
    const rows = buildMasterRows(data);
    const cable = rows.find((row) => row.variant_sku === "CABLE-1")!;
    expect(cable.channel).toBe("Contractors;B2B Trade");
    expect(cable.b2b_tiers).toBe("10:110:20");
    expect(cable.b2c_gst_inclusive).toBe("yes");
    const draft = rows.find((row) => row.variant_sku === "DRAFT-1")!;
    expect(draft.channel).toBe("");
    expect(draft.b2c_list_price).toBe("");
    expect(draft.b2c_selling_price).toBe("");
    expect(draft.b2c_gst_inclusive).toBe("");
  });

  it("builds rows from bulk data with prices, B2B tiers, stock and readiness columns", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_1",
          title: "Capacitor 8 uF",
          subtitle: "Motor run",
          description: "Desc",
          status: "published",
          thumbnail: "https://img/a.jpg",
          hs_code: "8532",
          metadata: {
            brand: "EPCOS",
            manufacturer: "TDK",
            model_number: "M8",
            product_type: "Capacitor",
            hsn_code: "8532",
            unit_of_measure: "piece",
          },
          categories: [{ id: "cat_1", name: "Motor Run Capacitors" }],
          tags: [{ value: "epcos" }, { value: "440v" }],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
          product_attribute_values: [
            { name: "8 µF", attribute: { id: "attr_1" } },
            { name: "440 V AC", attribute: { id: "attr_2" } },
          ],
        },
        {
          id: "prod_2",
          title: "Unpriced product",
          status: "draft",
          metadata: {},
          categories: [{ id: "cat_1", name: "Cement" }],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [
        { id: "attr_1", product_id: "prod_1", name: "Capacitance", metadata: { buildkart_studio: true, unit: "", studio_order: 1 }, rank: 1 },
        { id: "attr_2", product_id: "prod_1", name: "Rated Voltage", metadata: { buildkart_studio: true, unit: "", studio_order: 2 }, rank: 2 },
      ],
      variants: [
        {
          id: "variant_1",
          product_id: "prod_1",
          title: "Default",
          sku: "EPCOS-8MFD",
          metadata: {
            buildkart_variant_details: "8 µF, 440 V",
            buildkart_variant_images: ["https://img/a.jpg", "https://img/b.jpg", "https://img/c.jpg"],
            buildkart_variant_video_url: "https://media.example/v.mp4",
            buildkart_variant_video_duration_seconds: 5,
          },
        },
        { id: "variant_2", product_id: "prod_2", title: "Default", sku: "NO-PRICE-1", metadata: { buildkart_variant_details: "Details" } },
      ],
      offers: [
        {
          id: "offer_1",
          seller_id: "sel_1",
          variant_id: "variant_1",
          product_id: "prod_1",
          sku: "EPCOS-8MFD",
          metadata: { list_price_minor: 18000, gst_inclusive: true },
          prices: [{ amount: 15000, currency_code: "inr", min_quantity: null }],
        },
        {
          id: "offer_2",
          seller_id: "sel_1",
          variant_id: "variant_2",
          product_id: "prod_2",
          sku: "NO-PRICE-1",
          metadata: {},
          prices: [],
        },
      ],
      sellerNames: new Map([["sel_1", "BuildMaster Supplies"]]),
      b2bLists: new Map([
        [
          "offer_1",
          {
            id: "plist_1",
            title: "BuildKart B2B Studio offer_1",
            metadata: { list_price_minor: 16500, moq: 10 },
            prices: [
              { amount: 140, currency_code: "inr", min_quantity: null },
              { amount: 135, currency_code: "inr", min_quantity: 20 },
              { amount: 140, currency_code: "inr", min_quantity: 10 },
            ],
          },
        ],
      ]),
      stock: {
        locationBySeller: new Map([["sel_1", "loc_1"]]),
        itemBySku: new Map([["EPCOS-8MFD", "item_1"]]),
        levelByItemLocation: new Map([["item_1:loc_1", 25]]),
      },
      readiness: new Map([
        ["prod_1", { b2c: { evaluated: true, visible: true }, b2b: { evaluated: true, enabled: false, visible: false } }],
        ["prod_2", { b2c: { evaluated: true, visible: false, blocker: { message: "No positive B2C price is saved for this seller offer." } } }],
      ]),
    };

    const rows = buildMasterRows(data);
    expect(rows.map((r) => r.variant_sku)).toEqual(["EPCOS-8MFD", "NO-PRICE-1"]);
    expect(rows[0]).toMatchObject({
      product_title: "Capacitor 8 uF",
      category: "Motor Run Capacitors",
      tags: "epcos;440v",
      specifications: "Capacitance=8 µF|Rated Voltage=440 V AC",
      variant_description: "8 µF, 440 V",
      image_url_1: "https://img/a.jpg",
      image_url_2: "https://img/b.jpg",
      image_url_3: "https://img/c.jpg",
      video_url: "https://media.example/v.mp4",
      image_count: "3",
      has_video: "yes",
      seller: "BuildMaster Supplies",
      b2c_list_price: "180",
      b2c_selling_price: "150",
      b2c_gst_inclusive: "yes",
      b2b_list_price: "165",
      b2b_selling_price: "140",
      b2b_moq: "10",
      b2b_tiers: "10:140|20:135",
      stock_quantity: "25",
      channel: "Default Sales Channel",
      product_status: "published",
      b2c_live: "yes",
      b2b_live: "no",
      readiness_blockers: "0",
      status_note: "",
    });
    expect(rows[1]).toMatchObject({
      product_status: "draft",
      b2c_live: "no",
      b2b_live: "no",
      readiness_blockers: "1",
      status_note: "No positive B2C price is saved for this seller offer.",
      b2c_list_price: "",
      b2b_list_price: "",
      stock_quantity: "",
      image_url_1: "",
      video_url: "",
      image_count: "0",
      has_video: "no",
    });
  });

  it("exports explicit SKU pickup routes, including multiple points and defaults", () => {
    const point = (
      id: string,
      address: string,
      pincode: string,
    ): PickupPointRecord => ({
      id,
      seller_id: "sel_1",
      code: id,
      name: id,
      address_1: address,
      address_2: null,
      city: "Banswara",
      state: "Rajasthan",
      pincode,
      phone: null,
      hours: "10:00-19:00",
      active: true,
    });
    const pointA = point("pp_a", "12 Main Road", "303302");
    const pointB = point("pp_b", "55 New Street", "302001");
    const pointC = point("pp_c", "99 Inactive Road", "302009");
    const coverage = (
      id: string,
      pointRecord: PickupPointRecord,
      sku: string | null,
      pincode: string | null,
      active = true,
    ): PickupCoverageRowRecord => ({
      id,
      seller_id: "sel_1",
      sku,
      customer_pincode: pincode,
      pickup_point_id: pointRecord.id,
      active,
      batch_id: null,
      point: pointRecord,
    });
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_1",
          title: "Multi-point Item",
          status: "published",
          metadata: {},
          categories: [{ id: "cat_1", name: "Electrical" }],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [
        {
          id: "v_1",
          product_id: "prod_1",
          title: "Default",
          sku: "SKU-MULTI",
          metadata: { buildkart_variant_details: "Details" },
        },
      ],
      offers: [
        {
          id: "offer_1",
          seller_id: "sel_1",
          variant_id: "v_1",
          product_id: "prod_1",
          sku: "SKU-MULTI",
          metadata: { list_price_minor: 10000, gst_inclusive: true },
          prices: [{ amount: 9000, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map(),
      stock: {
        locationBySeller: new Map(),
        itemBySku: new Map(),
        levelByItemLocation: new Map(),
      },
      readiness: new Map(),
      pickupPoints: [pointA, pointB],
      pickupCoverage: [
        coverage("c1", pointA, "SKU-MULTI", null),
        coverage("c2", pointA, "SKU-MULTI", "302001"),
        coverage("c3", pointA, "SKU-MULTI", "302002"),
        coverage("c4", pointB, "SKU-MULTI", "327001"),
        coverage("c6", pointC, "SKU-MULTI", "302009", false),
        // Inherited seller-wide coverage stays implicit, not duplicated onto the SKU.
        coverage("c5", pointA, null, "303302"),
      ],
    };
    const rows = buildMasterRows(data);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      variant_sku: "SKU-MULTI",
      seller: "Seller One",
      product_title: "Multi-point Item",
      pickup_point_name: "pp_a",
      pickup_address_1: "12 Main Road",
      pickup_service_pincodes: "ALL",
      pickup_routing_active: "yes",
    });
    expect(rows[1]).toMatchObject({
      variant_sku: "SKU-MULTI",
      seller: "Seller One",
      pickup_point_name: "pp_a",
      pickup_service_pincodes: "302001-302002",
      pickup_routing_active: "yes",
    });
    expect(rows[1].product_title ?? "").toBe("");
    expect(rows[1].b2c_selling_price ?? "").toBe("");
    expect(rows[2]).toMatchObject({
      variant_sku: "SKU-MULTI",
      seller: "Seller One",
      pickup_point_name: "pp_b",
      pickup_address_1: "55 New Street",
      pickup_service_pincodes: "327001",
      pickup_routing_active: "yes",
    });
    expect(rows[2].product_title ?? "").toBe("");
    expect(rows[3]).toMatchObject({
      variant_sku: "SKU-MULTI",
      seller: "Seller One",
      pickup_point_name: "pp_c",
      pickup_address_1: "99 Inactive Road",
      pickup_service_pincodes: "302009",
      pickup_routing_active: "no",
    });
  });

  it("does not export stale SKU pickup coverage on a delivery_only product", () => {
    const point: PickupPointRecord = {
      id: "pp_old",
      seller_id: "sel_1",
      code: "OLD",
      name: "Old Point",
      address_1: "12 Old Road",
      address_2: null,
      city: "Banswara",
      state: "Rajasthan",
      pincode: "303302",
      phone: null,
      hours: "10:00-19:00",
      active: true,
    };
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_delivery",
          title: "Delivery Only Item",
          status: "published",
          metadata: {
            buildkart_fulfilment: {
              version: 1,
              mode: "delivery_only",
              pickup_point_by_seller: {},
            },
          },
          categories: [{ id: "cat_1", name: "Electrical" }],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [
        {
          id: "v_del",
          product_id: "prod_delivery",
          title: "Default",
          sku: "SKU-DELIVERY",
          metadata: { buildkart_variant_details: "Details" },
        },
      ],
      offers: [
        {
          id: "offer_del",
          seller_id: "sel_1",
          variant_id: "v_del",
          product_id: "prod_delivery",
          sku: "SKU-DELIVERY",
          metadata: { list_price_minor: 10000, gst_inclusive: true },
          prices: [{ amount: 9000, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map(),
      stock: {
        locationBySeller: new Map(),
        itemBySku: new Map(),
        levelByItemLocation: new Map(),
      },
      readiness: new Map(),
      pickupPoints: [point],
      pickupCoverage: [
        {
          id: "c_del",
          seller_id: "sel_1",
          sku: "SKU-DELIVERY",
          customer_pincode: "302001",
          pickup_point_id: point.id,
          active: true,
          batch_id: null,
          point,
        },
      ],
    };
    const rows = buildMasterRows(data);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      variant_sku: "SKU-DELIVERY",
      fulfilment_mode: "delivery_only",
      pickup_point_name: "",
      pickup_service_pincodes: "",
      pickup_routing_active: "",
    });
  });

  it("formats decimal B2B price-list rows and tiers as rupee cells", () => {
    const data: MasterBulkData = {
      products: [
        {
          id: "prod_decimal",
          title: "Action Tesa Boilo Board",
          status: "published",
          metadata: {},
          categories: [{ id: "cat_1", name: "Plywood" }],
          sales_channels: [{ id: "ch_1", name: "Default Sales Channel" }],
        },
      ],
      attributes: [],
      variants: [
        {
          id: "v_decimal",
          product_id: "prod_decimal",
          title: "Default",
          sku: "2MY47",
          metadata: { buildkart_variant_details: "Board details" },
        },
      ],
      offers: [
        {
          id: "offer_decimal",
          seller_id: "sel_1",
          variant_id: "v_decimal",
          product_id: "prod_decimal",
          sku: "2MY47",
          metadata: { list_price_minor: 541100, gst_inclusive: true },
          prices: [{ amount: 466450, currency_code: "inr", min_quantity: null }],
        },
      ],
      sellerNames: new Map([["sel_1", "Seller One"]]),
      b2bLists: new Map([
        [
          "offer_decimal",
          {
            id: "pl_decimal",
            title: "BuildKart B2B Studio offer_decimal",
            metadata: { moq: 2, list_price_minor: 514045 },
            prices: [
              { amount: "4664.50", currency_code: "inr", min_quantity: null },
              { amount: "4524.57", currency_code: "inr", min_quantity: 2, max_quantity: 10 },
              { amount: "4388.83", currency_code: "inr", min_quantity: 11, max_quantity: 50 },
            ],
          },
        ],
      ]),
      stock: {
        locationBySeller: new Map(),
        itemBySku: new Map(),
        levelByItemLocation: new Map(),
      },
      readiness: new Map(),
    };

    const rows = buildMasterRows(data);
    expect(rows[0]).toMatchObject({
      b2c_list_price: "5411",
      b2c_selling_price: "4664.5",
      b2b_list_price: "5140.45",
      b2b_selling_price: "4664.5",
      b2b_moq: "2",
      b2b_tiers: "2:4524.57|11:4388.83:50",
    });
  });
});
