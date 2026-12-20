import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { ExecArgs } from "@medusajs/framework/types";
import {
  applyPlannedSkuUpdate,
  loadExistingUpdateSnapshot,
  planExistingSkuUpdate,
  type ExistingOfferSnapshot,
  type ExistingProductSnapshot,
  type UpdatePlanContext,
} from "../lib/product-bulk-update";
import { majorString } from "../lib/product-master-export";
import type { B2bPricingInput } from "../lib/b2b-pricing";

/**
 * Read-only + optional apply/revert QC for the CSV bulk product update price path.
 *
 * Usage (inside the Medusa container):
 *   npx medusa exec ./src/scripts/product-bulk-price-qc.ts -- <SKU> [--apply]
 *
 * It loads the real product snapshot for the SKU, edits B2C and B2B prices in
 * rupee cells (x1.1), plans the CSV update, and asserts the planned amounts are
 * in minor units with no x10/x100 unit slip. With --apply it executes the real
 * update, verifies the saved B2C price, B2B price list and product metadata
 * snapshot, then reverts to the original prices and verifies an exact restore.
 */

function sortPrices(prices: Array<{ amount: number; currency_code: string; min_quantity?: number | null; max_quantity?: number | null }>) {
  return [...prices]
    .map((price) => ({
      amount: Number(price.amount),
      currency_code: price.currency_code,
      min_quantity: price.min_quantity ?? null,
      max_quantity: price.max_quantity ?? null,
    }))
    .sort((left, right) => (left.min_quantity ?? 0) - (right.min_quantity ?? 0));
}

function basePrice(offer: ExistingOfferSnapshot) {
  return offer.prices.find(
    (price) =>
      price.currency_code === "inr" &&
      (price.min_quantity === null || price.min_quantity === undefined),
  );
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`QC FAILED: ${message}`);
}

function assertEqual(actual: unknown, expected: unknown, label: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`QC FAILED: ${label} expected ${b}, got ${a}`);
}

function normalizeTiers(
  tiers: Array<{ min_quantity: number; max_quantity?: number | null; amount: number }>,
) {
  return [...tiers]
    .map((tier) => ({
      min_quantity: tier.min_quantity,
      max_quantity: tier.max_quantity ?? null,
      amount: tier.amount,
    }))
    .sort((left, right) => left.min_quantity - right.min_quantity);
}

/** Compares a planned B2B pricing input (already minor units). */
function expectB2bInput(
  actual: B2bPricingInput | null,
  expected: B2bPricingInput,
  label: string,
) {
  assert(actual, `${label}: B2B pricing must be planned`);
  assertEqual(actual.amount, expected.amount, `${label}: B2B selling price (minor)`);
  assertEqual(actual.list_price_minor, expected.list_price_minor, `${label}: B2B list price (minor)`);
  assertEqual(actual.moq, expected.moq, `${label}: B2B MOQ`);
  assertEqual(
    normalizeTiers(actual.tiers ?? []),
    normalizeTiers(expected.tiers ?? []),
    `${label}: B2B tiers (minor)`,
  );
}

/** Compares a saved offer snapshot (now in minor units) with expected B2B input. */
function expectB2b(offer: ExistingOfferSnapshot, expected: B2bPricingInput, label: string) {
  assert(offer.b2b.configured, `${label}: B2B must stay configured`);
  assertEqual(offer.b2b.amount, expected.amount, `${label}: B2B selling price (minor)`);
  assertEqual(offer.b2b.listPriceMinor, expected.list_price_minor, `${label}: B2B list price (minor)`);
  assertEqual(offer.b2b.moq, expected.moq, `${label}: B2B MOQ`);
  assertEqual(
    normalizeTiers(offer.b2b.tiers),
    normalizeTiers(expected.tiers ?? []),
    `${label}: B2B tiers (minor)`,
  );
}

function tiersCell(tiers: ExistingOfferSnapshot["b2b"]["tiers"]): string {
  const sorted = [...tiers].sort((left, right) => left.min_quantity - right.min_quantity);
  return sorted
    .map((tier) => {
      const base = `${tier.min_quantity}:${majorString(tier.amount)}`;
      return tier.max_quantity === null || tier.max_quantity === undefined
        ? base
        : `${base}:${tier.max_quantity}`;
    })
    .join("|");
}

