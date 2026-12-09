import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const sku = process.env.STOCK_SKU ?? "QC-STOCK-FLOW";
const sellerId = process.env.STOCK_SELLER ?? "qc-stock-seller";
const companyName = process.env.STOCK_COMPANY ?? "BazarBee India";

const run = async () => {
  const erp = new TrytonErp(new TrytonClient(config), config.trytonUsername);
  await erp.syncVariant(sku, "QC Stock Flow Product", 1000);
  const seeded = await erp.postStockAdjustment({
    operationKey: "QC-STOCK-FLOW-INIT",
    sku,
    quantity: 10,
    sellerId,
  });
  const before = await erp.stockSummary(sku);
  const ship = await erp.shipStock({
    operationKey: "QC-STOCK-FLOW-SHIP-1",
    sku,
    quantity: 2,
    sellerId,
    companyName,
  });
  const afterShip = await erp.stockSummary(sku);
  const returned = await erp.returnStock({
    operationKey: "QC-STOCK-FLOW-RETURN-1",
    sku,
    quantity: 1,
    sellerId,
    companyName,
  });
  const afterReturn = await erp.stockSummary(sku);
  const count = await erp.stockCount({
    operationKey: "QC-STOCK-FLOW-COUNT-1",
    sku,
    countedQuantity: 8,
    sellerId,
    companyName,
  });
  const afterCount = await erp.stockSummary(sku);

  console.log(JSON.stringify({
    sku,
    sellerId,
    companyName,
    seeded,
    before: before.on_hand,
    ship,
    afterShip: afterShip.on_hand,
    returned,
    afterReturn: afterReturn.on_hand,
    count,
    afterCount: afterCount.on_hand,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
