import { decimalToMinor } from "./bank-matching.js";

export interface TrytonReconcileRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  setContext?(context: Record<string, unknown>): void;
}

export interface AdminCodDues {
  sellerId: string;
  amountMinor: number;
}

export interface AdminCodReceipt {
  sellerId: string;
  amountMinor: number;
}

export interface CodReconciliationRow {
  sellerId: string;
  adminDuesMinor: number;
  trytonDuesMinor: number;
  duesDifferenceMinor: number;
  adminReceiptsMinor: number;
  trytonReceiptsMinor: number;
  receiptsDifferenceMinor: number;
  status: "matched" | "exception";
}

export interface CodReconciliationResult {
  companyName: string;
  period: string;
  rows: CodReconciliationRow[];
  adminDuesTotalMinor: number;
  trytonDuesTotalMinor: number;
  adminReceiptsTotalMinor: number;
  trytonReceiptsTotalMinor: number;
  unexplainedDifferenceMinor: number;
}

export interface LoadCodReconciliationInput {
  companyName: string;
  period: string;
  dues: AdminCodDues[];
  receipts: AdminCodReceipt[];
}

const MOVE_PAGE = 500;

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function addTo(map: Map<string, number>, key: string, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export function reconcileCodRows(
  companyName: string,
  period: string,
  dues: AdminCodDues[],
  receipts: AdminCodReceipt[],
  trytonDues: Map<string, number>,
  trytonReceipts: Map<string, number>,
): CodReconciliationResult {
  const adminDues = new Map<string, number>();
  const adminReceipts = new Map<string, number>();
  for (const row of dues) addTo(adminDues, row.sellerId, row.amountMinor);
  for (const row of receipts) addTo(adminReceipts, row.sellerId, row.amountMinor);

  const sellers = new Set([
    ...adminDues.keys(),
    ...adminReceipts.keys(),
    ...trytonDues.keys(),
    ...trytonReceipts.keys(),
  ]);
  const rows = [...sellers].sort().map(sellerId => {
    const adminDuesMinor = adminDues.get(sellerId) ?? 0;
    const trytonDuesMinor = trytonDues.get(sellerId) ?? 0;
    const adminReceiptsMinor = adminReceipts.get(sellerId) ?? 0;
    const trytonReceiptsMinor = trytonReceipts.get(sellerId) ?? 0;
    const duesDifferenceMinor = adminDuesMinor - trytonDuesMinor;
    const receiptsDifferenceMinor = adminReceiptsMinor - trytonReceiptsMinor;
    return {
      sellerId,
      adminDuesMinor,
      trytonDuesMinor,
      duesDifferenceMinor,
      adminReceiptsMinor,
      trytonReceiptsMinor,
      receiptsDifferenceMinor,
      status: duesDifferenceMinor === 0 && receiptsDifferenceMinor === 0
        ? "matched" as const
        : "exception" as const,
    };
  });

  const adminDuesTotalMinor = sum(rows.map(row => row.adminDuesMinor));
  const trytonDuesTotalMinor = sum(rows.map(row => row.trytonDuesMinor));
  const adminReceiptsTotalMinor = sum(rows.map(row => row.adminReceiptsMinor));
  const trytonReceiptsTotalMinor = sum(rows.map(row => row.trytonReceiptsMinor));
  return {
    companyName,
    period,
    rows,
    adminDuesTotalMinor,
    trytonDuesTotalMinor,
    adminReceiptsTotalMinor,
    trytonReceiptsTotalMinor,
    unexplainedDifferenceMinor: sum(rows.map(
      row => Math.abs(row.duesDifferenceMinor) + Math.abs(row.receiptsDifferenceMinor),
    )),
  };
}

async function resolveCompanyId(
  client: TrytonReconcileRpc,
  companyName: string,
): Promise<number> {
  const parties = await client.search("party.party", [["name", "=", companyName]], 5);
  for (const party of parties) {
    const companies = await client.search("company.company", [["party", "=", party]], 1);
    if (companies.length) return companies[0];
  }
  throw new Error(`Unknown Tryton company: ${companyName}`);
}

async function loadReferencedMoves(
  client: TrytonReconcileRpc,
  companyId: number,
  prefix: string,
): Promise<Array<{ reference: string; amountMinor: number }>> {
  const ids = await client.search("account.move", [
    ["company", "=", companyId],
    ["state", "=", "posted"],
    ["bazarbee_reference", "like", `${prefix}%`],
  ], MOVE_PAGE);
  if (!ids.length) return [];
  const moves = await client.read("account.move", ids, [
    "id",
    "number",
    "state",
    "bazarbee_reference",
    "lines",
  ]);
  const lineIds = moves.flatMap(move =>
    Array.isArray(move.lines)
      ? move.lines.map(Number).filter(Number.isSafeInteger)
      : [],
  );
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, ["id", "debit", "credit"])
    : [];
  const debitByLine = new Map(
    lines.map(line => [Number(line.id), Number(decimalToMinor(line.debit))]),
  );
  return moves
    .filter(move => String(move.state) === "posted")
    .map(move => ({
      reference: String(move.bazarbee_reference ?? ""),
      amountMinor: (Array.isArray(move.lines) ? move.lines : [])
        .map(Number)
        .reduce((total, lineId) => total + (debitByLine.get(lineId) ?? 0), 0),
    }))
    .filter(move => move.reference.startsWith(prefix));
}

function sellerFromReference(reference: string, prefix: string): string {
  const suffix = reference.slice(prefix.length);
  return suffix.split(":", 1)[0] ?? "";
}

export async function loadCodReconciliation(
  client: TrytonReconcileRpc,
  input: LoadCodReconciliationInput,
): Promise<CodReconciliationResult> {
  if (!/^\d{4}-\d{2}$/.test(input.period)) {
    throw new Error("period must be YYYY-MM");
  }
  const companyId = await resolveCompanyId(client, input.companyName);
  client.setContext?.({ company: companyId, companies: [companyId] });

  const duesPrefix = `COD-DUES:${input.period}:`;
  const receiptsPrefix = `COD-RCPT:${input.period}:`;
  const [dueMoves, receiptMoves] = await Promise.all([
    loadReferencedMoves(client, companyId, duesPrefix),
    loadReferencedMoves(client, companyId, receiptsPrefix),
  ]);

  const trytonDues = new Map<string, number>();
  for (const move of dueMoves) {
    const sellerId = sellerFromReference(move.reference, duesPrefix);
    if (sellerId) addTo(trytonDues, sellerId, move.amountMinor);
  }
  const trytonReceipts = new Map<string, number>();
  for (const move of receiptMoves) {
    const sellerId = sellerFromReference(move.reference, receiptsPrefix);
    if (sellerId) addTo(trytonReceipts, sellerId, move.amountMinor);
  }

  return reconcileCodRows(
    input.companyName,
    input.period,
    input.dues,
    input.receipts,
    trytonDues,
    trytonReceipts,
  );
}
