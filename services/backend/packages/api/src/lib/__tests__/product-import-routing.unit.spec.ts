import {
  MAX_SERVICE_PINCODES_PER_ROW,
  PICKUP_ROUTING_COLUMNS,
  buildPickupRoutingExportRows,
  compressPincodeRanges,
  parseServicePincodes,
  pickupRoutingCsvTemplate,
  pickupRoutingRowsToCsv,
  splitPincodesForRoutingRows,
  validateRoutingRows,
} from "../product-import-routing";
import type { PickupCoverageRowRecord, PickupPointRecord } from "../pickup-points";

const sellers = [
  { id: "sel_1", name: "Arihant Trader", handle: "arihant-trader" },
  { id: "sel_2", name: "BuildMaster Supplies", handle: "buildmaster-supplies" },
];
const offers = [
  { sku: "ANKUR-CEMENT-SHEET-2-0MTR", seller_id: "sel_1", product_id: "prod_1" },
  { sku: "EPCOS-2-5-MFD", seller_id: "sel_2", product_id: "prod_2" },
];

const row = (overrides: Record<string, string> = {}) => ({
  seller: "Arihant Trader",
  variant_sku: "ANKUR-CEMENT-SHEET-2-0MTR",
  pickup_service_pincodes: "302001-302020",
  pickup_point_name: "Arihant Jaipur",
  pickup_address_1: "12 Industrial Area",
  pickup_address_2: "",
  pickup_city: "Jaipur",
  pickup_state: "Rajasthan",
  pickup_pincode: "302001",
  pickup_phone: "9876543210",
  pickup_hours: "10:00-19:00",
  active: "yes",
  ...overrides,
});

describe("parseServicePincodes", () => {
  it("treats blank as the default fallback route", () => {
    expect(parseServicePincodes("")).toEqual({
      pincodes: [],
      defaultRoute: true,
      errors: [],
    });
    expect(parseServicePincodes("   ")).toEqual({
      pincodes: [],
      defaultRoute: true,
      errors: [],
    });
  });

  it("parses comma and pipe separated pincodes and ranges", () => {
    const result = parseServicePincodes("302001-302003 | 327001, 327002");
    expect(result.errors).toEqual([]);
    expect(result.defaultRoute).toBe(false);
    expect(result.pincodes).toEqual([
      "302001",
      "302002",
      "302003",
      "327001",
      "327002",
    ]);
  });

  it("dedupes overlapping pincodes within the same row", () => {
    const result = parseServicePincodes("302001-302020,302015");
    expect(result.errors).toEqual([]);
    expect(result.pincodes).toHaveLength(20);
  });

  it("rejects invalid tokens, reversed ranges and ranges over the cap", () => {
    expect(parseServicePincodes("30200").errors[0]).toContain("six-digit");
    expect(parseServicePincodes("302020-302001").errors[0]).toContain("lower");
    const huge = parseServicePincodes("100000-100600");
    expect(huge.errors[0]).toContain(String(MAX_SERVICE_PINCODES_PER_ROW));
    const tooMany =
      Array.from({ length: 501 }, (_, index) =>
        String(100000 + index).padStart(6, "0"),
      ).join(",");
    expect(parseServicePincodes(tooMany).errors[0]).toContain(
      String(MAX_SERVICE_PINCODES_PER_ROW),
    );
  });
});

