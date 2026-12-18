import { describe, expect, test } from "bun:test";
import {
  buildOpeningJournalPayload,
  parseOpeningStockCsv,
  parseOpeningTrialBalanceCsv,
} from "./opening-balances.js";

describe("opening stock CSV", () => {
  test("parses rows, resolves default company and totals by company", () => {
    const csv = [
      "sku,counted_qty,company_name,location_id,seller_id",
      "EPCOS-2-5-MFD,6,BazarBee Trading,1,",
      "ANKUR-GC-SHEET-10FT-0-40MM,10,,3,sel_1",
    ].join("\n");
    const preview = parseOpeningStockCsv(csv, { defaultCompanyName: "BazarBee India" });
    expect(preview.errors).toEqual([]);
    expect(preview.rows).toEqual([
      {
        rowNumber: 2,
        sku: "EPCOS-2-5-MFD",
        countedQty: 6,
        companyName: "BazarBee Trading",
        locationId: 1,
        sellerId: null,
      },
      {
        rowNumber: 3,
        sku: "ANKUR-GC-SHEET-10FT-0-40MM",
        countedQty: 10,
        companyName: "BazarBee India",
        locationId: 3,
        sellerId: "sel_1",
      },
    ]);
    expect(preview.totals).toEqual({
      rowCount: 2,
      totalQuantity: 16,
      byCompany: { "BazarBee Trading": 6, "BazarBee India": 10 },
    });
  });

  test("supports semicolon delimiter and qty alias", () => {
    const preview = parseOpeningStockCsv("sku;qty\nSKU-1;4\nSKU-2;0");
    expect(preview.errors).toEqual([]);
    expect(preview.rows.map((row) => [row.sku, row.countedQty, row.companyName])).toEqual([
      ["SKU-1", 4, "BazarBee Trading"],
      ["SKU-2", 0, "BazarBee Trading"],
    ]);
    expect(preview.totals.totalQuantity).toBe(4);
  });

  test("rejects invalid rows, decimals, bad locations and duplicates", () => {
    const csv = [
      "sku,counted_qty,location_id",
      "GOOD-SKU,5,1",
      "!,2,",
      "DEC-SKU,1.5,",
      "NEG-SKU,-1,",
      "LOC-SKU,2,0",
      "good-sku,3,1",
    ].join("\n");
    const preview = parseOpeningStockCsv(csv);
    expect(preview.rows.map((row) => row.sku)).toEqual(["GOOD-SKU"]);
    const text = preview.errors.join(" | ");
    expect(text).toContain("not a valid SKU");
    expect(text).toContain("counted_qty must be a non-negative integer");
    expect(text).toContain("location_id must be a positive integer");
    expect(text).toContain("duplicate opening stock row");
  });

  test("reports missing headers and empty input", () => {
    expect(parseOpeningStockCsv("").errors[0]).toContain("no data rows");
    const missing = parseOpeningStockCsv("qty,company\n5,BazarBee Trading");
    expect(missing.errors).toContain("CSV is missing a sku column.");
    const missingQty = parseOpeningStockCsv("sku,company\nSKU-1,BazarBee Trading");
    expect(missingQty.errors.join(" ")).toContain("counted_qty");
  });
});

describe("opening trial balance CSV", () => {
  test("parses amounts with commas, derives balanced totals and optional party/description", () => {
    const csv = [
      "account,description,party,debit,credit",
      '1000,Opening cash,,"1,25,000.00",',
      "1100,Inventory,,40000.00,",
      "2000,Opening payables,SUP-001,,50000.00",
      "3000,Opening capital,,,115000.00",
    ].join("\n");
    const preview = parseOpeningTrialBalanceCsv(csv);
    expect(preview.errors).toEqual([]);
    expect(preview.lines).toHaveLength(4);
    expect(preview.lines[0]).toMatchObject({ account: "1000", debitMinor: 12500000, creditMinor: 0 });
    expect(preview.lines[2]).toMatchObject({ account: "2000", party: "SUP-001", debitMinor: 0, creditMinor: 5000000 });
    expect(preview.totals).toEqual({
      lineCount: 4,
      debitMinor: 16500000,
      creditMinor: 16500000,
      differenceMinor: 0,
      balanced: true,
    });
  });

  test("marks unbalanced books and reports row validation errors", () => {
    const unbalanced = parseOpeningTrialBalanceCsv("account,debit,credit\n1000,100.00,\n3000,,90.00");
    expect(unbalanced.errors).toEqual([]);
    expect(unbalanced.totals.balanced).toBe(false);
    expect(unbalanced.totals.differenceMinor).toBe(1000);

    const bad = parseOpeningTrialBalanceCsv(
      [
        "account,debit,credit",
        "!,10,",
        "1000,10,5",
        "1100,0,",
        "1200,abc,",
        "1300,10,",
        "1300,20,",
      ].join("\n"),
    );
    const text = bad.errors.join(" | ");
    expect(text).toContain("not a valid account code");
    expect(text).toContain("enter exactly one of debit or credit");
    expect(text).toContain("debit must be a non-negative amount");
    expect(text).toContain("duplicate opening balance row");
  });

  test("reports missing headers", () => {
    expect(parseOpeningTrialBalanceCsv("debit,credit\n10,10").errors).toContain(
      "CSV is missing an account column.",
    );
    expect(parseOpeningTrialBalanceCsv("account,description\n1000,Cash").errors.join(" ")).toContain(
      "CSV needs a debit column",
    );
  });
});

describe("opening journal payload", () => {
  const lines = [
    {
      rowNumber: 2,
      account: "1000",
      party: null,
      description: "Opening cash",
      debitMinor: 10000,
      creditMinor: 0,
    },
    {
      rowNumber: 3,
      account: "3000",
      party: null,
      description: null,
      debitMinor: 0,
      creditMinor: 10000,
    },
  ];

  test("builds a journal voucher request payload with default description", () => {
    const built = buildOpeningJournalPayload({
      company: "BazarBee India",
      journal: "MISC",
      date: "2026-04-01",
      lines,
    });
    expect(built.ok).toBe(true);
    expect(built.payload).toEqual({
      kind: "journal",
      company: "BazarBee India",
      journal: "MISC",
      date: "2026-04-01",
      description: "Opening balances as of 2026-04-01",
      lines: [
        { account: "1000", debit_minor: 10000, description: "Opening cash" },
        { account: "3000", credit_minor: 10000 },
      ],
    });
  });

  test("rejects missing header fields and unbalanced lines", () => {
    const missing = buildOpeningJournalPayload({ company: "", journal: "", date: "2026-13-40", lines: [] });
    expect(missing.ok).toBe(false);
    const text = missing.errors.join(" | ");
    expect(text).toContain("company is required");
    expect(text).toContain("journal is required");
    expect(text).toContain("date must be a valid");
    expect(text).toContain("At least two opening balance lines");

    const unbalanced = buildOpeningJournalPayload({
      company: "BazarBee India",
      journal: "MISC",
      date: "2026-04-01",
      lines: [lines[0], { ...lines[1], creditMinor: 9000 }],
    });
    expect(unbalanced.ok).toBe(false);
    expect(unbalanced.errors.join(" ")).toContain("not balanced");
  });
});
