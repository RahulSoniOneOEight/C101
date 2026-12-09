import { decimalToMinor } from "./bank-matching.js";

export interface BankReconciliationRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  setContext?(context: Record<string, unknown>): void;
  clearRuleCache?(): Promise<void>;
}

export interface BankReconciliationAccount {
  accountId: number;
  code: string;
  name: string;
  glBalanceMinor: number;
  statementGlMinor: number;
  directGlMinor: number;
  postedStatementMinor: number;
  draftStatementMinor: number;
  differenceMinor: number;
  unmatchedPostedLineCount: number;
  unmatchedPostedMinor: number;
  draftLineCount: number;
  status: "reconciled" | "explained" | "unexplained";
}

export interface BankReconciliationStatement {
  id: number;
  name: string;
  state: string;
  date: string;
  totalMinor: number;
  glMovementMinor: number;
  differenceMinor: number;
  lineCount: number;
  matchedCount: number;
  unmatchedCount: number;
  toReconcile: boolean;
}

export interface BankReconciliationReport {
  companyName: string;
  asOf: string;
  accounts: BankReconciliationAccount[];
  statements: BankReconciliationStatement[];
  glMinor: number;
  postedStatementMinor: number;
  draftStatementMinor: number;
  differenceMinor: number;
  directGlMinor: number;
  unmatchedPostedLineCount: number;
  unmatchedPostedMinor: number;
  reconciled: boolean;
  explained: boolean;
}