function planContext(snapshot: ExistingProductSnapshot): UpdatePlanContext {
  const offer = snapshot.variantOffers[0];
  const sellerIds = new Set(snapshot.variantOffers.map((row) => row.sellerId));
  return {
    categoryIdByName: new Map([[snapshot.categoryName.toLowerCase(), snapshot.categoryId]]),
    sellerIdByName: new Map([[offer.sellerName.toLowerCase(), offer.sellerId]]),
    sellerIdByLowerId: new Map([[offer.sellerId.toLowerCase(), offer.sellerId]]),
    sellersWithStockLocation: sellerIds,
    channels: [],
    configuredStorefrontId: null,
    b2bConfigured: true,
    offerSellerIdsForSku: sellerIds,
  };
}

async function loadSnapshot(container: ExecArgs["container"], sku: string): Promise<ExistingProductSnapshot> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: variants } = await query.graph({
    entity: "variant",
    fields: ["id", "sku", "product_id"],
    filters: { sku },
    pagination: { take: 1, skip: 0 },
  });
  const variant = (variants ?? [])[0] as { id?: string; product_id?: string } | undefined;
  assert(variant?.id && variant.product_id, `SKU ${sku} must exist with a product`);
  return loadExistingUpdateSnapshot(container, {
    variantId: String(variant.id),
    productId: String(variant.product_id),
    sku,
  });
}

async function readB2bMirrors(
  container: ExecArgs["container"],
  productId: string,
  offerId: string,
): Promise<{
  metadata: Record<string, unknown> | null;
  priceListRows: Array<{ amount: number; min_quantity: number | null; max_quantity: number | null }>;
}> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "metadata"],
    filters: { id: productId },
    pagination: { take: 1, skip: 0 },
  });
  const product = (products ?? [])[0] as { metadata?: Record<string, any> } | undefined;
  const metadata =
    ((product?.metadata?.buildkart_b2b_pricing ?? {}) as Record<string, Record<string, unknown>>)[
      offerId
    ] ?? null;
  const { data: lists } = await query.graph({
    entity: "price_list",
    fields: [
      "id",
      "title",
      "prices.id",
      "prices.amount",
      "prices.currency_code",
      "prices.min_quantity",
      "prices.max_quantity",
    ],
    filters: { title: `BuildKart B2B Studio ${offerId}` },
    pagination: { take: 1, skip: 0 },
  });
  const list = (lists ?? [])[0] as
    | {
        prices?: Array<{
          amount?: number | string | null;
          currency_code?: string;
          min_quantity?: number | string | null;
          max_quantity?: number | string | null;
        }>;
      }
    | undefined;
  const priceListRows = (list?.prices ?? [])
    .filter((price) => (price.currency_code ?? "inr") === "inr")
    .map((price) => ({
      amount: Number(price.amount),
      min_quantity: price.min_quantity == null ? null : Number(price.min_quantity),
      max_quantity: price.max_quantity == null ? null : Number(price.max_quantity),
    }))
    .sort((left, right) => (left.min_quantity ?? 0) - (right.min_quantity ?? 0));
  return { metadata, priceListRows };
}

