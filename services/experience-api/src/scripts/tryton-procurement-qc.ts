import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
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
  const erp = new TrytonErp(
    new TrytonClient(config, { username, password }),
    username,
    "BazarBee Trading",
  );
  await erp.warmup();
  const reference = process.env.PO_REFERENCE ?? `QC-ADMIN-PO-${Date.now()}`;
  const created = await erp.createPurchase({
    supplierCode: process.env.PO_SUPPLIER ?? "SUP-QC",
    sku: process.env.PO_SKU ?? "QC-TRADING-AVG",
    quantity: Number(process.env.PO_QUANTITY ?? 3),
    unitPrice: process.env.PO_UNIT_PRICE ?? "12.50",
    date: process.env.PO_DATE ?? "2026-12-09",
    reference,
  });
  console.log("CREATED", JSON.stringify(created, null, 2));

  const received = await erp.receivePurchase(created.id);
  console.log("RECEIVED", JSON.stringify(received, null, 2));

  const billed = await erp.postPurchaseBill(created.id);
  console.log("BILLED", JSON.stringify(billed, null, 2));

  const list = await erp.listPurchases(5);
  console.log("LIST", JSON.stringify(list, null, 2));
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
