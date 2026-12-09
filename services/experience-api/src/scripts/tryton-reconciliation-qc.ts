import { TrytonClient } from "../tryton/client.js";
import { loadCodReconciliation } from "../tryton/reconciliation.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const sellerId = process.env.SELLER_ID ?? "sel_01M81RWH7P9AEFKB1R74JGS2G1";
const period = process.env.PERIOD ?? "2026-12";

const run = async () => {
  const client = new TrytonClient(config);
  await client.login();
  await client.clearRuleCache();
  const result = await loadCodReconciliation(client, {
    companyName: process.env.COMPANY_NAME ?? "BazarBee India",
    period,
    dues: [{ sellerId, amountMinor: 15816 }],
    receipts: [
      { sellerId, amountMinor: 5816 },
      { sellerId, amountMinor: 10000 },
    ],
  });
  console.log(JSON.stringify(result, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
