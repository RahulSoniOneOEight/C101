import { describe, expect, test } from "bun:test";

import { loadFinancialReports, type FinancialReportRpc } from "./financial-reports";

class FakeClient implements FinancialReportRpc {
  moves = [{ id: 1, lines: [10, 11, 12, 13, 14] }];
  lines = [
    { id: 10, account: 1, debit: "100.00", credit: "0" },
    { id: 11, account: 2, debit: "0", credit: "40.00" },
    { id: 12, account: 4, debit: "0", credit: "60.00" },
    { id: 13, account: 5, debit: "40.00", credit: "0" },
    { id: 14, account: 3, debit: "0", credit: "40.00" },
  ];
  accounts = [
    { id: 1, code: "1000", name: "Cash" },
    { id: 2, code: "2000", name: "Payable" },
    { id: 3, code: "3000", name: "Equity" },
    { id: 4, code: "4000", name: "Revenue" },
    { id: 5, code: "5000", name: "Expense" },
  ];

  async search(model: string, _domain: unknown[], limit = 50): Promise<number[]> {
    if (model === "party.party") return [1];
    if (model === "company.company") return [2];
    if (model === "account.move") return this.moves.map(move => move.id).slice(0, limit);
    return [];
  }

  async read(
    model: string,
    ids: number[],
    _fields: string[],
  ): Promise<Record<string, unknown>[]> {
    const rows =
      model === "account.move"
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

describe("financial reports", () => {
  test("builds a balanced trial balance and P&L", async () => {
    const result = await loadFinancialReports(new FakeClient(), {
      companyName: "BazarBee Trading",
      period: "2026-12",
    });

    expect(result.trialBalance.rows).toHaveLength(5);
    expect(result.trialBalance.totalDebitMinor).toBe(14000);
    expect(result.trialBalance.totalCreditMinor).toBe(14000);
    expect(result.trialBalance.differenceMinor).toBe(0);
    expect(result.trialBalance.balanced).toBe(true);
    expect(result.trialBalance.rows.find(row => row.code === "4000")?.class).toBe("income");
    expect(result.profitLoss.incomeMinor).toBe(6000);
    expect(result.profitLoss.expensesMinor).toBe(4000);
    expect(result.profitLoss.netMinor).toBe(2000);
  });

  test("rejects a malformed period", async () => {
    await expect(loadFinancialReports(new FakeClient(), {
      companyName: "BazarBee Trading",
      period: "2026/12",
    })).rejects.toThrow("YYYY-MM");
  });
});
