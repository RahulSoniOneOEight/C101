import { decimalToMinor } from "./bank-matching.js";

export interface FinancialReportRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  setContext?(context: Record<string, unknown>): void;
  clearRuleCache?(): Promise<void>;
}

export type AccountClass = "asset" | "liability" | "equity" | "income" | "expense" | "other";

export interface TrialBalanceRow {
  code: string;
  name: string;
  class: AccountClass;
  debitMinor: number;
  creditMinor: number;
  balanceMinor: number;
}

export interface TrialBalanceReport {
  companyName: string;
  period: string;
  rows: TrialBalanceRow[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  differenceMinor: number;
  balanced: boolean;
}

export interface ProfitLossReport {
  companyName: string;
  period: string;
  incomeMinor: number;
  expensesMinor: number;
  netMinor: number;
  incomeRows: TrialBalanceRow[];
  expenseRows: TrialBalanceRow[];
}

export interface BalanceSheetRow {
  code: string;
  name: string;
  class: AccountClass;
  balanceMinor: number;
}

export interface BalanceSheetReport {
  companyName: string;
  period: string;
  asOf: string;
  assetRows: BalanceSheetRow[];
  liabilityRows: BalanceSheetRow[];
  equityRows: BalanceSheetRow[];
  priorEarningsMinor: number;
  periodProfitMinor: number;
  totalAssetsMinor: number;
  totalLiabilitiesMinor: number;
  totalEquityMinor: number;
  differenceMinor: number;
  balanced: boolean;
}

export type CashFlowCategory = "operating" | "investing" | "financing";

export interface CashFlowRow {
  category: CashFlowCategory;
  inflowMinor: number;
  outflowMinor: number;
  netMinor: number;
}

export interface CashFlowReport {
  companyName: string;
  period: string;
  openingCashMinor: number;
  closingCashMinor: number;
  netChangeMinor: number;
  rows: CashFlowRow[];
  reconciled: boolean;
}

export interface FinancialReports {
  trialBalance: TrialBalanceReport;
  profitLoss: ProfitLossReport;
  balanceSheet: BalanceSheetReport;
  cashFlow: CashFlowReport;
}

export interface LoadFinancialReportsInput {
  companyName: string;
  period: string;
}

export const CASH_ACCOUNT_CODES = new Set([
  "1120", // Cash / UPI Clearing - COD (platform chart)
  "1320",
  "1330",
  "1340",
  "1350",
]);

function periodBounds(period: string): { start: string; end: string } {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error("period must be YYYY-MM");
  const [year, month] = period.split("-").map(Number);
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const end = new Date(Date.UTC(nextYear, nextMonth - 1, 0))
    .toISOString()
    .slice(0, 10);
  return { start, end };
}

function accountClass(code: string): AccountClass {
  const first = code.trim().charAt(0);
  if (first === "1") return "asset";
  if (first === "2") return "liability";
  if (first === "3") return "equity";
  if (first === "4") return "income";
  if (first === "5") return "expense";
  return "other";
}

async function resolveCompanyId(
  client: FinancialReportRpc,
  companyName: string,
): Promise<number> {
  const parties = await client.search("party.party", [["name", "=", companyName]], 5);
  for (const party of parties) {
    const companies = await client.search("company.company", [["party", "=", party]], 1);
    if (companies.length) return companies[0];
  }
  throw new Error(`Unknown Tryton company: ${companyName}`);
}

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (Array.isArray(value) && value.length > 0) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

function dateOf(value: unknown): string {
  if (typeof value === "string") return value.slice(0, 10);
  if (value && typeof value === "object") {
    const record = value as { year?: unknown; month?: unknown; day?: unknown };
    if (record.year && record.month && record.day) {
      const pad = (part: unknown) => String(part).padStart(2, "0");
      return `${record.year}-${pad(record.month)}-${pad(record.day)}`;
    }
  }
  return "";
}

function netProfit(rows: TrialBalanceRow[]): number {
  return rows.reduce((sum, row) => {
    if (row.class === "income") return sum + row.creditMinor - row.debitMinor;
    if (row.class === "expense") return sum - (row.debitMinor - row.creditMinor);
    return sum;
  }, 0);
}

function cashCategory(code: string, accountType: string): CashFlowCategory {
  if (accountType === "equity") return "financing";
  if (accountType === "liability") {
    return code === "2120" || code === "2130" ? "financing" : "operating";
  }
  if (accountType === "asset") {
    const numeric = Number(code);
    if (Number.isFinite(numeric)) {
      if (numeric >= 1100 && numeric < 1130) return "operating";
      if (numeric >= 1360 && numeric < 1380) return "investing";
      if (numeric < 1200) return "investing";
    }
    return "operating";
  }
  return "operating";
}

export async function loadFinancialReports(
  client: FinancialReportRpc,
  input: LoadFinancialReportsInput,
): Promise<FinancialReports> {
  const { start, end } = periodBounds(input.period);
  const companyId = await resolveCompanyId(client, input.companyName);
  client.setContext?.({ company: companyId, companies: [companyId] });
  // The rule cache may have been populated by the company lookup. Rebuild it
  // under the target company so `company in companies` matches the domain.
  await client.clearRuleCache?.();

  const moveIds = await client.search("account.move", [
    ["company", "=", companyId],
    ["state", "=", "posted"],
    ["date", "<=", end],
  ], 20000);
  const moves = moveIds.length
    ? await client.read("account.move", moveIds, ["id", "date", "lines"])
    : [];
  const moveDate = new Map<number, string>();
  const moveLineIds = new Map<number, number[]>();
  for (const move of moves) {
    const moveId = Number(move.id);
    moveDate.set(moveId, dateOf(move.date));
    moveLineIds.set(
      moveId,
      Array.isArray(move.lines)
        ? move.lines.map(Number).filter(Number.isSafeInteger)
        : [],
    );
  }
  const lineIds = [...moveLineIds.values()].flat();
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, [
      "id",
      "account",
      "debit",
      "credit",
    ])
    : [];
  const lineById = new Map(lines.map(line => [Number(line.id), line]));
  const accountIds = [
    ...new Set(
      lines.map(line => idOf(line.account)).filter((id): id is number => id !== null),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code", "name", "type"])
    : [];
  const accountById = new Map(accounts.map(account => [Number(account.id), account]));

  function rowsFor(lineSet: Record<string, unknown>[]): TrialBalanceRow[] {
    const byAccount = new Map<number, { debit: number; credit: number }>();
    for (const line of lineSet) {
      const accountId = idOf(line.account);
      if (!accountId) continue;
      const values = byAccount.get(accountId) ?? { debit: 0, credit: 0 };
      values.debit += Number(decimalToMinor(line.debit));
      values.credit += Number(decimalToMinor(line.credit));
      byAccount.set(accountId, values);
    }
    return [...byAccount.entries()]
      .map(([accountId, values]) => {
        const account = accountById.get(accountId);
        const code = String(account?.code ?? accountId);
        return {
          code,
          name: String(account?.name ?? ""),
          class: accountClass(code),
          debitMinor: values.debit,
          creditMinor: values.credit,
          balanceMinor: values.debit - values.credit,
        };
      })
      .sort((left, right) => left.code.localeCompare(right.code));
  }

  function linesOf(moveIds: number[], predicate: (date: string) => boolean) {
    return moveIds
      .filter(moveId => predicate(moveDate.get(moveId) ?? ""))
      .flatMap(moveId =>
        (moveLineIds.get(moveId) ?? [])
          .map(lineId => lineById.get(lineId))
          .filter((line): line is Record<string, unknown> => Boolean(line)),
      );
  }

  const allMoveIds = moves.map(move => Number(move.id));
  const periodLines = linesOf(allMoveIds, date => date >= start && date <= end);
  const priorLines = linesOf(allMoveIds, date => date < start);
  const cumulativeLines = [...priorLines, ...periodLines];

  const periodRows = rowsFor(periodLines);
  const cumulativeRows = rowsFor(cumulativeLines);
  const priorRows = rowsFor(priorLines);

  const totalDebitMinor = periodRows.reduce((sum, row) => sum + row.debitMinor, 0);
  const totalCreditMinor = periodRows.reduce((sum, row) => sum + row.creditMinor, 0);
  const differenceMinor = totalDebitMinor - totalCreditMinor;
  const incomeRows = periodRows.filter(row => row.class === "income");
  const expenseRows = periodRows.filter(row => row.class === "expense");
  const incomeMinor = incomeRows.reduce((sum, row) => sum + row.creditMinor - row.debitMinor, 0);
  const expensesMinor = expenseRows.reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0);
  const periodProfitMinor = incomeMinor - expensesMinor;
  const priorEarningsMinor = netProfit(priorRows);

  const assetRows = cumulativeRows
    .filter(row => row.class === "asset")
    .map(row => ({ code: row.code, name: row.name, class: row.class, balanceMinor: row.balanceMinor }));
  const liabilityRows = cumulativeRows
    .filter(row => row.class === "liability")
    .map(row => ({
      code: row.code,
      name: row.name,
      class: row.class,
      balanceMinor: row.creditMinor - row.debitMinor,
    }));
  const equityRows = cumulativeRows
    .filter(row => row.class === "equity")
    .map(row => ({
      code: row.code,
      name: row.name,
      class: row.class,
      balanceMinor: row.creditMinor - row.debitMinor,
    }));
  const totalAssetsMinor = assetRows.reduce((sum, row) => sum + row.balanceMinor, 0);
  const totalLiabilitiesMinor = liabilityRows.reduce((sum, row) => sum + row.balanceMinor, 0);
  const totalEquityMinor =
    equityRows.reduce((sum, row) => sum + row.balanceMinor, 0) +
    priorEarningsMinor +
    periodProfitMinor;
  const sheetDifferenceMinor =
    totalAssetsMinor - totalLiabilitiesMinor - totalEquityMinor;

  const cashAccountIds = new Set(
    accounts
      .filter(account => {
        const code = String(account.code ?? "");
        return String(account.type ?? "") === "cash" || CASH_ACCOUNT_CODES.has(code);
      })
      .map(account => Number(account.id)),
  );
  const categoryTotals = new Map<CashFlowCategory, { inflow: number; outflow: number }>([
    ["operating", { inflow: 0, outflow: 0 }],
    ["investing", { inflow: 0, outflow: 0 }],
    ["financing", { inflow: 0, outflow: 0 }],
  ]);
  let netChangeMinor = 0;
  for (const moveId of allMoveIds) {
    const date = moveDate.get(moveId) ?? "";
    if (date < start || date > end) continue;
    const moveLines = (moveLineIds.get(moveId) ?? [])
      .map(lineId => lineById.get(lineId))
      .filter((line): line is Record<string, unknown> => Boolean(line));
    let cashDelta = 0;
    const nonCash: { amount: number; category: CashFlowCategory }[] = [];
    for (const line of moveLines) {
      const accountId = idOf(line.account);
      if (!accountId) continue;
      const amount =
        Number(decimalToMinor(line.debit)) - Number(decimalToMinor(line.credit));
      if (cashAccountIds.has(accountId)) {
        cashDelta += amount;
        continue;
      }
      const account = accountById.get(accountId);
      const code = String(account?.code ?? accountId);
      const type = String(account?.type ?? accountClass(code));
      nonCash.push({ amount, category: cashCategory(code, type) });
    }
    if (cashDelta === 0 || nonCash.length === 0) continue;
    netChangeMinor += cashDelta;
    const primary = nonCash.reduce((largest, candidate) =>
      Math.abs(candidate.amount) > Math.abs(largest.amount) ? candidate : largest,
    );
    const totals = categoryTotals.get(primary.category)!;
    if (cashDelta > 0) totals.inflow += cashDelta;
    else totals.outflow += -cashDelta;
  }

  const openingCashMinor = priorLines.reduce((sum, line) => {
    const accountId = idOf(line.account);
    if (!accountId || !cashAccountIds.has(accountId)) return sum;
    return sum + Number(decimalToMinor(line.debit)) - Number(decimalToMinor(line.credit));
  }, 0);
  const closingCashMinor = openingCashMinor + netChangeMinor;

  return {
    trialBalance: {
      companyName: input.companyName,
      period: input.period,
      rows: periodRows,
      totalDebitMinor,
      totalCreditMinor,
      differenceMinor,
      balanced: differenceMinor === 0,
    },
    profitLoss: {
      companyName: input.companyName,
      period: input.period,
      incomeMinor,
      expensesMinor,
      netMinor: periodProfitMinor,
      incomeRows,
      expenseRows,
    },
    balanceSheet: {
      companyName: input.companyName,
      period: input.period,
      asOf: end,
      assetRows,
      liabilityRows,
      equityRows,
      priorEarningsMinor,
      periodProfitMinor,
      totalAssetsMinor,
      totalLiabilitiesMinor,
      totalEquityMinor,
      differenceMinor: sheetDifferenceMinor,
      balanced: sheetDifferenceMinor === 0,
    },
    cashFlow: {
      companyName: input.companyName,
      period: input.period,
      openingCashMinor,
      closingCashMinor,
      netChangeMinor,
      rows: [...categoryTotals.entries()].map(([category, totals]) => ({
        category,
        inflowMinor: totals.inflow,
        outflowMinor: totals.outflow,
        netMinor: totals.inflow - totals.outflow,
      })),
      reconciled: closingCashMinor === openingCashMinor + netChangeMinor,
    },
  };
}
