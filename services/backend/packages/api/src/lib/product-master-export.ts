import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadB2bPricing } from "./b2b-pricing";
import { loadOfferPricing } from "./offer-pricing";
import { loadStudioProduct } from "./product-studio";

/**
 * "Download master" CSV: one row per live SKU (per seller offer) in the same column shape the
 * bulk import template uses, followed by status columns. Editing prices/seller/etc. in this file
 * and re-uploading it updates the existing SKUs (blank cells keep the current value).
 *
 * Keep MASTER_DATA_COLUMNS in sync with TEMPLATE_COLUMNS in the admin import page.
 */
export const MASTER_DATA_COLUMNS = [
  "product_title",
  "card_subtitle",
  "description",
  "category",
  "brand",
  "manufacturer",
  "model_number",
  "product_type",
  "hsn_code",
  "unit_of_measure",
  "image_url",
  "tags",
  "specifications",
  "variant_name",
  "variant_sku",
  "variant_description",
  "variant_image_url",
  "seller",
  "b2c_list_price",
  "b2c_selling_price",
  "b2c_gst_inclusive",
  "b2b_list_price",
  "b2b_selling_price",
  "b2b_moq",
  "b2b_tiers",
  "stock_quantity",
  "channel",
  "image_file",
  "variant_image_file",
] as const;

export const MASTER_STATUS_COLUMNS = [
  "product_status",
  "lifecycle_state",
  "b2c_live",
  "b2b_live",
  "readiness_blockers",
  "status_note",
] as const;

export const MASTER_COLUMNS = [...MASTER_DATA_COLUMNS, ...MASTER_STATUS_COLUMNS] as const;

export function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Format minor units (paise) as a major-unit CSV cell (e.g. 32500 -> "325"). */
export function majorString(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || !Number.isFinite(Number(minor))) return "";
  const major = Number(minor) / 100;
  return Number.isInteger(major) ? String(major) : String(Number(major.toFixed(2)));
}

export function specificationsCell(
  specs: Array<{ name?: string | null; value?: string | null; unit?: string | null }>,
): string {
  return (specs ?? [])
    .filter((spec) => String(spec.name ?? "").trim() && String(spec.value ?? "").trim())
    .map((spec) => {
      const name = String(spec.name ?? "").trim();
      const value = String(spec.value ?? "").trim();
      const unit = String(spec.unit ?? "").trim();
      return unit ? `${name}=${value}=${unit}` : `${name}=${value}`;
    })
    .join("|");
}

export function tiersCell(
  tiers: Array<{ min_quantity: number; amount: number }> | null | undefined,
): string {
  return (tiers ?? [])
    .map((tier) => `${tier.min_quantity}:${majorString(tier.amount)}`)
    .join("|");
}

export function masterRowsToCsv(rows: Array<Record<string, string>>): string {
  const header = MASTER_COLUMNS.join(",");
  const body = rows.map((row) =>
    MASTER_COLUMNS.map((column) => csvEscape(String(row[column] ?? ""))).join(","),
  );
  return `${[header, ...body].join("\n")}\n`;
}

interface StockMaps {
  locationBySeller: Map<string, string>;
  itemBySku: Map<string, string>;
  levelByItemLocation: Map<string, number>;
}

async function loadStockMaps(scope: MedusaContainer): Promise<StockMaps> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const { data: sellers } = await q.graph({
    entity: "seller",
    fields: ["id", "stock_locations.id"],
    pagination: { take: 500, skip: 0 },
  });
  const locationBySeller = new Map<string, string>();
  for (const seller of sellers ?? []) {
    const locationId = seller?.stock_locations?.[0]?.id;
    if (seller?.id && locationId) locationBySeller.set(seller.id, locationId);
  }

  const itemBySku = new Map<string, string>();
  for (let offset = 0; offset < 10_000; offset += 500) {
    const { data: items } = await q.graph({
      entity: "inventory_item",
      fields: ["id", "sku"],
      pagination: { take: 500, skip: offset },
    });
    for (const item of items ?? []) {
      if (item?.id && item?.sku) itemBySku.set(String(item.sku), item.id);
    }
    if ((items ?? []).length < 500) break;
  }

  const levelByItemLocation = new Map<string, number>();
  for (let offset = 0; offset < 20_000; offset += 500) {
    const { data: levels } = await q.graph({
      entity: "inventory_level",
      fields: ["inventory_item_id", "location_id", "stocked_quantity"],
      pagination: { take: 500, skip: offset },
    });
    for (const level of levels ?? []) {
      if (!level?.inventory_item_id || !level?.location_id) continue;
      levelByItemLocation.set(
        `${level.inventory_item_id}:${level.location_id}`,
        Number(level.stocked_quantity ?? 0),
      );
    }
    if ((levels ?? []).length < 500) break;
  }

  return { locationBySeller, itemBySku, levelByItemLocation };
}

function channelCell(channelNames: string[]): string {
  const names = channelNames.map((name) => String(name ?? ""));
  const hasB2b = names.some((name) => /b2b/i.test(name));
  if (!hasB2b) return "b2c";
  const hasOther = names.some((name) => !/b2b/i.test(name));
  return hasOther ? "both" : "b2b";
}

