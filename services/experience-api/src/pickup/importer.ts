import type { MedusaStoreClient } from "../medusa/store-client.js";
import type {
  PickupCoverageInput,
  PickupImportError,
  PickupImportPlan,
  PickupPoint,
  PickupPointInput,
} from "../store/pickup-store.js";
import {
  parsePickupCoverageCsv,
  parsePickupPointsCsv,
} from "./csv.js";

export type PickupImportBuild = {
  plan: PickupImportPlan;
  errors: PickupImportError[];
  warnings: string[];
  rowsTotal: number;
  rowsError: number;
};

function sellerKey(value: string): string {
  return value.trim().toLowerCase();
}

export async function buildPickupImport(input: {
  pointsCsv: string;
  coverageCsv: string;
  medusa: MedusaStoreClient;
  existingPoints: PickupPoint[];
}): Promise<PickupImportBuild> {
  const pointsParsed = input.pointsCsv.trim()
    ? parsePickupPointsCsv(input.pointsCsv)
    : { rows: [], errors: [] };
  const coverageParsed = input.coverageCsv.trim()
    ? parsePickupCoverageCsv(input.coverageCsv)
    : { rows: [], errors: [] };
  const errors: PickupImportError[] = [
    ...pointsParsed.errors,
    ...coverageParsed.errors,
  ];

  const sellers = await input.medusa.listSellers();
  const sellerById = new Map(sellers.map((seller) => [seller.id, seller]));
  const sellerByHandle = new Map(
    sellers
      .filter((seller) => seller.handle)
      .map((seller) => [sellerKey(seller.handle as string), seller]),
  );
  const resolveSeller = (code: string) => {
    const trimmed = code.trim();
    return sellerById.get(trimmed) ?? sellerByHandle.get(sellerKey(trimmed));
  };

  const points: PickupPointInput[] = [];
  const uploadedPointKeys = new Set<string>();
  const knownPointKeys = new Set(
    input.existingPoints.map((point) => `${point.seller_id}|${point.code}`),
  );
  for (const row of pointsParsed.rows) {
    const seller = resolveSeller(row.sellerCode);
    if (!seller) {
      errors.push({
        line: row.line,
        column: "seller_code",
        value: row.sellerCode,
        message: "Seller not found by id or handle.",
      });
      continue;
    }
    const key = `${seller.id}|${row.pointCode}`;
    if (uploadedPointKeys.has(key)) {
      errors.push({
        line: row.line,
        column: "point_code",
        value: row.pointCode,
        message: "Duplicate pickup point in the uploaded points file.",
      });
      continue;
    }
    uploadedPointKeys.add(key);
    knownPointKeys.add(key);
    points.push({
      sellerId: seller.id,
      sellerCode: seller.handle ?? seller.id,
      code: row.pointCode,
      name: row.name,
      address1: row.address1,
      address2: row.address2,
      city: row.city,
      state: row.state,
      pincode: row.pointPincode,
      phone: row.phone,
      hours: row.hours,
      active: row.active,
    });
  }

  const coverage: PickupCoverageInput[] = [];
  const coverageLines: number[] = [];
  const skuKeys = new Set<string>();
  for (const row of coverageParsed.rows) {
    const seller = resolveSeller(row.sellerCode);
    if (!seller) {
      errors.push({
        line: row.line,
        column: "seller_code",
        value: row.sellerCode,
        message: "Seller not found by id or handle.",
      });
      continue;
    }
    const pointKey = `${seller.id}|${row.pointCode}`;
    if (!knownPointKeys.has(pointKey)) {
      errors.push({
        line: row.line,
        column: "point_code",
        value: row.pointCode,
        message:
          "Pickup point is not defined for this seller in the points file or existing master.",
      });
      continue;
    }
    if (row.sku) {
      skuKeys.add(`${seller.id}|${row.sku.toUpperCase()}`);
    }
    coverage.push({
      sellerId: seller.id,
      sellerCode: seller.handle ?? seller.id,
      sku: row.sku,
      customerPincode: row.customerPincode,
      pointCode: row.pointCode,
      active: row.active,
    });
    coverageLines.push(row.line);
  }

  if (skuKeys.size > 0) {
    const uniqueSkus = [
      ...new Set(
        [...skuKeys].map((key) => key.slice(key.indexOf("|") + 1)),
      ),
    ];
    const offers = await input.medusa.listOffersBySkus(uniqueSkus);
    const offerSellers = new Map<string, Set<string>>();
    for (const offer of offers) {
      if (!offer.sku || !offer.seller_id) continue;
      const key = offer.sku.trim().toUpperCase();
      const set = offerSellers.get(key) ?? new Set<string>();
      set.add(offer.seller_id);
      offerSellers.set(key, set);
    }
    const invalidLines = new Set<number>();
    for (const [index, row] of coverage.entries()) {
      if (!row.sku) continue;
      const sourceLine = coverageLines[index] ?? 0;
      const sellerIds = offerSellers.get(row.sku.toUpperCase());
      if (!sellerIds || !sellerIds.has(row.sellerId)) {
        invalidLines.add(sourceLine);
        errors.push({
          line: sourceLine,
          column: "sku",
          value: row.sku,
          message:
            "SKU was not found for this seller. Check the SKU and seller code.",
        });
      }
    }
    if (invalidLines.size > 0) {
      for (let index = coverage.length - 1; index >= 0; index -= 1) {
        if (invalidLines.has(coverageLines[index] ?? 0)) {
          coverage.splice(index, 1);
          coverageLines.splice(index, 1);
        }
      }
    }
  }

  const sellersInPlan = [
    ...new Set([
      ...points.map((point) => point.sellerId),
      ...coverage.map((row) => row.sellerId),
    ]),
  ];

  const warnings: string[] = [];
  const pointsBySellerPincode = new Map<string, Set<string>>();
  for (const row of coverage) {
    if (!row.customerPincode) continue;
    const key = `${row.sellerId}|${row.customerPincode}`;
    const set = pointsBySellerPincode.get(key) ?? new Set<string>();
    set.add(row.pointCode);
    pointsBySellerPincode.set(key, set);
  }
  for (const [key, codes] of pointsBySellerPincode) {
    if (codes.size > 1) {
      const [sellerId, pincode] = key.split("|");
      warnings.push(
        `Seller ${sellerId} maps customer pincode ${pincode} to ${codes.size} points. A multi-SKU cart may resolve to different points and stay delivery-only.`,
      );
    }
  }

  return {
    plan: { points, coverage, sellers: sellersInPlan },
    errors,
    warnings,
    rowsTotal: pointsParsed.rows.length + coverageParsed.rows.length,
    rowsError: errors.length,
  };
}
