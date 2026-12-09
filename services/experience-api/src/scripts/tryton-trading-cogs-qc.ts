import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const username =
  process.env.TRYTON_TRADING_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin";
const password =
  process.env.TRYTON_TRADING_PASSWORD ?? process.env.TRYTON_PASSWORD ?? "";
const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: username,
  trytonPassword: password,
} as Config;

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  const erp = new TrytonErp(client, username, "BazarBee Trading");
  await erp.warmup();
  const sku = process.env.COGS_SKU ?? "QC-TRADING-AVG";
  const suffix = process.env.QC_RUN_SUFFIX ?? "";
  const before = await erp.stockSummary(sku);
  const locationId = before.locations.find(location => location.on_hand > 0)?.id;
  if (!locationId) throw new Error(`No stock location with ${sku} on hand`);
  const ship = await erp.shipStock({
    operationKey: `QC-TRADING-COGS-4${suffix}`,
    sku,
    quantity: 2,
    locationId,
    companyName: "BazarBee Trading",
    costPrice: process.env.COGS_UNIT_PRICE ?? "15.00",
    valuation: true,
    originMoveId: Number(process.env.COGS_ORIGIN_MOVE_ID ?? 37),
  });
  const after = await erp.stockSummary(sku);
  console.log(JSON.stringify({
    sku,
    locationId,
    suffix,
    before: before.on_hand,
    ship,
    after: after.on_hand,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
