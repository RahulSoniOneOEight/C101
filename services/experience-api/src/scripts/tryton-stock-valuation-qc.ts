import { TrytonClient } from "../tryton/client.js";
import { loadFinancialReports } from "../tryton/financial-reports.js";
import { loadStockValuation } from "../tryton/stock-valuation.js";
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

const companyName = process.env.VALUATION_COMPANY ?? "BazarBee Trading";
const asOf = process.env.VALUATION_AS_OF ?? "2026-12-31";
const period = process.env.VALUATION_PERIOD ?? "2026-12";

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  await client.login();
  const valuation = await loadStockValuation(client, { companyName, asOf });
  const reports = await loadFinancialReports(client, { companyName, period });
  const inventoryGl = reports.balanceSheet.assetRows
    .find(row => row.code === "1100")?.balanceMinor ?? 0;

  console.log(JSON.stringify({
    companyName,
    asOf,
    method: valuation.method,
    products: valuation.products.map(product => ({
      sku: product.sku,
      name: product.name,
      quantity: product.quantity,
      valueMinor: product.valueMinor,
      averageCostMinor: product.averageCostMinor,
      locations: product.locations.map(location => ({
        name: location.locationName,
        quantity: location.quantity,
        valueMinor: location.valueMinor,
      })),
    })),
    totalQuantity: valuation.totalQuantity,
    totalValueMinor: valuation.totalValueMinor,
    glInventoryMinor: valuation.glInventoryMinor,
    balanceSheet1100Minor: inventoryGl,
    unallocatedGlMinor: valuation.unallocatedGlMinor,
    differenceMinor: valuation.differenceMinor,
    tied: valuation.tied,
    costLayerValueMinor: valuation.costLayerValueMinor,
    costLayerDifferenceMinor: valuation.costLayerDifferenceMinor,
  }, null, 2));

  const ok =
    valuation.tied &&
    valuation.differenceMinor === 0 &&
    valuation.unallocatedGlMinor === 0 &&
    valuation.totalValueMinor === valuation.glInventoryMinor &&
    valuation.glInventoryMinor === inventoryGl;
  console.log("RESULT", JSON.stringify({
    ok,
    reportTotalMinor: valuation.totalValueMinor,
    glMinor: valuation.glInventoryMinor,
    balanceSheetMinor: inventoryGl,
  }, null, 2));
  if (!ok) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
