import pg from "pg";
import { TrytonClient } from "../tryton/client.js";
import { TrytonPostingOutbox } from "../tryton/outbox.js";
import { TrytonPostingService } from "../tryton/posting.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") {
  throw new Error("Refusing to run: set TRYTON_QC=1");
}
const url = process.env.QC_DATABASE_URL ?? "";
if (!url) throw new Error("QC_DATABASE_URL is required");
if (/buildkart_experience|gobazarbee/i.test(url)) {
  throw new Error("Refusing to run against a production database");
}

const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL ?? "",
  trytonDatabase: process.env.TRYTON_DATABASE ?? "",
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const reference = `QC-OUTBOX-${new Date().toISOString().slice(0, 10)}-001`;
const pool = new pg.Pool({ connectionString: url });
const outbox = new TrytonPostingOutbox(
  pool as unknown as { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  new TrytonPostingService(new TrytonClient(config)),
);

const run = async () => {
  await outbox.ensureSchema();
  await pool.query("DELETE FROM tryton_posting_outbox WHERE reference = $1", [reference]);
  const queued = await outbox.enqueue({
    company: "BazarBee India",
    journal: "COD-DUES",
    date: "2026-12-09",
    description: "QC outbox COD dues",
    reference,
    amountUnit: "minor",
    lines: [
      { account: "1200", party: "SELLER-sel_01M81RWH7P9AEFKB1R74JGS2G1", debit: 15816, credit: 0 },
      { account: "4000", debit: 0, credit: 11970 },
      { account: "2200", debit: 0, credit: 2155 },
      { account: "2210", debit: 0, credit: 1691 },
    ],
  });
  const first = await outbox.postPending();
  const second = await outbox.postPending();
  const stored = await outbox.get(reference);
  console.log(JSON.stringify({
    queued,
    firstRun: first.find(entry => entry.reference === reference),
    secondRun: second.find(entry => entry.reference === reference) ?? null,
    stored,
    postedOnce: first.filter(entry => entry.reference === reference && entry.status === "posted").length === 1,
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