export interface LoadBankReconciliationInput {
  companyName: string;
  asOf?: string;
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

async function resolveCompanyId(
  client: BankReconciliationRpc,
  companyName: string,
): Promise<number> {
  const parties = await client.search("party.party", [["name", "=", companyName]], 5);
  for (const party of parties) {
    const companies = await client.search("company.company", [["party", "=", party]], 1);
    if (companies.length) return companies[0];
  }
  throw new Error(`Unknown Tryton company: ${companyName}`);
}

export async function loadBankReconciliation(
  client: BankReconciliationRpc,
  input: LoadBankReconciliationInput,
): Promise<BankReconciliationReport> {
  const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("asOf must be YYYY-MM-DD");

  const companyId = await resolveCompanyId(client, input.companyName);
  client.setContext?.({ company: companyId, companies: [companyId] });
  await client.clearRuleCache?.();

  const journalIds = await client.search(
    "account.statement.journal",
    [["company", "=", companyId]],
    100,
  );
  const journals = journalIds.length
    ? await client.read("account.statement.journal", journalIds, [
      "id",
      "name",
      "account",
    ])
    : [];
  const accountIds = [
    ...new Set(
      journals
        .map(journal => idOf(journal.account))
        .filter((id): id is number => id !== null),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code", "name"])
    : [];
  const accountById = new Map(accounts.map(account => [Number(account.id), account]));
  const journalAccount = new Map(
    journals.map(journal => [Number(journal.id), idOf(journal.account)]),
  );

  const statementIds = await client.search("account.statement", [
    ["company", "=", companyId],
    ["date", "<=", asOf],
  ], 2000);
  const statements = statementIds.length
    ? await client.read("account.statement", statementIds, [
      "id",
      "name",
      "state",
      "date",
      "journal",
      "total_amount",
      "lines",
      "to_reconcile",
    ])
    : [];
  const lineIds = statements.flatMap(statement =>
    Array.isArray(statement.lines) ? statement.lines.map(Number) : [],
  );
  const lines = lineIds.length
    ? await client.read("account.statement.line", lineIds, [
      "id",
      "statement",
      "amount",
      "date",
      "account",
      "related_to",
      "move",
    ])
    : [];
  const lineById = new Map(lines.map(line => [Number(line.id), line]));

  const statementMoveIds = [
    ...new Set(
      lines
        .map(line => idOf(line.move))
        .filter((id): id is number => id !== null),
    ),
  ];
  const statementMoves = statementMoveIds.length
    ? await client.read("account.move", statementMoveIds, ["id", "lines"])
    : [];
  const bankAccountIds = new Set(accountIds);
  const moveLineIds = statementMoves.flatMap(move =>
    Array.isArray(move.lines) ? move.lines.map(Number) : [],
  );
  const moveLines = moveLineIds.length
    ? await client.read("account.move.line", moveLineIds, [
      "id",
      "account",
      "debit",
      "credit",
    ])
    : [];
  const moveLineById = new Map(moveLines.map(line => [Number(line.id), line]));
  const bankMovementByMove = new Map<number, Map<number, number>>();
  for (const move of statementMoves) {
    const byAccount = new Map<number, number>();
    for (const lineId of Array.isArray(move.lines) ? move.lines : []) {
      const line = moveLineById.get(Number(lineId));
      if (!line) continue;
      const accountId = idOf(line.account);
      if (!accountId || !bankAccountIds.has(accountId)) continue;
      const amount =
        Number(decimalToMinor(line.debit)) - Number(decimalToMinor(line.credit));
      byAccount.set(accountId, (byAccount.get(accountId) ?? 0) + amount);
    }
    bankMovementByMove.set(Number(move.id), byAccount);
  }

  const glMoveIds = await client.search("account.move", [
    ["company", "=", companyId],
    ["state", "=", "posted"],
    ["date", "<=", asOf],
  ], 20000);
  const glMoves = glMoveIds.length
    ? await client.read("account.move", glMoveIds, ["id", "origin", "lines"])
    : [];
  const glLineIds = glMoves.flatMap(move =>
    Array.isArray(move.lines) ? move.lines.map(Number) : [],
  );
  const glLines = glLineIds.length
    ? await client.read("account.move.line", glLineIds, [
      "id",
      "account",
      "debit",
      "credit",
    ])
    : [];
  const glLineById = new Map(glLines.map(line => [Number(line.id), line]));

  const glByAccount = new Map<number, number>();
  const statementGlByAccount = new Map<number, number>();
  const directGlByAccount = new Map<number, number>();
  for (const move of glMoves) {
    const isStatement = String(move.origin ?? "").startsWith("account.statement,");
    for (const lineId of Array.isArray(move.lines) ? move.lines : []) {
      const line = glLineById.get(Number(lineId));
      if (!line) continue;
      const accountId = idOf(line.account);
      if (!accountId || !bankAccountIds.has(accountId)) continue;
      const amount =
        Number(decimalToMinor(line.debit)) - Number(decimalToMinor(line.credit));
      glByAccount.set(accountId, (glByAccount.get(accountId) ?? 0) + amount);
      if (isStatement) {
        statementGlByAccount.set(
          accountId,
          (statementGlByAccount.get(accountId) ?? 0) + amount,
        );
      } else {
        directGlByAccount.set(
          accountId,
          (directGlByAccount.get(accountId) ?? 0) + amount,
        );
      }
    }
  }

  const accountRows = new Map<number, BankReconciliationAccount>();
  for (const accountId of accountIds) {
    const account = accountById.get(accountId);
    const code = String(account?.code ?? accountId);
    accountRows.set(accountId, {
      accountId,
      code,
      name: String(account?.name ?? ""),
      glBalanceMinor: glByAccount.get(accountId) ?? 0,
      statementGlMinor: statementGlByAccount.get(accountId) ?? 0,
      directGlMinor: directGlByAccount.get(accountId) ?? 0,
      postedStatementMinor: 0,
      draftStatementMinor: 0,
      differenceMinor: 0,
      unmatchedPostedLineCount: 0,
      unmatchedPostedMinor: 0,
      draftLineCount: 0,
      status: "reconciled",
    });
  }

  const statementRows: BankReconciliationStatement[] = [];
  for (const statement of statements) {
    const statementId = Number(statement.id);
    const journalId = idOf(statement.journal);
    const accountId = journalId ? journalAccount.get(journalId) ?? null : null;
    if (!accountId) continue;
    const statementLines = (Array.isArray(statement.lines) ? statement.lines : [])
      .map(id => lineById.get(Number(id)))
      .filter((line): line is Record<string, unknown> => Boolean(line));
    const totalMinor = Number(decimalToMinor(statement.total_amount));
    let glMovementMinor = 0;
    for (const line of statementLines) {
      const moveId = idOf(line.move);
      if (!moveId) continue;
      glMovementMinor += bankMovementByMove.get(moveId)?.get(accountId) ?? 0;
    }
    const matchedCount = statementLines.filter(line => line.related_to != null).length;
    const unmatchedCount = statementLines.length - matchedCount;
    const state = String(statement.state ?? "");
    statementRows.push({
      id: statementId,
      name: String(statement.name ?? ""),
      state,
      date: dateOf(statement.date),
      totalMinor,
      glMovementMinor,
      differenceMinor: totalMinor - glMovementMinor,
      lineCount: statementLines.length,
      matchedCount,
      unmatchedCount,
      toReconcile: statement.to_reconcile === true,
    });

    const accountRow = accountRows.get(accountId);
    if (!accountRow) continue;
    if (state === "posted") {
      accountRow.postedStatementMinor += totalMinor;
      accountRow.unmatchedPostedLineCount += unmatchedCount;
      accountRow.unmatchedPostedMinor += statementLines
        .filter(line => line.related_to == null)
        .reduce((sum, line) => sum + Number(decimalToMinor(line.amount)), 0);
    } else if (state === "draft") {
      accountRow.draftStatementMinor += totalMinor;
      accountRow.draftLineCount += statementLines.length;
    }
  }

  const accountList = [...accountRows.values()]
    .map(account => {
      const differenceMinor = account.glBalanceMinor - account.postedStatementMinor;
      const status: BankReconciliationAccount["status"] =
        differenceMinor === 0 &&
        account.directGlMinor === 0 &&
        account.unmatchedPostedLineCount === 0 &&
        account.draftLineCount === 0
          ? "reconciled"
          : differenceMinor === account.directGlMinor
            ? "explained"
            : "unexplained";
      return { ...account, differenceMinor, status };
    })
    .sort((left, right) => left.code.localeCompare(right.code));

  const glMinor = accountList.reduce((sum, account) => sum + account.glBalanceMinor, 0);
  const postedStatementMinor = accountList.reduce(
    (sum, account) => sum + account.postedStatementMinor,
    0,
  );
  const draftStatementMinor = accountList.reduce(
    (sum, account) => sum + account.draftStatementMinor,
    0,
  );
  const directGlMinor = accountList.reduce((sum, account) => sum + account.directGlMinor, 0);
  const differenceMinor = glMinor - postedStatementMinor;
  const unmatchedPostedLineCount = accountList.reduce(
    (sum, account) => sum + account.unmatchedPostedLineCount,
    0,
  );
  const unmatchedPostedMinor = accountList.reduce(
    (sum, account) => sum + account.unmatchedPostedMinor,
    0,
  );
  const reconciled =
    differenceMinor === 0 &&
    directGlMinor === 0 &&
    unmatchedPostedLineCount === 0 &&
    draftStatementMinor === 0;

  return {
    companyName: input.companyName,
    asOf,
    accounts: accountList,
    statements: statementRows.sort((left, right) => left.id - right.id),
    glMinor,
    postedStatementMinor,
    draftStatementMinor,
    differenceMinor,
    directGlMinor,
    unmatchedPostedLineCount,
    unmatchedPostedMinor,
    reconciled,
    explained: differenceMinor === directGlMinor,
  };
}
