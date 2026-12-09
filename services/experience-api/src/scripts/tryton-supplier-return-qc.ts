import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const username =
  process.env.TRYTON_INDIA_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin";
const password =
  process.env.TRYTON_INDIA_PASSWORD ?? process.env.TRYTON_PASSWORD ?? "";
const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: username,
  trytonPassword: password,
} as Config;

const sku = process.env.SUPPLIER_RETURN_SKU ?? "QC-SUPPLIER-RETURN";
const sellerId = process.env.SUPPLIER_RETURN_SELLER ?? "qc-supplier-return-seller";
const suffix = process.env.QC_RUN_SUFFIX ?? "-ISO";

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (Array.isArray(value) && value.length) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  const erp = new TrytonErp(client, username, "BazarBee India");
  await erp.warmup();
  await erp.syncVariant(sku, "QC Supplier Return Product", 1000);

  const seeded = await erp.postStockAdjustment({
    operationKey: `QC-SUPPLIER-RETURN-SEED${suffix}`,
    sku,
    quantity: 5,
    sellerId,
  });
  const before = await erp.stockSummary(sku);
  const returned = await erp.returnToSupplier({
    operationKey: `QC-SUPPLIER-RETURN-1${suffix}`,
    sku,
    quantity: 2,
    sellerId,
  });
  const after = await erp.stockSummary(sku);
  const retry = await erp.returnToSupplier({
    operationKey: `QC-SUPPLIER-RETURN-1${suffix}`,
    sku,
    quantity: 2,
    sellerId,
  });
  const afterRetry = await erp.stockSummary(sku);

  let insufficientStockError = "";
  try {
    await erp.returnToSupplier({
      operationKey: `QC-SUPPLIER-RETURN-OVER${suffix}`,
      sku,
      quantity: 99,
      sellerId,
    });
  } catch (error) {
    insufficientStockError = (error as Error).message;
  }

  const [move] = await client.read("stock.move", [returned.moveId], [
    "from_location",
    "to_location",
    "bazarbee_reference",
  ]);
  const locationIds = [idOf(move.from_location), idOf(move.to_location)]
    .filter((id): id is number => id !== null);
  const locations = locationIds.length
    ? await client.read("stock.location", locationIds, ["id", "name", "type"])
    : [];
  const locationById = new Map(locations.map(row => [Number(row.id), row]));

  console.log(JSON.stringify({
    sku,
    sellerId,
    suffix,
    seeded,
    before: before.on_hand,
    returned,
    after: after.on_hand,
    retry,
    afterRetry: afterRetry.on_hand,
    reference: move.bazarbee_reference,
    from: locationById.get(idOf(move.from_location) ?? 0) ?? null,
    to: locationById.get(idOf(move.to_location) ?? 0) ?? null,
    idempotent:
      retry.moveId === returned.moveId &&
      afterRetry.on_hand === after.on_hand,
    insufficientStockError,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
