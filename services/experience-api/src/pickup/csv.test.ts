import { describe, expect, test } from "bun:test";
import {
  parsePickupCoverageCsv,
  parsePickupPointsCsv,
} from "./csv.js";

describe("pickup points CSV", () => {
  test("parses a quoted point row", () => {
    const parsed = parsePickupPointsCsv(
      [
        "seller_code,point_code,point_name,address_1,address_2,city,state,point_pincode,phone,hours,active",
        'buildmaster-supplies,banswara-main,"BuildMaster, Banswara",12 Industrial Area,Opposite Mandi,Banswara,Rajasthan,327001,9876543210,10:00-19:00,true',
      ].join("\n"),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      sellerCode: "buildmaster-supplies",
      pointCode: "banswara-main",
      name: "BuildMaster, Banswara",
      pointPincode: "327001",
      active: true,
    });
  });

  test("rejects a missing header and invalid pincode", () => {
    const missing = parsePickupPointsCsv("seller_code,point_code\nx,y");
    expect(missing.rows).toHaveLength(0);
    expect(missing.errors[0]?.message).toContain("Missing required column");

    const invalid = parsePickupPointsCsv(
      [
        "seller_code,point_code,point_name,address_1,city,state,pincode,hours",
        "buildmaster-supplies,banswara-main,BuildMaster,12 Industrial Area,Banswara,Rajasthan,123,10:00-19:00",
      ].join("\n"),
    );
    expect(invalid.rows).toHaveLength(0);
    expect(invalid.errors.some((error) => error.message.includes("six digits"))).toBe(
      true,
    );
  });

  test("rejects duplicate seller+point rows", () => {
    const parsed = parsePickupPointsCsv(
      [
        "seller_code,point_code,point_name,address_1,city,state,pincode,hours",
        "buildmaster-supplies,banswara-main,BuildMaster,12 Industrial Area,Banswara,Rajasthan,327001,10:00-19:00",
        "buildmaster-supplies,banswara-main,BuildMaster,12 Industrial Area,Banswara,Rajasthan,327001,10:00-19:00",
      ].join("\n"),
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors[0]?.message).toContain("Duplicate pickup point");
  });
});

describe("pickup coverage CSV", () => {
  test("parses exact, pincode-default and seller-global rows", () => {
    const parsed = parsePickupCoverageCsv(
      [
        "seller_code,sku,customer_pincode,point_code,active",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main,true",
        "buildmaster-supplies,*,327001,banswara-main,true",
        "buildmaster-supplies,*,*,banswara-main,true",
      ].join("\n"),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toMatchObject({
      sku: "EPCOS-2-5-MFD",
      customerPincode: "327001",
    });
    expect(parsed.rows[1]).toMatchObject({ sku: null, customerPincode: "327001" });
    expect(parsed.rows[2]).toMatchObject({ sku: null, customerPincode: null });
  });

  test("rejects invalid customer pincodes and duplicate keys", () => {
    const parsed = parsePickupCoverageCsv(
      [
        "seller_code,sku,customer_pincode,point_code",
        "buildmaster-supplies,EPCOS-2-5-MFD,12,banswara-main",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main",
      ].join("\n"),
    );
    expect(parsed.rows).toHaveLength(1);
    expect(
      parsed.errors.some((error) => error.message.includes("six digits")),
    ).toBe(true);
    expect(
      parsed.errors.some((error) => error.message.includes("Duplicate coverage")),
    ).toBe(true);
  });

  test("accepts an empty SKU and pincode as defaults", () => {
    const parsed = parsePickupCoverageCsv(
      [
        "seller_code,sku,customer_pincode,point_code",
        "buildmaster-supplies,,,banswara-main",
      ].join("\n"),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ sku: null, customerPincode: null });
  });
});
