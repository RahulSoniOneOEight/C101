import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { exportGstReturns } from "../tryton/report-exports.js";
import {
  allocateDiscount,
  buildGstReturns,
  gstHsnCsv,
  gstOutwardCsv,
  gstTaxSummaryCsv,
  isValidGstin,
  normalizeUom,
  ordersFromOrderGroups,
  parseGstin,
  resolvePlaceOfSupply,
  resolveStateCode,
  splitInclusiveTax,
  stateCodeFromPostcode,
  stateNameFromCode,
  type GstOrderInput,
  type GstProductInfo,
} from "./gst-returns.js";

const VALID_RAJ_GSTIN = "08ABCDE1234F1Z5";

describe("GST state and GSTIN helpers", () => {
  test("resolves state names, aliases and numeric codes", () => {
    expect(resolveStateCode("Rajasthan")).toBe("08");
    expect(resolveStateCode("rajasthan")).toBe("08");
    expect(resolveStateCode("8")).toBe("08");
    expect(resolveStateCode("Karnataka")).toBe("29");
    expect(resolveStateCode("Orissa")).toBe("21");
    expect(resolveStateCode("Pondicherry")).toBe("34");
    expect(resolveStateCode("Jammu & Kashmir")).toBe("01");
    expect(resolveStateCode("Atlantis")).toBeNull();
    expect(resolveStateCode("")).toBeNull();
    expect(stateNameFromCode("08")).toBe("Rajasthan");
    expect(stateNameFromCode("29")).toBe("Karnataka");
  });

  test("derives a fallback state code from an Indian PIN code", () => {
    expect(stateCodeFromPostcode("400001")).toBe("27");
    expect(stateCodeFromPostcode("301019")).toBe("08");
    expect(stateCodeFromPostcode("560001")).toBe("29");
    expect(stateCodeFromPostcode("194101")).toBe("38");
    expect(stateCodeFromPostcode("110001")).toBe("07");
    expect(stateCodeFromPostcode("682555")).toBe("31");
    expect(stateCodeFromPostcode("999999")).toBeNull();
    expect(stateCodeFromPostcode("40001")).toBeNull();
  });

  test("validates GSTIN and extracts its state code", () => {
    expect(parseGstin(VALID_RAJ_GSTIN)).toEqual({
      gstin: VALID_RAJ_GSTIN,
      valid: true,
      stateCode: "08",
    });
    expect(isValidGstin(VALID_RAJ_GSTIN.toLowerCase())).toBe(true);
    expect(isValidGstin("08ABCDE1234F1Z")).toBe(false);
    expect(isValidGstin("BADGSTIN")).toBe(false);
    expect(parseGstin("  ")).toBeNull();
  });

  test("resolves place of supply in priority order", () => {
    expect(
      resolvePlaceOfSupply({
        gstin: VALID_RAJ_GSTIN,
        shippingState: "Karnataka",
        shippingPostcode: "560001",
      }),
    ).toEqual({ code: "08", source: "gstin" });
    expect(
      resolvePlaceOfSupply({ gstin: "INVALID", shippingState: "Karnataka", shippingPostcode: "560001" }),
    ).toEqual({ code: "29", source: "province" });
    expect(resolvePlaceOfSupply({ shippingPostcode: "400001" })).toEqual({
      code: "27",
      source: "postcode",
    });
    expect(resolvePlaceOfSupply({ shippingPostcode: "999999" })).toEqual({
      code: null,
      source: null,
    });
  });

  test("normalizes common units of measure", () => {
    expect(normalizeUom("piece")).toBe("PCS");
    expect(normalizeUom("nos")).toBe("PCS");
    expect(normalizeUom("kg")).toBe("KGS");
    expect(normalizeUom("litre")).toBe("LTR");
    expect(normalizeUom("bag")).toBe("BAG");
    expect(normalizeUom("")).toBe("OTH");
  });
});