describe("validateRoutingRows", () => {
  it("accepts the documented example rows including a seller-wide default", () => {
    const result = validateRoutingRows({
      rows: [
        row(),
        row({
          pickup_service_pincodes: "327001,327002",
          pickup_point_name: "Arihant Basanwada",
          pickup_address_1: "Main Market",
          pickup_city: "Banswara",
          pickup_pincode: "303302",
          pickup_phone: "9460021729",
        }),
        row({ variant_sku: "", pickup_service_pincodes: "302001-302020" }),
      ],
      sellers,
      offers,
    });
    expect(result.errors).toEqual([]);
    expect(result.sellerIds).toEqual(["sel_1"]);
    expect(result.routeRows).toBe(3);
    expect(result.totalPincodes).toBe(42);
    expect(result.rows.map((entry) => entry.sellerId)).toEqual([
      "sel_1",
      "sel_1",
      "sel_1",
    ]);
    expect(result.rows[2].sku).toBeNull();
    expect(result.rows[0].pincodes).toHaveLength(20);
  });

  it("uses supplied CSV line numbers for product-row routing errors", () => {
    const result = validateRoutingRows({
      rows: [row({ pickup_address_1: "" })],
      sellers,
      offers,
      lineNumbers: [9],
    });
    expect(result.rows[0].line).toBe(9);
    expect(result.errors[0]).toMatchObject({ row: 9 });
  });

  it("rejects unknown seller, SKU not belonging to seller and missing address", () => {
    const result = validateRoutingRows({
      rows: [
        row({ seller: "No Such Seller" }),
        row({ seller: "BuildMaster Supplies" }),
        row({ pickup_address_1: "" }),
        row({ pickup_state: "Not A State" }),
      ],
      sellers,
      offers,
    });
    const messages = result.errors.map((issue) => issue.message).join(" | ");
    expect(messages).toContain("No Such Seller");
    expect(messages).toContain("SKU \"ANKUR-CEMENT-SHEET-2-0MTR\" was not found");
    expect(messages).toContain("pickup_address_1 is required");
    expect(messages).toContain("pickup_state must be a valid Indian state");
  });

  it("rejects the same pincode mapped to two different addresses in one file", () => {
    const result = validateRoutingRows({
      rows: [
        row({ pickup_service_pincodes: "302001-302010" }),
        row({
          pickup_service_pincodes: "302010",
          pickup_point_name: "Second Point",
          pickup_address_1: "99 Other Road",
        }),
      ],
      sellers,
      offers,
    });
    expect(result.errors.some((issue) => issue.message.includes("Pincode 302010"))).toBe(true);
  });

  it("allows duplicate pincodes pointing at the same normalised address", () => {
    const result = validateRoutingRows({
      rows: [
        row({ pickup_service_pincodes: "302001,302002" }),
        row({
          pickup_service_pincodes: "302002,302003",
          pickup_point_name: "Different display name",
          pickup_address_1: "  12   industrial area ",
          pickup_city: "JAIPUR",
        }),
      ],
      sellers,
      offers,
    });
    expect(result.errors).toEqual([]);
    expect(result.rows[1].pincodes).toEqual(["302002", "302003"]);
  });

  it("rejects more than one blank-service default for the same seller/SKU", () => {
    const result = validateRoutingRows({
      rows: [
        row({ pickup_service_pincodes: "" }),
        row({
          pickup_service_pincodes: "",
          pickup_point_name: "Second Point",
          pickup_address_1: "99 Other Road",
        }),
      ],
      sellers,
      offers,
    });
    expect(
      result.errors.some((issue) => issue.message.includes("Ambiguous default")),
    ).toBe(true);
  });

  it("allows seller-wide pincode routes alongside SKU-specific routes", () => {
    const result = validateRoutingRows({
      rows: [
        row(),
        row({ variant_sku: "", pickup_service_pincodes: "302001" }),
      ],
      sellers,
      offers,
    });
    expect(result.errors).toEqual([]);
    expect(result.rows[1].sku).toBeNull();
  });

  it("rejects a routing default that conflicts with the product row pickup address", () => {
    const result = validateRoutingRows({
      rows: [row({ pickup_service_pincodes: "" })],
      sellers,
      offers,
      productPickupAddresses: new Map([
        [
          "sel_1|ANKUR-CEMENT-SHEET-2-0MTR",
          {
            point_name: "Product row point",
            address_1: "55 Different Street",
            address_2: null,
            city: "Jaipur",
            state: "Rajasthan",
            pincode: "302001",
            phone: null,
            hours: "10:00-19:00",
          },
        ],
      ]),
    });
    expect(
      result.errors.some((issue) => issue.message.includes("conflicts with the product row")),
    ).toBe(true);
  });

  it("accepts a routing default identical to the product row pickup address", () => {
    const result = validateRoutingRows({
      rows: [row({ pickup_service_pincodes: "" })],
      sellers,
      offers,
      productPickupAddresses: new Map([
        [
          "sel_1|ANKUR-CEMENT-SHEET-2-0MTR",
          {
            point_name: "Arihant Jaipur",
            address_1: "12 Industrial Area",
            address_2: null,
            city: "Jaipur",
            state: "Rajasthan",
            pincode: "302001",
            phone: "9876543210",
            hours: "10:00-19:00",
          },
        ],
      ]),
    });
    expect(result.errors).toEqual([]);
  });
});

