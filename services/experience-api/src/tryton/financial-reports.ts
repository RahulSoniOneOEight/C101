import { decimalToMinor } from "./bank-matching.js";

export interface FinancialReportRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  setContext?(context: Record<string, unknown>): void;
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

export interface FinancialReports {
  trialBalance: TrialBalanceReport;
  profitLoss: ProfitLossReport;
}

export interface LoadFinancialReportsInput {
  companyName: string;
  period: string;
}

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

export async function loadFinancialReports(
  client: FinancialReportRpc,
  input: LoadFinancialReportsInput,
): Promise<FinancialReports> {
  const { start, end } = periodBounds(input.period);
  const companyId = await resolveCompanyId(client, input.companyName);
  client.setContext?.({ company: companyId, companies: [companyId] });

  const moveIds = await client.search("account.move", [
    ["company", "=", companyId],
    ["state", "=", "posted"],
    ["date", ">=", start],
    ["date", "<=", end],
  ], 5000);
  const moves = moveIds.length
    ? await client.read("account.move", moveIds, ["id", "lines"])
    : [];
  const lineIds = moves.flatMap(move =>
    Array.isArray(move.lines)
      ? move.lines.map(Number).filter(Number.isSafeInteger)
      : [],
  );
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, ["id", "account", "debit", "credit"])
    : [];
  const accountIds = [
    ...new Set(
      lines.map(line => idOf(line.account)).filter((id): id is number => id !== null),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code", "name"])
    : [];
  const accountById = new Map(accounts.map(account => [Number(account.id), account]));

  const byAccount = new Map<number, { debit: number; credit: number }>();
  for (const line of lines) {
    const accountId = idOf(line.account);
    if (!accountId) continue;
    const values = byAccount.get(accountId) ?? { debit: 0, credit: 0 };
    values.debit += Number(decimalToMinor(line.debit));
    values.credit += Number(decimalToMinor(line.credit));
    byAccount.set(accountId, values);
  }

  const rows: TrialBalanceRow[] = [...byAccount.entries()]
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

  const totalDebitMinor = rows.reduce((sum, row) => sum + row.debitMinor, 0);
  const totalCreditMinor = rows.reduce((sum, row) => sum + row.creditMinor, 0);
  const differenceMinor = totalDebitMinor - totalCreditMinor;
  const incomeRows = rows.filter(row => row.class === "income");
  const expenseRows = rows.filter(row => row.class === "expense");
  const incomeMinor = incomeRows.reduce((sum, row) => sum + row.creditMinor - row.debitMinor, 0);
  const expensesMinor = expenseRows.reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0);

  return {
    trialBalance: {
      companyName: input.companyName,
      period: input.period,
      rows,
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
      netMinor: incomeMinor - expensesMinor,
      incomeRows,
      expenseRows,
    },
  };
}
