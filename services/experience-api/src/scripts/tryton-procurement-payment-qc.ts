import { TrytonClient } from "../tryton/client.js";
import { TrytonErp } from "../tryton/erp.js";
import { decimalToMinor } from "../tryton/bank-matching.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const username =
  process.env.TRYTON_TRADING_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin";
const password =
  process.env.TRYTON_TRADING_PASSWORD ?? process.env.TRYTON_PASSWORD ?? "";
const config = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_finance_qc",
  trytonUsername: username,
  trytonPassword: password,
} as Config;

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (Array.isArray(value) && value.length) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

const run = async () => {
  const client = new TrytonClient(config, { username, password });
  const erp = new TrytonErp(client, username, "BazarBee Trading");
  await erp.warmup();

  const reference = `QC-PAY-${Date.now()}`;
  const purchase = await erp.createPurchase({
    supplierCode: process.env.PAY_SUPPLIER ?? "SUP-QC",
    sku: process.env.PAY_SKU ?? "QC-TRADING-AVG",
    quantity: 1,
    unitPrice: process.env.PAY_UNIT_PRICE ?? "12.50",
    date: "2026-12-09",
    reference,
  });
  await erp.receivePurchase(purchase.id);
  const billed = await erp.postPurchaseBill(purchase.id);
  const payment = await erp.payPurchaseBill(purchase.id);
  const retry = await erp.payPurchaseBill(purchase.id);

  const problems: string[] = [];
  if (payment.invoiceState !== "paid" || Number(payment.amountToPay) !== 0) {
    problems.push(
      `invoice ${payment.invoiceId} not paid: ${payment.invoiceState} / ${payment.amountToPay}`,
    );
  }
  if (!payment.paymentMoveId) problems.push("no payment move");
  if (retry.paymentMoveId !== payment.paymentMoveId) {
    problems.push(`retry move ${retry.paymentMoveId} != ${payment.paymentMoveId}`);
  }

  const paymentMoves = await client.search(
    "account.move",
    [["bazarbee_reference", "=", `PAY-BILL:${payment.invoiceId}`]],
    5,
  );
  if (paymentMoves.length !== 1) {
    problems.push(`payment move count ${paymentMoves.length} != 1`);
  }

  let lines: Array<{ code: string; debit: number; credit: number; reconciliation: number | null }> = [];
  if (payment.paymentMoveId) {
    const [move] = await client.read("account.move", [payment.paymentMoveId], [
      "id",
      "number",
      "state",
      "lines",
    ]);
    const lineIds = Array.isArray(move.lines) ? move.lines.map(Number) : [];
    const rows = lineIds.length
      ? await client.read("account.move.line", lineIds, [
        "account",
        "debit",
        "credit",
        "reconciliation",
      ])
      : [];
    const accountIds = [
      ...new Set(rows.map(row => idOf(row.account)).filter((id): id is number => id !== null)),
    ];
    const accounts = accountIds.length
      ? await client.read("account.account", accountIds, ["id", "code"])
      : [];
    const codeById = new Map(accounts.map(row => [Number(row.id), String(row.code)]));
    lines = rows.map(row => ({
      code: codeById.get(idOf(row.account) ?? 0) ?? "",
      debit: Number(decimalToMinor(row.debit)),
      credit: Number(decimalToMinor(row.credit)),
      reconciliation: idOf(row.reconciliation),
    }));
    if (move.state !== "posted") problems.push(`payment move state ${move.state}`);
  }
  const payable = lines.find(line => line.code === "2000");
  const bank = lines.find(line => line.code === "1320");
  if (!payable || payable.debit !== payment.amountMinor) {
    problems.push(`payable line ${JSON.stringify(payable)}`);
  }
  if (!bank || bank.credit !== payment.amountMinor) {
    problems.push(`bank line ${JSON.stringify(bank)}`);
  }
  if (!payable?.reconciliation) problems.push("payment line is not reconciled");

  const [invoice] = await client.read("account.invoice", [payment.invoiceId], [
    "number",
    "state",
    "amount_to_pay",
    "lines_to_pay",
  ]);
  const invoiceLineIds = Array.isArray(invoice.lines_to_pay)
    ? invoice.lines_to_pay.map(Number)
    : [];
  const invoiceLines = invoiceLineIds.length
    ? await client.read("account.move.line", invoiceLineIds, ["reconciliation"])
    : [];
  if (!invoiceLines.every(line => line.reconciliation)) {
    problems.push("invoice payable line is not reconciled");
  }

  console.log(JSON.stringify({
    reference,
    purchaseId: purchase.id,
    purchaseNumber: purchase.number,
    billNumber: billed.invoices[0]?.number ?? null,
    invoiceId: payment.invoiceId,
    invoiceState: invoice.state,
    amountToPayMinor: Number(decimalToMinor(invoice.amount_to_pay)),
    amountMinor: payment.amountMinor,
    paymentMoveId: payment.paymentMoveId,
    paymentNumber: payment.paymentNumber,
    retrySameMove: retry.paymentMoveId === payment.paymentMoveId,
    paymentMoveCount: paymentMoves.length,
    lines,
  }, null, 2));
  console.log("RESULT", JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
