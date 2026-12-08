import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
import { TrytonPostingService } from "../tryton/posting.js";
import type { Config } from "../config.js";

/**
 * Isolated accounting/inventory QC. Refuses to run against production.
 *
 * Required:
 *   TRYTON_QC=1
 *   TRYTON_BASE_URL, TRYTON_DATABASE, TRYTON_USERNAME, TRYTON_PASSWORD
 *   TRYTON_QC_SKU, TRYTON_QC_SELLER
 */
if (process.env.TRYTON_QC !== "1") {
  throw new Error("Refusing to run: set TRYTON_QC=1 for an isolated database");
}
const baseUrl = process.env.TRYTON_BASE_URL ?? "";
const database = process.env.TRYTON_DATABASE ?? "";
if (!baseUrl || !database) throw new Error("TRYTON_BASE_URL and TRYTON_DATABASE are required");
if (/buildkart_tryton$|ops\.gobazarbee|api\.gobazarbee/i.test(`${baseUrl} ${database}`)) {
  throw new Error("Refusing to run against production Tryton");
}
const sku = process.env.TRYTON_QC_SKU ?? "QC-SELLER-1";
const seller = process.env.TRYTON_QC_SELLER ?? "sel_01M81RWH7P9AEFKB1R74JGS2G1";

const config = {
  trytonBaseUrl: baseUrl,
  trytonDatabase: database,
  trytonUsername: process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword: process.env.TRYTON_PASSWORD ?? "",
} as Config;

const client = new TrytonClient(config);
const erp = new TrytonErp(client, config.trytonUsername);
const posting = new TrytonPostingService(client);

const reference = `QC-COD-${new Date().toISOString().slice(0, 10)}-001`;
const adjustmentKey = `QC-ADJ-${new Date().toISOString().slice(0, 10)}-001`;

const journal = {
  company: "BazarBee India",
  journal: "COD-DUES",
  date: "2026-12-09",
  description: "QC COD dues",
  reference,
  amountUnit: "minor" as const,
  lines: [
    { account: "1200", party: `SELLER-${seller}`, debit: 15816, credit: 0 },
    { account: "4000", debit: 0, credit: 11970 },
    { account: "2200", debit: 0, credit: 2155 },
    { account: "2210", debit: 0, credit: 1691 },
  ],
};

const run = async () => {
  await erp.warmup();
  const before = await erp.stockSummary(sku);
  const firstMove = await erp.postStockAdjustment({
    operationKey: adjustmentKey,
    sku,
    sellerId: seller,
    quantity: 5,
  });
  const retryMove = await erp.postStockAdjustment({
    operationKey: adjustmentKey,
    sku,
    sellerId: seller,
    quantity: 5,
  });
  const after = await erp.stockSummary(sku);
  const firstJournal = await posting.postJournal(journal);
  const retryJournal = await posting.postJournal(journal);

  console.log(JSON.stringify({
    reference,
    adjustmentKey,
    stock: {
      beforeOnHand: before.on_hand,
      afterOnHand: after.on_hand,
      firstMove,
      retryMove,
      idempotent: firstMove.moveId === retryMove.moveId,
      sellerLocation: after.locations.find(location => location.name === "Seller PowerMax Depot"),
    },
    journal: {
      first: firstJournal,
      retry: retryJournal,
      idempotent: firstJournal.moveId === retryJournal.moveId,
    },
  }, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
