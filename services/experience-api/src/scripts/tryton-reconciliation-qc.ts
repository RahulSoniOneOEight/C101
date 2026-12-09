import { TrytonClient } from "../tryton/client.js";
import { loadCodReconciliation } from "../tryton/reconciliation.js";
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

const sellerId = process.env.SELLER_ID ?? "sel_01M81RWH7P9AEFKB1R74JGS2G1";
const period = process.env.PERIOD ?? "2026-12";

const run = async () => {
  const client = new TrytonClient(config, { username, password });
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
