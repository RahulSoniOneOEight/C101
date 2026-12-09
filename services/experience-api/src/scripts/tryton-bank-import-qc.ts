import { TrytonClient } from "../tryton/client.js";
import { importBankStatement } from "../tryton/bank-statement-import.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const csv = [
  "Date,Narration,Withdrawal,Deposit,Reference",
  "09/12/2026,Supplier payment BBT-000008,100.00,,BBT-000008",
].join("\n");

const mt940 = [
  ":20:QC-MT940-IMPORT",
  ":25:123456789",
  ":28C:1",
  ":60F:C261210INR0,00",
  ":61:261210C50,00NTRFRCPT-QC-1",
  ":86:Customer receipt QC",
  ":62F:C261210INR50,00",
].join("\n");

const run = async () => {
  const client = new TrytonClient(config);
  await client.login();
  const companyId = Number(process.env.TRYTON_COMPANY_ID ?? 2);
  const journalId = Number(process.env.STATEMENT_JOURNAL_ID ?? 1);
  await client.clearRuleCache();
  client.setContext({ company: companyId, companies: [companyId] });

  const csvStatement = await importBankStatement(client, {
    companyId,
    statementJournalId: journalId,
    format: "csv",
    content: csv,
    name: "QC CSV import 2026-12-09",
  });
  console.log("CSV", JSON.stringify(csvStatement, null, 2));

  const mtStatement = await importBankStatement(client, {
    companyId,
    statementJournalId: journalId,
    format: "mt940",
    content: mt940,
    name: "QC MT940 import 2026-12-10",
  });
  console.log("MT940", JSON.stringify(mtStatement, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
