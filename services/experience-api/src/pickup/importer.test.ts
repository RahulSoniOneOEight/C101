import { describe, expect, test } from "bun:test";
import { buildPickupImport } from "./importer.js";
import type { MedusaStoreClient } from "../medusa/store-client.js";

const medusa = {
  listSellers: async () => [
    {
      id: "sel_build",
      name: "BuildMaster Supplies",
      handle: "buildmaster-supplies",
    },
    {
      id: "sel_power",
      name: "PowerMax Depot",
      handle: "powermax-depot",
    },
  ],
  listOffersBySkus: async (skus: string[]) =>
    skus.includes("EPCOS-2-5-MFD")
      ? [
          {
            id: "offer_1",
            seller_id: "sel_build",
            sku: "EPCOS-2-5-MFD",
          },
        ]
      : [],
} as unknown as MedusaStoreClient;

const pointsCsv = [
  "seller_code,point_code,point_name,address_1,city,state,pincode,hours,active",
  "buildmaster-supplies,banswara-main,BuildMaster Banswara,12 Industrial Area,Banswara,Rajasthan,327001,10:00-19:00,true",
].join("\n");

describe("buildPickupImport", () => {
  test("resolves seller handles and validates the SKU", async () => {
    const built = await buildPickupImport({
      pointsCsv,
      coverageCsv: [
        "seller_code,sku,customer_pincode,point_code,active",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main,true",
        "buildmaster-supplies,*,327001,banswara-main,true",
        "buildmaster-supplies,*,*,banswara-main,true",
      ].join("\n"),
      medusa,
      existingPoints: [],
    });
    expect(built.errors).toEqual([]);
    expect(built.plan.points).toHaveLength(1);
    expect(built.plan.points[0].sellerId).toBe("sel_build");
    expect(built.plan.coverage).toHaveLength(3);
    expect(built.plan.coverage[0]).toMatchObject({
      sellerId: "sel_build",
      sku: "EPCOS-2-5-MFD",
      customerPincode: "327001",
      pointCode: "banswara-main",
    });
    expect(built.plan.sellers).toEqual(["sel_build"]);
  });

  test("rejects unknown sellers, SKUs and points", async () => {
    const built = await buildPickupImport({
      pointsCsv,
      coverageCsv: [
        "seller_code,sku,customer_pincode,point_code",
        "nobody,EPCOS-2-5-MFD,327001,banswara-main",
        "buildmaster-supplies,UNKNOWN,327001,banswara-main",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,missing-point",
      ].join("\n"),
      medusa,
      existingPoints: [],
    });
    expect(built.errors).toHaveLength(3);
    expect(built.plan.coverage).toHaveLength(0);
    expect(built.errors.some((error) => error.message.includes("Seller not found"))).toBe(
      true,
    );
    expect(built.errors.some((error) => error.message.includes("SKU was not found"))).toBe(
      true,
    );
    expect(
      built.errors.some((error) => error.message.includes("Pickup point is not defined")),
    ).toBe(true);
  });

  test("accepts an existing point master for coverage-only uploads", async () => {
    const built = await buildPickupImport({
      pointsCsv: "",
      coverageCsv: [
        "seller_code,sku,customer_pincode,point_code",
        "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main",
      ].join("\n"),
      medusa,
      existingPoints: [
        {
          id: "pp_1",
          seller_id: "sel_build",
          code: "banswara-main",
          name: "BuildMaster Banswara",
          address_1: "12 Industrial Area",
          address_2: null,
          city: "Banswara",
          state: "Rajasthan",
          pincode: "327001",
          phone: null,
          hours: "10:00-19:00",
          active: true,
          created_at: "",
          updated_at: "",
        },
      ],
    });
    expect(built.errors).toEqual([]);
    expect(built.plan.points).toHaveLength(0);
    expect(built.plan.coverage).toHaveLength(1);
  });
});
