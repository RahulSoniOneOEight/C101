import pg from "pg";
import { TrytonClient } from "../tryton/client.js";
import { TrytonPostingOutbox } from "../tryton/outbox.js";
import { TrytonPostingService } from "../tryton/posting.js";
import { enqueueCodSettlements } from "../tryton/settlements.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.QC_DATABASE_URL) throw new Error("QC_DATABASE_URL is required");
if (/buildkart_experience|gobazarbee/i.test(process.env.QC_DATABASE_URL)) {
  throw new Error("Refusing to run against production");
}

const seller = process.env.TRYTON_QC_SELLER ?? "sel_01M81RWH7P9AEFKB1R74JGS2G1";
const period = "2026-12";
const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL ?? "",
  trytonDatabase: process.env.TRYTON_DATABASE ?? "",
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const pool = new pg.Pool({ connectionString: process.env.QC_DATABASE_URL });
const outbox = new TrytonPostingOutbox(
  pool as unknown as { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  new TrytonPostingService(new TrytonClient(config)),
);

const run = async () => {
  await outbox.ensureSchema();
  await pool.query("DELETE FROM tryton_posting_outbox");
  const result = await enqueueCodSettlements(outbox, [{
    seller_id: seller,
    period,
    amount_due_minor: 15816,
    commission_minor: 11970,
    gst_on_commission_minor: 2155,
    tcs_minor: 1691,
    cod_fee_minor: 0,
    adjustments_minor: 0,
    receipts: [
      { id: "rcpt_qc_1", amount_minor: 5816, received_at: "2026-12-20T00:00:00.000Z" },
      { id: "rcpt_qc_2", amount_minor: 10000, received_at: "2026-12-31T00:00:00.000Z" },
    ],
  }], { company: "BazarBee India", date: "2026-12-31" });
  const first = await outbox.postPending();
  const second = await outbox.postPending();
  const rows = await pool.query("SELECT reference, status, move_id, move_number, last_error FROM tryton_posting_outbox ORDER BY id");
  const entries = first.filter(entry => result.references.includes(entry.reference));

  const client = new TrytonClient(config);
  const search = async (model: string, domain: unknown[]) => client.search(model, domain, 20);
  const moveIds = rows.rows.map(row => Number(row.move_id)).filter(Boolean);
  const lineIds = await search("account.move.line", [["move", "in", moveIds]]);
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, ["account", "debit", "credit"])
    : [];
  const accountIds = [...new Set(lines.map(line => Number(line.account)))];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["code"])
    : [];
  const codeById = new Map(accounts.map(account => [Number(account.id), String(account.code)]));
  const amount = (value: unknown): number => {
    if (value && typeof value === "object" && "decimal" in value) {
      return Number((value as { decimal: string }).decimal);
    }
    return Number(value ?? 0);
  };
  const balances: Record<string, { debit: number; credit: number }> = {};
  for (const line of lines) {
    const code = codeById.get(Number(line.account)) ?? String(line.account);
    balances[code] ??= { debit: 0, credit: 0 };
    balances[code].debit += amount(line.debit);
    balances[code].credit += amount(line.credit);
  }

  console.log(JSON.stringify({
    references: result.references,
    outbox: rows.rows,
    firstRunEntries: entries.length,
    secondRunPending: second.length,
    duplicateOnRetry: new Set(rows.rows.map(row => String(row.reference))).size !== rows.rows.length,
    balances,
    receivableNet: (balances["1200"]?.debit ?? 0) - (balances["1200"]?.credit ?? 0),
    clearingDebit: balances["1120"]?.debit ?? 0,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