describe("GST tax split", () => {
  test("back-computes tax from a GST-inclusive gross and splits intra-state tax", () => {
    const intra = splitInclusiveTax(10450, 18, false);
    expect(intra).toEqual({
      taxableMinor: 8856,
      cgstMinor: 797,
      sgstMinor: 797,
      igstMinor: 0,
      cessMinor: 0,
      taxMinor: 1594,
      grossMinor: 10450,
    });
    const inter = splitInclusiveTax(10450, 18, true);
    expect(inter.taxableMinor).toBe(8856);
    expect(inter.igstMinor).toBe(1594);
    expect(inter.cgstMinor).toBe(0);
    expect(inter.sgstMinor).toBe(0);
  });

  test("splits odd paise deterministically and handles zero rate", () => {
    const odd = splitInclusiveTax(101, 18, false);
    expect(odd.taxableMinor).toBe(86);
    expect(odd.taxMinor).toBe(15);
    expect(odd.cgstMinor).toBe(7);
    expect(odd.sgstMinor).toBe(8);
    expect(odd.cgstMinor + odd.sgstMinor).toBe(odd.taxMinor);
    const interOdd = splitInclusiveTax(101, 18, true);
    expect(interOdd.igstMinor).toBe(15);
    expect(splitInclusiveTax(5000, 0, false)).toMatchObject({
      taxableMinor: 5000,
      taxMinor: 0,
      grossMinor: 5000,
    });
  });

  test("invariants hold across a range of gross values and rates", () => {
    for (const rate of [0, 5, 12, 18, 28]) {
      for (const gross of [1, 7, 99, 101, 10450, 123456]) {
        for (const interState of [false, true]) {
          const split = splitInclusiveTax(gross, rate, interState);
          expect(split.taxableMinor + split.taxMinor).toBe(gross);
          expect(split.cgstMinor + split.sgstMinor + split.igstMinor).toBe(split.taxMinor);
          if (interState) {
            expect(split.cgstMinor + split.sgstMinor).toBe(0);
          } else {
            expect(split.igstMinor).toBe(0);
            expect(Math.abs(split.cgstMinor - split.sgstMinor)).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });
});

describe("discount allocation and order-group conversion", () => {
  test("allocates discount proportionally with exact paise sum", () => {
    expect(allocateDiscount([11000], 550)).toEqual([550]);
    expect(allocateDiscount([1000, 2000], 100)).toEqual([33, 67]);
    const allocated = allocateDiscount([890800, 749315, 1416619, 362065], 72996);
    expect(allocated.reduce((sum, value) => sum + value, 0)).toBe(72996);
    expect(allocateDiscount([1000], 5000)).toEqual([1000]);
    expect(allocateDiscount([1000, 2000], 0)).toEqual([0, 0]);
  });

  test("converts order groups with discount allocation and freight line", () => {
    const products = new Map<string, GstProductInfo>([
      ["prod_a", { hsn: "8532", gstRate: "18", uom: "piece", title: "Capacitor" }],
      ["SKU-B", { hsn: "", gstRate: null, uom: "bag", title: "Putty" }],
    ]);
    const groups = [
      {
        id: "og_1",
        customer_reference: "BK-1",
        created_at: "2026-12-02T10:00:00.000Z",
        lines: [
          { product_id: "prod_a", sku: "SKU-A", title: "Cap", quantity: 1, unit_price: 1000 },
          { product_id: "prod_b", sku: "SKU-B", title: "Putty", quantity: 2, unit_price: 500 },
        ],
        amounts: { subtotal: 2000, discount: 100, shipping: 49, total: 1949 },
        shipping_address: { province: "Karnataka", postal_code: "560001", first_name: "Asha", last_name: "Rao" },
      },
      {
        id: "og_2",
        customer_reference: "BK-2",
        created_at: "2026-11-30T10:00:00.000Z",
        lines: [{ product_id: "prod_a", sku: "SKU-A", quantity: 1, unit_price: 1000 }],
        amounts: { total: 1000 },
      },
    ];
    const result = ordersFromOrderGroups(groups, products, { period: "2026-12" });
    expect(result.orders).toHaveLength(1);
    const order = result.orders[0];
    expect(order.orderRef).toBe("BK-1");
    expect(order.buyerName).toBe("Asha Rao");
    expect(order.shippingState).toBe("Karnataka");
    expect(order.lines).toHaveLength(3);
    expect(order.lines.map((line) => line.grossMinor)).toEqual([950, 950, 49]);
    expect(order.lines[0]).toMatchObject({ sku: "SKU-A", hsn: "8532", uom: "PCS", ratePercent: 18 });
    expect(order.lines[1]).toMatchObject({ sku: "SKU-B", hsn: null, uom: "BAG", ratePercent: null });
    expect(order.lines[2]).toMatchObject({ sku: "FREIGHT", hsn: "996812", uom: "OTH", ratePercent: 18 });
    expect(order.lines.reduce((sum, line) => sum + line.grossMinor, 0)).toBe(1949);
    expect(result.warnings).toEqual([]);
  });

  test("warns on empty orders and total mismatches", () => {
    const products = new Map<string, GstProductInfo>();
    const result = ordersFromOrderGroups(
      [
        {
          id: "og_empty",
          customer_reference: "BK-EMPTY",
          created_at: "2026-12-02T10:00:00.000Z",
          lines: [],
        },
        {
          id: "og_bad",
          customer_reference: "BK-BAD",
          created_at: "2026-12-03T10:00:00.000Z",
          lines: [{ sku: "SKU-X", quantity: 1, unit_price: 1000 }],
          amounts: { subtotal: 1000, discount: 0, shipping: 0, total: 1200 },
        },
      ],
      products,
      { period: "2026-12" },
    );
    expect(result.orders).toHaveLength(1);
    expect(result.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(["empty_order", "order_total_mismatch"]),
    );
  });
});

describe("GST returns pack", () => {
  const orders: GstOrderInput[] = [
    {
      orderRef: "INV-B2B-1",
      orderId: "og_1",
      date: "2026-12-05T08:00:00.000Z",
      buyerName: "Acme, Traders",
      gstin: VALID_RAJ_GSTIN,
      shippingState: "Rajasthan",
      lines: [
        { sku: "SKU-A", title: "Capacitor", hsn: "8532", uom: "piece", quantity: 2, grossMinor: 10450, ratePercent: 18 },
      ],
    },
    {
      orderRef: "INV-B2C-2",
      orderId: "og_2",
      date: "2026-12-06T08:00:00.000Z",
      buyerName: "Kiran",
      shippingState: "Karnataka",
      shippingPostcode: "560001",
      lines: [
        { sku: "SKU-A", title: "Capacitor", hsn: "8532", uom: "piece", quantity: 1, grossMinor: 11800, ratePercent: 18 },
        { sku: "SKU-B", title: "Putty", hsn: null, uom: "bag", quantity: 1, grossMinor: 5000, ratePercent: 12 },
      ],
    },
    {
      orderRef: "INV-B2C-3",
      orderId: "og_3",
      date: "2026-12-07T08:00:00.000Z",
      buyerName: "No State",
      gstin: "BADGSTIN",
      lines: [
        { sku: "SKU-C", title: "Mystery", hsn: "9999", uom: null, quantity: 1, grossMinor: 1180, ratePercent: null },
      ],
    },
  ];

  test("builds the outward register, HSN summary and GSTR-3B working", () => {
    const report = buildGstReturns(orders, {
      period: "2026-12",
      sellerStateCode: "08",
      generatedAt: "2026-12-18T00:00:00.000Z",
    });
    expect(report.period).toBe("2026-12");
    expect(report.sellerState).toEqual({ code: "08", name: "Rajasthan" });
    expect(report.documents).toHaveLength(3);
    expect(report.documents.map((doc) => doc.orderRef)).toEqual([
      "INV-B2B-1",
      "INV-B2C-2",
      "INV-B2C-3",
    ]);

    const b2b = report.documents[0];
    expect(b2b.supplyType).toBe("B2B");
    expect(b2b.gstin).toBe(VALID_RAJ_GSTIN);
    expect(b2b.placeOfSupplyCode).toBe("08");
    expect(b2b.interState).toBe(false);
    expect(b2b).toMatchObject({
      taxableMinor: 8856,
      cgstMinor: 797,
      sgstMinor: 797,
      igstMinor: 0,
      taxMinor: 1594,
      grossMinor: 10450,
    });

    const b2cInter = report.documents[1];
    expect(b2cInter.supplyType).toBe("B2C");
    expect(b2cInter.placeOfSupplyCode).toBe("29");
    expect(b2cInter.interState).toBe(true);
    expect(b2cInter.lines[0]).toMatchObject({
      sku: "SKU-A",
      taxableMinor: 10000,
      igstMinor: 1800,
      grossMinor: 11800,
    });
    expect(b2cInter.lines[1]).toMatchObject({
      sku: "SKU-B",
      hsn: "UNSPECIFIED",
      uom: "BAG",
      taxableMinor: 4464,
      igstMinor: 536,
      grossMinor: 5000,
    });

    const fallback = report.documents[2];
    expect(fallback.supplyType).toBe("B2C");
    expect(fallback.placeOfSupplyCode).toBe("08");
    expect(fallback.interState).toBe(false);
    expect(fallback.lines[0]).toMatchObject({ ratePercent: 18, taxableMinor: 1000, cgstMinor: 90, sgstMinor: 90 });

    // Totals reconcile across register, HSN, and tax summary.
    const docTaxable = report.documents.reduce((sum, doc) => sum + doc.taxableMinor, 0);
    const docTax = report.documents.reduce((sum, doc) => sum + doc.taxMinor, 0);
    const docGross = report.documents.reduce((sum, doc) => sum + doc.grossMinor, 0);
    expect(report.totals).toMatchObject({
      documentCount: 3,
      lineCount: 4,
      b2bCount: 1,
      b2cCount: 2,
      intraStateCount: 2,
      interStateCount: 1,
      taxableMinor: docTaxable,
      taxMinor: docTax,
      grossMinor: docGross,
    });
    expect(docTaxable + docTax).toBe(docGross);
    expect(report.hsnSummary.reduce((sum, row) => sum + row.grossMinor, 0)).toBe(docGross);
    expect(report.taxSummary.totals.grossMinor).toBe(docGross);
    expect(report.taxSummary.totals.taxMinor).toBe(docTax);
    expect(report.taxSummary.byRate.map((row) => row.ratePercent)).toEqual([12, 18]);

    const hsn8532 = report.hsnSummary.find((row) => row.hsn === "8532");
    expect(hsn8532).toMatchObject({
      uom: "PCS",
      ratePercent: 18,
      quantity: 3,
      lineCount: 2,
      taxableMinor: 8856 + 10000,
      cgstMinor: 797,
      sgstMinor: 797,
      igstMinor: 1800,
    });
    expect(hsn8532!.taxableMinor + hsn8532!.taxMinor).toBe(hsn8532!.grossMinor);

    const warningCodes = report.warnings.map((warning) => warning.code);
    expect(warningCodes).toContain("gstin_invalid");
    expect(warningCodes).toContain("pos_missing");
    expect(warningCodes).toContain("hsn_missing");
    expect(warningCodes).toContain("gst_rate_default");
    expect(warningCodes.filter((code) => code === "gst_rate_default")).toHaveLength(1);
  });

  test("deduplicates repeated warnings passed from the order builder", () => {
    const report = buildGstReturns([orders[0]], {
      period: "2026-12",
      warnings: [
        { code: "empty_order", message: "Order X empty", orderRef: "X" },
        { code: "empty_order", message: "Order X empty", orderRef: "X" },
      ],
    });
    expect(report.warnings.filter((warning) => warning.code === "empty_order")).toHaveLength(1);
  });

  test("returns an empty pack with a no_orders warning", () => {
    const report = buildGstReturns([], { period: "2026-10" });
    expect(report.documents).toEqual([]);
    expect(report.hsnSummary).toEqual([]);
    expect(report.totals).toMatchObject({ documentCount: 0, lineCount: 0, grossMinor: 0 });
    expect(report.warnings).toEqual([
      { code: "no_orders", message: "No outward supplies found for 2026-10." },
    ]);
  });

  test("exports CSV register, HSN summary and tax summary", () => {
    const report = buildGstReturns(orders, { period: "2026-12", sellerStateCode: "08" });
    const register = gstOutwardCsv(report).trim().split("\n");
    expect(register).toHaveLength(1 + 4);
    expect(register[0]).toContain("gstin,buyer_name,invoice_number,invoice_date,supply_type");
    expect(register[1].startsWith('08ABCDE1234F1Z5,"Acme, Traders",INV-B2B-1,2026-12-05,B2B,08,N,SKU-A')).toBe(true);
    expect(register[1]).toContain(",88.56,7.97,7.97,0.00,0.00,15.94");
    expect(register[2]).toContain(",B2C,29,Y,SKU-A");
    // invoice_value on the second line of the B2C order repeats the document total.
    expect(register[3]).toContain(",168.00,44.64,0.00,0.00,5.36,0.00,5.36");

    const hsn = gstHsnCsv(report).trim().split("\n");
    expect(hsn).toHaveLength(1 + report.hsnSummary.length);
    expect(hsn[0]).toBe(
      "hsn_sac,uom,rate_percent,quantity,line_count,taxable_value,cgst,sgst,igst,cess,total_tax,gross_value",
    );
    expect(hsn.some((line) => line.startsWith("8532,PCS,18,3,2,188.56,7.97,7.97,18.00,0.00,33.94,222.50"))).toBe(true);

    const tax = gstTaxSummaryCsv(report).trim().split("\n");
    expect(tax).toHaveLength(1 + 2 + 1);
    expect(tax[0]).toContain("section,rate_percent,line_count");
    expect(tax[tax.length - 1].startsWith("TOTAL,,4,")).toBe(true);
  });

  test("exports an XLSX workbook and CSV downloads", async () => {
    const report = buildGstReturns(orders, { period: "2026-12", sellerStateCode: "08" });
    const xlsx = await exportGstReturns(report, "xlsx");
    expect(xlsx.filename).toBe("gst-returns-2026-12.xlsx");
    expect(xlsx.contentType).toContain("spreadsheetml");
    expect(xlsx.body[0]).toBe(0x50);
    expect(xlsx.body[1]).toBe(0x4b);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.body as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Outward Supplies",
      "HSN Summary",
      "Tax Summary (3B)",
    ]);
    expect(workbook.getWorksheet("Outward Supplies")!.rowCount).toBe(1 + 4 + 1);
    expect(workbook.getWorksheet("HSN Summary")!.rowCount).toBe(1 + report.hsnSummary.length + 1);
    expect(workbook.getWorksheet("Tax Summary (3B)")!.rowCount).toBe(1 + 2 + 1);

    const csv = await exportGstReturns(report, "csv");
    expect(csv.filename).toBe("gstr1-outward-supplies-2026-12.csv");
    expect(csv.contentType).toContain("text/csv");
    expect(new TextDecoder().decode(csv.body)).toContain("INV-B2B-1");
    const hsnCsv = await exportGstReturns(report, "hsn-csv");
    expect(hsnCsv.filename).toBe("gstr1-hsn-summary-2026-12.csv");
    const taxCsv = await exportGstReturns(report, "tax-csv");
    expect(taxCsv.filename).toBe("gstr3b-outward-tax-2026-12.csv");
  });
});