export default async function productBulkPriceQc({ container, args: execArgs }: ExecArgs) {
  const cliArgs = (execArgs ?? []).map(String);
  const sku =
    cliArgs.find((value) => !value.startsWith("--") && value !== "apply") ??
    "WONDER-CEMENT-PLUS";
  // medusa exec rejects unknown --flags, so accept the positional `apply`
  // argument (or BULK_PRICE_QC_APPLY=1 in the environment).
  const apply =
    cliArgs.includes("apply") || process.env.BULK_PRICE_QC_APPLY === "1";
  console.log(`[bulk-price-qc] SKU=${sku} apply=${apply}`);

  const snapshot = await loadSnapshot(container, sku);
  assert(snapshot.variantOffers.length === 1, `${sku} must have exactly one seller offer`);
  const originalOffer = snapshot.variantOffers[0];
  const originalBase = basePrice(originalOffer);
  assert(originalBase, `${sku} must have a B2C base price`);
  assert(originalOffer.listPriceMinor !== null, `${sku} must have a B2C list price`);
  assert(originalOffer.b2b.configured, `${sku} must have B2B pricing configured`);
  assert(originalOffer.b2b.amount !== null && originalOffer.b2b.amount > 0, `${sku} must have a B2B selling price`);
  assert(originalOffer.b2b.listPriceMinor !== null, `${sku} must have a B2B list price`);

  const scale = (amount: number) => Math.round(amount * 1.1);
  const expectedB2cSelling = scale(Number(originalBase.amount));
  const expectedB2cList = scale(Number(originalOffer.listPriceMinor));
  const expectedB2bSelling = scale(Number(originalOffer.b2b.amount));
  const expectedB2bList = scale(Number(originalOffer.b2b.listPriceMinor));
  const expectedB2bTiers = originalOffer.b2b.tiers.map((tier) => ({
    min_quantity: tier.min_quantity,
    max_quantity: tier.max_quantity ?? null,
    amount: scale(tier.amount),
  }));
  const expectedB2b: B2bPricingInput = {
    amount: expectedB2bSelling,
    list_price_minor: expectedB2bList,
    moq: originalOffer.b2b.moq ?? 1,
    tiers: expectedB2bTiers,
  };

  console.log(
    JSON.stringify({
      original: {
        b2c_list_minor: originalOffer.listPriceMinor,
        b2c_selling_minor: originalBase.amount,
        b2b_list_minor: originalOffer.b2b.listPriceMinor,
        b2b_selling_minor: originalOffer.b2b.amount,
        b2b_moq: originalOffer.b2b.moq,
        b2b_tiers: originalOffer.b2b.tiers,
      },
      expected: {
        b2c_list_minor: expectedB2cList,
        b2c_selling_minor: expectedB2cSelling,
        b2b_list_minor: expectedB2bList,
        b2b_selling_minor: expectedB2bSelling,
        b2b_tiers: expectedB2bTiers,
      },
    }),
  );

  // Rupee-scale CSV cells, exactly like a master export row edited in a spreadsheet.
  const editedRow = {
    variant_sku: sku,
    b2c_list_price: majorString(expectedB2cList),
    b2c_selling_price: majorString(expectedB2cSelling),
    b2b_list_price: majorString(expectedB2bList),
    b2b_selling_price: majorString(expectedB2bSelling),
    b2b_moq: String(originalOffer.b2b.moq ?? 1),
    b2b_tiers: tiersCell(expectedB2bTiers),
  };
  const plan = planExistingSkuUpdate(editedRow, snapshot, planContext(snapshot));
  assertEqual(plan.errors, [], "edited row must validate");
  assert(plan.b2cPricing, "edited row must plan B2C pricing");
  assert(plan.b2bPricing, "edited row must plan B2B pricing");
  assertEqual(plan.b2cPricing.listPriceMinor, expectedB2cList, "planned B2C list (minor)");
  assertEqual(
    basePrice({ ...originalOffer, prices: plan.b2cPricing.prices })?.amount,
    expectedB2cSelling,
    "planned B2C selling (minor)",
  );
  expectB2bInput(plan.b2bPricing, expectedB2b, "planned");
  assert(
    plan.b2bPricing.amount! / Number(originalOffer.b2b.amount) < 1.2,
    `planned B2B selling must stay near x1.1, got ${plan.b2bPricing.amount} from ${originalOffer.b2b.amount}`,
  );
  console.log("[bulk-price-qc] plan PASS (B2C + B2B minor amounts exact, no x10 slip)");

  if (!apply) {
    console.log("[bulk-price-qc] read-only mode done");
    return;
  }

  const actorId = "qc-bulk-price";
  const applied = await applyPlannedSkuUpdate(container, plan, snapshot, actorId);
  console.log(`[bulk-price-qc] applied update to ${applied.productId}`);

  const after = await loadSnapshot(container, sku);
  const afterOffer = after.variantOffers[0];
  const afterBase = basePrice(afterOffer);
  assertEqual(afterOffer.listPriceMinor, expectedB2cList, "saved B2C list (minor)");
  assertEqual(afterBase?.amount, expectedB2cSelling, "saved B2C selling (minor)");
  expectB2b(afterOffer, expectedB2b, "saved");
  const afterMirrors = await readB2bMirrors(container, after.productId, afterOffer.offerId);
  assert(afterMirrors.metadata, "product metadata B2B snapshot must exist after update");
  assertEqual(afterMirrors.metadata.amount, expectedB2bSelling, "metadata B2B selling (minor)");
  assertEqual(
    afterMirrors.metadata.list_price_minor,
    expectedB2bList,
    "metadata B2B list (minor)",
  );
  assertEqual(
    (afterMirrors.metadata.tiers as Array<{ amount: number }> | undefined)?.map((tier) => Number(tier.amount)),
    expectedB2bTiers.map((tier) => tier.amount),
    "metadata B2B tier amounts (minor)",
  );
  const expectedPriceListRows = [
    { min_quantity: null, amount: expectedB2bSelling / 100 },
    ...expectedB2bTiers.map((tier) => ({
      min_quantity: tier.min_quantity,
      amount: tier.amount / 100,
    })),
  ].sort((left, right) => (left.min_quantity ?? 0) - (right.min_quantity ?? 0));
  assertEqual(
    afterMirrors.priceListRows.map((row) => ({ min_quantity: row.min_quantity, amount: row.amount })),
    expectedPriceListRows.map((row) => ({ min_quantity: row.min_quantity, amount: row.amount })),
    "B2B price-list row amounts (major)",
  );
  console.log("[bulk-price-qc] saved state PASS (B2C, B2B price list, product metadata snapshot)");

  const revertRow = {
    variant_sku: sku,
    b2c_list_price: majorString(originalOffer.listPriceMinor!),
    b2c_selling_price: majorString(Number(originalBase.amount)),
    b2b_list_price: majorString(originalOffer.b2b.listPriceMinor!),
    b2b_selling_price: majorString(Number(originalOffer.b2b.amount)),
    b2b_moq: String(originalOffer.b2b.moq ?? 1),
    b2b_tiers: tiersCell(originalOffer.b2b.tiers),
  };
  const revertPlan = planExistingSkuUpdate(revertRow, after, planContext(after));
  assertEqual(revertPlan.errors, [], "revert row must validate");
  assert(revertPlan.b2cPricing && revertPlan.b2bPricing, "revert row must plan both price channels");
  await applyPlannedSkuUpdate(container, revertPlan, after, actorId);
  const restored = await loadSnapshot(container, sku);
  const restoredOffer = restored.variantOffers[0];
  const restoredBase = basePrice(restoredOffer);
  assertEqual(restoredOffer.listPriceMinor, originalOffer.listPriceMinor, "restored B2C list (minor)");
  assertEqual(restoredBase?.amount, originalBase.amount, "restored B2C selling (minor)");
  assertEqual(sortPrices(restoredOffer.prices), sortPrices(originalOffer.prices), "restored B2C rows");
  expectB2b(restoredOffer, {
    amount: originalOffer.b2b.amount,
    list_price_minor: originalOffer.b2b.listPriceMinor,
    moq: originalOffer.b2b.moq ?? 1,
    tiers: originalOffer.b2b.tiers,
  }, "restored");
  const restoredMirrors = await readB2bMirrors(container, restored.productId, restoredOffer.offerId);
  assertEqual(restoredMirrors.metadata?.amount, originalOffer.b2b.amount, "restored metadata B2B amount");
  assertEqual(
    restoredMirrors.metadata?.list_price_minor,
    originalOffer.b2b.listPriceMinor,
    "restored metadata B2B list",
  );
  const originalPriceListRows = [
    { min_quantity: null, amount: Number(originalOffer.b2b.amount) / 100 },
    ...originalOffer.b2b.tiers.map((tier) => ({
      min_quantity: tier.min_quantity,
      amount: tier.amount / 100,
    })),
  ].sort((left, right) => (left.min_quantity ?? 0) - (right.min_quantity ?? 0));
  assertEqual(
    restoredMirrors.priceListRows.map((row) => ({ min_quantity: row.min_quantity, amount: row.amount })),
    originalPriceListRows,
    "restored B2B price-list row amounts (major)",
  );
  console.log("[bulk-price-qc] revert PASS (original B2C/B2B prices restored exactly)");
}
