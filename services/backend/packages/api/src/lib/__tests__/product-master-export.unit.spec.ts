import {
  MASTER_COLUMNS,
  MASTER_DATA_COLUMNS,
  MASTER_STATUS_COLUMNS,
  csvEscape,
  majorString,
  masterRowsToCsv,
  specificationsCell,
  tiersCell,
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
});
