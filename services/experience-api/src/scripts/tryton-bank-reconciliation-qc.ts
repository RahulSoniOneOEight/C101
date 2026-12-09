import { TrytonClient } from "../tryton/client.js";
import { loadBankReconciliation } from "../tryton/bank-reconciliation.js";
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

const companyName = process.env.BANK_COMPANY ?? "BazarBee Trading";
const asOf = process.env.BANK_AS_OF ?? "2026-12-31";

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  const result = await loadBankReconciliation(client, { companyName, asOf });
  console.log(JSON.stringify(result, null, 2));

  const account = result.accounts.find(row => row.code === "1320");
  const problems: string[] = [];
  if (!account) problems.push("missing 1320 account row");
  if (result.glMinor !== -20000) problems.push(`glMinor ${result.glMinor} != -20000`);
  if (result.postedStatementMinor !== -10000) {
    problems.push(`postedStatementMinor ${result.postedStatementMinor} != -10000`);
  }
  if (result.differenceMinor !== -10000) {
    problems.push(`differenceMinor ${result.differenceMinor} != -10000`);
  }
  if (result.directGlMinor !== -10000) {
    problems.push(`directGlMinor ${result.directGlMinor} != -10000`);
  }
  if (!result.explained) problems.push("difference is not explained by direct GL");
  if (result.unmatchedPostedLineCount !== 2) {
    problems.push(`unmatchedPostedLineCount ${result.unmatchedPostedLineCount} != 2`);
  }
  if (result.draftStatementMinor !== 5000) {
    problems.push(`draftStatementMinor ${result.draftStatementMinor} != 5000`);
  }
  if (account?.status !== "explained") {
    problems.push(`1320 status ${account?.status} != explained`);
  }
  if (result.statements.length !== 4) {
    problems.push(`statement rows ${result.statements.length} != 4`);
  }
  console.log("RESULT", JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
