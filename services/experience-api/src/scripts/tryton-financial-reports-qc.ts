import { TrytonClient } from "../tryton/client.js";
import { loadFinancialReports } from "../tryton/financial-reports.js";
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
  const result = await loadFinancialReports(client, {
    companyName: process.env.REPORT_COMPANY ?? "BazarBee India",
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
