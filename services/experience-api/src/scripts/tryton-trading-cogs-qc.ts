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

const run = async () => {
  const client = new TrytonClient(config);
  await client.login();
  await client.clearRuleCache();
  client.setContext({ company: 2, companies: [2] });
  const erp = new TrytonErp(client, config.trytonUsername);
  const sku = process.env.COGS_SKU ?? "QC-TRADING-AVG";
  const before = await erp.stockSummary(sku);
  const locationId = before.locations.find(location => location.on_hand > 0)?.id;
  if (!locationId) throw new Error(`No stock location with ${sku} on hand`);
  const ship = await erp.shipStock({
    operationKey: "QC-TRADING-COGS-4",
    sku,
    quantity: 2,
    locationId,
    companyName: "BazarBee Trading",
    costPrice: process.env.COGS_UNIT_PRICE ?? "15.00",
    valuation: true,
    originMoveId: 37,
  });
  const after = await erp.stockSummary(sku);
  console.log(JSON.stringify({
    sku,
    locationId,
    before: before.on_hand,
    ship,
    after: after.on_hand,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