/** Builds the complete master CSV for every live SKU in the catalogue. */
export async function buildProductMasterCsv(scope: MedusaContainer): Promise<string> {
  const q = scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
    graph: (input: Record<string, unknown>) => Promise<{ data: any[] }>;
  };
  const productIds: string[] = [];
  for (let offset = 0; offset < 10_000; offset += 200) {
    const { data } = await q.graph({
      entity: "product",
      fields: ["id"],
      pagination: { take: 200, skip: offset },
    });
    for (const row of data ?? []) if (row?.id) productIds.push(String(row.id));
    if ((data ?? []).length < 200) break;
  }

  const stock = await loadStockMaps(scope);
  const rows: Array<Record<string, string>> = [];

  const buildForProduct = async (productId: string) => {
    const loaded = await loadStudioProduct(scope, "admin", null, productId);
    const product = loaded.product;
    const readiness = product.readiness ?? {
      blocker_count: 0,
      issues: [],
      channels: { b2c: {}, b2b: {} },
    };
    const blockers = (readiness.issues ?? []).filter(
      (issue: { severity?: string }) => issue.severity === "blocker",
    );
    const statusNote = blockers
      .map((issue: { message?: string }) => String(issue.message ?? ""))
      .filter(Boolean)
      .join("; ")
      .slice(0, 400);
    const channel = channelCell(
      (product.sales_channels ?? []).map((entry: { name?: string }) => entry.name ?? ""),
    );
    const baseCells: Record<string, string> = {
      product_title: product.title ?? "",
      card_subtitle: product.subtitle ?? "",
      description: product.description ?? "",
      category: product.category_name ?? "",
      brand: product.brand ?? "",
      manufacturer: product.manufacturer ?? "",
      model_number: product.model_number ?? "",
      product_type: product.product_type ?? "",
      hsn_code: product.hsn_code ?? "",
      unit_of_measure: product.unit_of_measure ?? "",
      image_url: product.thumbnail ?? "",
      tags: (product.tags ?? []).join(";"),
      specifications: specificationsCell(product.specifications ?? []),
      channel,
      image_file: "",
      variant_image_file: "",
      product_status: product.status ?? "",
      lifecycle_state: product.lifecycle_state ?? "",
      b2c_live: readiness.channels?.b2c?.visible ? "yes" : "no",
      b2b_live: readiness.channels?.b2b?.visible ? "yes" : "no",
      readiness_blockers: String(readiness.blocker_count ?? blockers.length),
      status_note: statusNote,
    };

    for (const variant of product.variants ?? []) {
      const variantCells: Record<string, string> = {
        variant_name: variant.title ?? "",
        variant_sku: variant.sku ?? "",
        variant_description: variant.details ?? "",
        variant_image_url: variant.image_url ?? "",
      };
      const offers = (product.offers ?? []).filter(
        (offer: { variant_id?: string }) => offer.variant_id === variant.id,
      );
      if (offers.length === 0) {
        rows.push({ ...baseCells, ...variantCells });
        continue;
      }
      for (const offer of offers) {
        const pricing = await loadOfferPricing(scope, offer.id);
        const b2b = await loadB2bPricing(scope, offer.id);
        const basePrice = pricing.prices.find(
          (price) =>
            price.currency_code === "inr" &&
            (price.min_quantity === null || price.min_quantity === undefined),
        );
        const sellerLocation = stock.locationBySeller.get(offer.seller_id) ?? "";
        const inventoryItemId = stock.itemBySku.get(variant.sku ?? offer.sku ?? "") ?? "";
        const level =
          sellerLocation && inventoryItemId
            ? stock.levelByItemLocation.get(`${inventoryItemId}:${sellerLocation}`)
            : undefined;
        rows.push({
          ...baseCells,
          ...variantCells,
          seller: offer.seller_name ?? "",
          b2c_list_price: majorString(pricing.list_price_minor),
          b2c_selling_price: basePrice ? majorString(basePrice.amount) : "",
          b2c_gst_inclusive: pricing.gst_inclusive ? "yes" : "no",
          b2b_list_price: b2b.configured ? majorString(b2b.list_price_minor) : "",
          b2b_selling_price: b2b.configured ? majorString(b2b.amount) : "",
          b2b_moq: b2b.configured ? String(b2b.moq ?? 1) : "",
          b2b_tiers: b2b.configured ? tiersCell(b2b.tiers) : "",
          stock_quantity: level === undefined ? "" : String(level),
        });
      }
    }
  };

  const concurrency = 6;
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, productIds.length) }, async () => {
    while (next < productIds.length) {
      const index = next;
      next += 1;
      await buildForProduct(productIds[index]);
    }
  });
  await Promise.all(workers);

  rows.sort((left, right) => {
    const bySku = String(left.variant_sku ?? "").localeCompare(String(right.variant_sku ?? ""));
    if (bySku !== 0) return bySku;
    return String(left.seller ?? "").localeCompare(String(right.seller ?? ""));
  });
  return masterRowsToCsv(rows);
}
