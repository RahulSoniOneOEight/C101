import { TrytonClient } from "../tryton/client.js";
import { listBankStatements } from "../tryton/bank-matching.js";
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
  await client.login();
  const companyId = Number(process.env.TRYTON_COMPANY_ID ?? 2);
  client.setContext({ company: companyId, companies: [companyId] });
  const statements = await listBankStatements(client, {
    companyId,
    limit: Number(process.env.STATEMENT_LIMIT ?? 10),
  });
  console.log(JSON.stringify({ companyId, statements }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