describe("routing export helpers", () => {
  it("compresses consecutive pincodes into ranges and round-trips", () => {
    const compressed = compressPincodeRanges([
      "302003",
      "302001",
      "302002",
      "327001",
      "327003",
      "327004",
    ]);
    expect(compressed).toBe("302001-302003,327001,327003-327004");
    const reparsed = parseServicePincodes(compressed);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.pincodes).toEqual([
      "302001",
      "302002",
      "302003",
      "327001",
      "327003",
      "327004",
    ]);
  });

  it("splits pincode groups over the per-row cap", () => {
    const pincodes = Array.from({ length: 1205 }, (_, index) =>
      String(100001 + index),
    );
    const chunks = splitPincodesForRoutingRows(pincodes);
    expect(chunks.map((chunk) => chunk.length)).toEqual([500, 500, 205]);
  });

  it("groups coverage rows per seller/SKU/point, including default rows", () => {
    const point = (
      id: string,
      name: string,
      city: string,
      pincode: string,
    ): PickupPointRecord => ({
      id,
      seller_id: "sel_1",
      code: id,
      name,
      address_1: "12 Industrial Area",
      address_2: null,
      city,
      state: "Rajasthan",
      pincode,
      phone: "9876543210",
      hours: "10:00-19:00",
      active: true,
      origin: "studio",
    });
    const jaipur = point("pp_jaipur", "Arihant Jaipur", "Jaipur", "302001");
    const banswara = point("pp_banswara", "Arihant Basanwada", "Banswara", "303302");
    const coverage: PickupCoverageRowRecord[] = [
      {
        id: "pc_1",
        seller_id: "sel_1",
        sku: "ANKUR-CEMENT-SHEET-2-0MTR",
        customer_pincode: "302001",
        pickup_point_id: "pp_jaipur",
        active: true,
        batch_id: null,
        point: jaipur,
      },
      {
        id: "pc_2",
        seller_id: "sel_1",
        sku: "ANKUR-CEMENT-SHEET-2-0MTR",
        customer_pincode: "302002",
        pickup_point_id: "pp_jaipur",
        active: true,
        batch_id: null,
        point: jaipur,
      },
      {
        id: "pc_3",
        seller_id: "sel_1",
        sku: "ANKUR-CEMENT-SHEET-2-0MTR",
        customer_pincode: null,
        pickup_point_id: "pp_jaipur",
        active: true,
        batch_id: null,
        point: jaipur,
      },
      {
        id: "pc_4",
        seller_id: "sel_1",
        sku: "ANKUR-CEMENT-SHEET-2-0MTR",
        customer_pincode: "327001",
        pickup_point_id: "pp_banswara",
        active: true,
        batch_id: null,
        point: banswara,
      },
      {
        id: "pc_5",
        seller_id: "sel_1",
        sku: null,
        customer_pincode: "302001",
        pickup_point_id: "pp_jaipur",
        active: true,
        batch_id: null,
        point: jaipur,
      },
    ];
    const exported = buildPickupRoutingExportRows({
      coverage,
      sellerLabels: new Map([["sel_1", "Arihant Trader"]]),
    });
    expect(exported).toHaveLength(4);
    const skuRows = exported.filter(
      (entry) => entry.variant_sku === "ANKUR-CEMENT-SHEET-2-0MTR",
    );
    expect(skuRows.some((entry) => entry.pickup_service_pincodes === "")).toBe(true);
    expect(
      skuRows.some(
        (entry) =>
          entry.pickup_service_pincodes === "302001-302002" &&
          entry.pickup_point_name === "Arihant Jaipur",
      ),
    ).toBe(true);
    expect(
      skuRows.some(
        (entry) =>
          entry.pickup_service_pincodes === "327001" &&
          entry.pickup_city === "Banswara",
      ),
    ).toBe(true);
    const sellerLevel = exported.find((entry) => entry.variant_sku === "");
    expect(sellerLevel?.pickup_service_pincodes).toBe("302001");
    const csv = pickupRoutingRowsToCsv(exported);
    expect(csv.split("\n")[0]).toBe(PICKUP_ROUTING_COLUMNS.join(","));
    expect(csv).toContain("Arihant Trader,ANKUR-CEMENT-SHEET-2-0MTR,302001-302002");
    expect(csv.trimEnd().split("\n")).toHaveLength(5);
  });
});

describe("pickupRoutingCsvTemplate", () => {
  const parseTemplateCsv = (text: string): Array<Record<string, string>> => {
    const parseLine = (line: string): string[] => {
      const cells: string[] = [];
      let field = "";
      let quoted = false;
      for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (quoted) {
          if (char === '"' && line[index + 1] === '"') {
            field += '"';
            index += 1;
          } else if (char === '"') {
            quoted = false;
          } else {
            field += char;
          }
        } else if (char === '"') {
          quoted = true;
        } else if (char === ",") {
          cells.push(field);
          field = "";
        } else {
          field += char;
        }
      }
      cells.push(field);
      return cells;
    };
    const lines = text.trimEnd().split("\n").map(parseLine);
    const [header, ...body] = lines;
    return body.map((cells) =>
      Object.fromEntries(header.map((column, index) => [column, cells[index] ?? ""])),
    );
  };

  it("ships example rows that validate cleanly together", () => {
    const rows = parseTemplateCsv(pickupRoutingCsvTemplate(true));
    expect(rows).toHaveLength(3);
    const result = validateRoutingRows({
      rows,
      sellers: [
        { id: "sel_bm", name: "BuildMaster Supplies", handle: "buildmastersupplies" },
      ],
      offers: [
        { sku: "ANKUR-CEMENT-SHEET-2-0MTR", seller_id: "sel_bm", product_id: "prod_bm" },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.rows[0].pincodes).toHaveLength(20);
    expect(result.rows[1].pincodes).toEqual(["327001", "327002"]);
    expect(result.rows[2].sku).toBeNull();
  });
});
