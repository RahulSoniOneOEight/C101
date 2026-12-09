import { TrytonClient } from "../tryton/client.js";
import { loadFinancialReports } from "../tryton/financial-reports.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const companyName = process.env.REPORT_COMPANY ?? "BazarBee India";
const trading = companyName.trim().toLowerCase() === "bazarbee trading";
const username = trading
  ? process.env.TRYTON_TRADING_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin"
  : process.env.TRYTON_INDIA_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin";
const password = trading
  ? process.env.TRYTON_TRADING_PASSWORD ?? process.env.TRYTON_PASSWORD ?? ""
  : process.env.TRYTON_INDIA_PASSWORD ?? process.env.TRYTON_PASSWORD ?? "";
const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: username,
  trytonPassword: password,
} as Config;

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  await client.login();
  const result = await loadFinancialReports(client, {
    companyName,
    period: process.env.REPORT_PERIOD ?? "2026-12",
  });
  console.log(JSON.stringify({
    trialBalance: {
      rows: result.trialBalance.rows.length,
      totalDebitMinor: result.trialBalance.totalDebitMinor,
      totalCreditMinor: result.trialBalance.totalCreditMinor,
      differenceMinor: result.trialBalance.differenceMinor,
      balanced: result.trialBalance.balanced,
    },
    profitLoss: {
      incomeMinor: result.profitLoss.incomeMinor,
      expensesMinor: result.profitLoss.expensesMinor,
      netMinor: result.profitLoss.netMinor,
      incomeRows: result.profitLoss.incomeRows.length,
      expenseRows: result.profitLoss.expenseRows.length,
    },
    balanceSheet: {
      asOf: result.balanceSheet.asOf,
      assets: result.balanceSheet.assetRows.length,
      liabilities: result.balanceSheet.liabilityRows.length,
      equity: result.balanceSheet.equityRows.length,
      assetRows: result.balanceSheet.assetRows,
      liabilityRows: result.balanceSheet.liabilityRows,
      equityRows: result.balanceSheet.equityRows,
      totalAssetsMinor: result.balanceSheet.totalAssetsMinor,
      totalLiabilitiesMinor: result.balanceSheet.totalLiabilitiesMinor,
      totalEquityMinor: result.balanceSheet.totalEquityMinor,
      differenceMinor: result.balanceSheet.differenceMinor,
      balanced: result.balanceSheet.balanced,
    },
    cashFlow: {
      openingCashMinor: result.cashFlow.openingCashMinor,
      closingCashMinor: result.cashFlow.closingCashMinor,
      netChangeMinor: result.cashFlow.netChangeMinor,
      rows: result.cashFlow.rows,
      reconciled: result.cashFlow.reconciled,
    },
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
