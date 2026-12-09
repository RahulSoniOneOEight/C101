import { loadConfig } from "../config.js";
import {
  INDIA_COMPANY,
  TRADING_COMPANY,
  TrytonCompanies,
} from "../tryton/company-clients.js";
import { loadFinancialReports } from "../tryton/financial-reports.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (Array.isArray(value) && value.length) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

async function check(companies: TrytonCompanies, companyName: string, sku: string) {
  const erp = companies.erpFor(companyName);
  await erp.warmup();
  const stock = await erp.stockSummary(sku);
  const client = companies.clientFor(companyName);
  const ids = await client.search("account.move", [], 1000);
  const rows = ids.length
    ? await client.read("account.move", ids, ["id", "company"])
    : [];
  const visible = [...new Set(rows.map(row => idOf(row.company)))].sort();
  const report = await loadFinancialReports(client, {
    companyName,
    period: process.env.REPORT_PERIOD ?? "2026-12",
  });
  return {
    companyName,
    sku,
    onHand: stock.on_hand,
    accountMoves: rows.length,
    visibleCompanies: visible,
    trialBalanceBalanced: report.trialBalance.balanced,
    balanceSheetBalanced: report.balanceSheet.balanced,
    cashFlowReconciled: report.cashFlow.reconciled,
  };
}

const run = async () => {
  const companies = new TrytonCompanies(loadConfig(process.env));
  if (!companies.isolated) {
    throw new Error("Dedicated India/Trading Tryton credentials are required");
  }
  const india = await check(companies, INDIA_COMPANY, "QC-STOCK-FLOW");
  const trading = await check(companies, TRADING_COMPANY, "QC-TRADING-AVG");
  console.log(JSON.stringify({ isolated: companies.isolated, india, trading }, null, 2));

  const problems = [india, trading].flatMap(result => {
    const expected = result.companyName === INDIA_COMPANY
      ? [1]
      : [2];
    const issues: string[] = [];
    if (JSON.stringify(result.visibleCompanies) !== JSON.stringify(expected)) {
      issues.push(`${result.companyName}: visible companies ${result.visibleCompanies}`);
    }
    if (!result.trialBalanceBalanced) issues.push(`${result.companyName}: TB unbalanced`);
    if (!result.balanceSheetBalanced) issues.push(`${result.companyName}: BS unbalanced`);
    if (!result.cashFlowReconciled) issues.push(`${result.companyName}: cash flow unreconciled`);
    return issues;
  });
  console.log("RESULT", JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
