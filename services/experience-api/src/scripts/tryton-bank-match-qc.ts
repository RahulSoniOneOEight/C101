import { TrytonClient } from "../tryton/client.js";
import { matchBankStatement } from "../tryton/bank-matching.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
const statementId = Number(process.env.STATEMENT_ID ?? 0);
if (!Number.isSafeInteger(statementId) || statementId <= 0) {
  throw new Error("STATEMENT_ID must be a positive integer");
}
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
  const companyId = Number(process.env.TRYTON_COMPANY_ID ?? 0);
  const companyIds = (process.env.TRYTON_COMPANY_IDS ?? "")
    .split(",")
    .map(value => Number(value.trim()))
    .filter(value => Number.isSafeInteger(value) && value > 0);
  if (Number.isSafeInteger(companyId) && companyId > 0) {
    try {
      await client.clearRuleCache();
    } catch {
      // Older images without the helper fall back to the current context.
    }
  }
  if ((Number.isSafeInteger(companyId) && companyId > 0) || companyIds.length) {
    client.setContext({
      ...(Number.isSafeInteger(companyId) && companyId > 0 ? { company: companyId } : {}),
      ...(companyIds.length ? { companies: companyIds } : {}),
    });
  }
  const result = await matchBankStatement(client, statementId, {
    lookbackDays: Number(process.env.MATCH_LOOKBACK_DAYS ?? 120),
    futureDays: Number(process.env.MATCH_FUTURE_DAYS ?? 0),
  });
  console.log(JSON.stringify(result, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
