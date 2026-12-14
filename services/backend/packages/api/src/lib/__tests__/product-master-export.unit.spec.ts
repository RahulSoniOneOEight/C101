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
    ]);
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
        { id: "variant_1", product_id: "prod_1", title: "Default", sku: "EPCOS-8MFD", metadata: { buildkart_variant_details: "8 µF, 440 V", buildkart_variant_image_url: "https://img/v.jpg" } },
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
      variant_image_url: "https://img/v.jpg",
      seller: "BuildMaster Supplies",
      b2c_list_price: "180",
      b2c_selling_price: "150",
      b2c_gst_inclusive: "yes",
      b2b_list_price: "165",
      b2b_selling_price: "140",
      b2b_moq: "10",
      b2b_tiers: "10:140|20:135",
      stock_quantity: "25",
      channel: "b2c",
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
    });
  });
});
