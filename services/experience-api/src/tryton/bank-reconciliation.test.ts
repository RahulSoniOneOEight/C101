import { describe, expect, test } from "bun:test";

import {
  loadBankReconciliation,
  type BankReconciliationRpc,
} from "./bank-reconciliation";

type Row = Record<string, unknown>;

class FakeClient implements BankReconciliationRpc {
  statements: Row[] = [
    { id: 1, name: "Statement 1", state: "posted", date: "2026-12-12", journal: 1, total_amount: "100.00", lines: [1], to_reconcile: true },
    { id: 2, name: "Statement 2", state: "posted", date: "2026-12-10", journal: 1, total_amount: "-100.00", lines: [2], to_reconcile: false },
    { id: 3, name: "Statement 3", state: "draft", date: "2026-12-10", journal: 1, total_amount: "50.00", lines: [3], to_reconcile: true },
  ];
  statementLines: Row[] = [
    { id: 1, statement: 1, amount: "100.00", date: "2026-12-12", account: 1, related_to: null, move: 10 },
    { id: 2, statement: 2, amount: "-100.00", date: "2026-12-10", account: 2, related_to: "account.invoice,6", move: 11 },
    { id: 3, statement: 3, amount: "50.00", date: "2026-12-10", account: 1, related_to: null, move: null },
  ];
  moves: Row[] = [
    { id: 10, origin: "account.statement,1", lines: [1001, 1002] },
    { id: 11, origin: "account.statement,2", lines: [1003, 1004] },
    { id: 12, origin: null, lines: [1005] },
  ];
  lines: Row[] = [
    { id: 1001, account: 1, debit: "100.00", credit: "0" },
    { id: 1002, account: 3, debit: "0", credit: "100.00" },
    { id: 1003, account: 2, debit: "100.00", credit: "0" },
    { id: 1004, account: 1, debit: "0", credit: "100.00" },
    { id: 1005, account: 1, debit: "0", credit: "100.00" },
  ];
  accounts: Row[] = [
    { id: 1, code: "1320", name: "Bank - Current" },
    { id: 2, code: "2000", name: "Payable" },
    { id: 3, code: "4000", name: "Income" },
  ];

  async search(model: string, _domain: unknown[], limit = 50): Promise<number[]> {
    if (model === "party.party") return [1];
    if (model === "company.company") return [2];
    if (model === "account.statement.journal") return [1];
    if (model === "account.statement") return this.statements.map(row => Number(row.id)).slice(0, limit);
    if (model === "account.move") return this.moves.map(row => Number(row.id)).slice(0, limit);
    return [];
  }

  async read(model: string, ids: number[], _fields: string[]): Promise<Row[]> {
    const rows =
      model === "account.statement.journal"
        ? [{ id: 1, name: "QC Bank", account: 1 }]
        : model === "account.statement"
          ? this.statements
          : model === "account.statement.line"
            ? this.statementLines
            : model === "account.move"
              ? this.moves
              : model === "account.move.line"
                ? this.lines
                : model === "account.account"
                  ? this.accounts
                  : [];
    return rows
      .filter(row => ids.includes(Number(row.id)))
      .map(row => ({ ...row }));
  }

  setContext(): void {}
}

describe("bank reconciliation", () => {
  test("separates statement-backed GL from direct GL and flags open items", async () => {
    const result = await loadBankReconciliation(new FakeClient(), {
      companyName: "BazarBee Trading",
      asOf: "2026-12-31",
    });

    expect(result.glMinor).toBe(-10000);
    expect(result.postedStatementMinor).toBe(0);
    expect(result.draftStatementMinor).toBe(5000);
    expect(result.differenceMinor).toBe(-10000);
    expect(result.directGlMinor).toBe(-10000);
    expect(result.explained).toBe(true);
    expect(result.reconciled).toBe(false);
    expect(result.unmatchedPostedLineCount).toBe(1);

    const account = result.accounts[0];
    expect(account.code).toBe("1320");
    expect(account.status).toBe("explained");
    expect(account.glBalanceMinor).toBe(-10000);
    expect(account.statementGlMinor).toBe(0);
    expect(account.directGlMinor).toBe(-10000);
    expect(account.draftLineCount).toBe(1);

    expect(result.statements).toHaveLength(3);
    expect(result.statements.find(row => row.id === 1)?.differenceMinor).toBe(0);
    expect(result.statements.find(row => row.id === 2)?.differenceMinor).toBe(0);
    expect(result.statements.find(row => row.id === 3)?.differenceMinor).toBe(5000);
  });

  test("rejects a malformed as-of date", async () => {
    await expect(loadBankReconciliation(new FakeClient(), {
      companyName: "BazarBee Trading",
      asOf: "2026/12/31",
    })).rejects.toThrow("YYYY-MM-DD");
  });
});
