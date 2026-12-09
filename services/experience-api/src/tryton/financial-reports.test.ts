import { describe, expect, test } from "bun:test";

import { loadFinancialReports, type FinancialReportRpc } from "./financial-reports";

class FakeClient implements FinancialReportRpc {
  moves = [
    { id: 1, date: "2026-12-05", lines: [10, 11, 12, 13, 14] },
    { id: 2, date: { year: 2026, month: 11, day: 15 }, lines: [20, 21] },
  ];
  lines = [
    { id: 10, account: 1, debit: "100.00", credit: "0" },
    { id: 11, account: 2, debit: "0", credit: "40.00" },
    { id: 12, account: 4, debit: "0", credit: "60.00" },
    { id: 13, account: 5, debit: "40.00", credit: "0" },
    { id: 14, account: 3, debit: "0", credit: "40.00" },
    { id: 20, account: 1, debit: "500.00", credit: "0" },
    { id: 21, account: 3, debit: "0", credit: "500.00" },
  ];
  accounts = [
    { id: 1, code: "1320", name: "Bank - Current", type: "cash" },
    { id: 2, code: "2000", name: "Payable", type: "payable" },
    { id: 3, code: "3000", name: "Equity", type: "equity" },
    { id: 4, code: "4000", name: "Revenue", type: "revenue" },
    { id: 5, code: "5000", name: "Expense", type: "expense" },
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

  test("builds a cumulative balance sheet as of period end", async () => {
    const result = await loadFinancialReports(new FakeClient(), {
      companyName: "BazarBee Trading",
      period: "2026-12",
    });

    expect(result.balanceSheet.asOf).toBe("2026-12-31");
    expect(result.balanceSheet.totalAssetsMinor).toBe(60000);
    expect(result.balanceSheet.totalLiabilitiesMinor).toBe(4000);
    expect(result.balanceSheet.priorEarningsMinor).toBe(0);
    expect(result.balanceSheet.periodProfitMinor).toBe(2000);
    expect(result.balanceSheet.totalEquityMinor).toBe(56000);
    expect(result.balanceSheet.differenceMinor).toBe(0);
    expect(result.balanceSheet.balanced).toBe(true);
  });

  test("builds a direct cash flow that reconciles to closing cash", async () => {
    const result = await loadFinancialReports(new FakeClient(), {
      companyName: "BazarBee Trading",
      period: "2026-12",
    });

    const operating = result.cashFlow.rows.find(row => row.category === "operating");
    expect(result.cashFlow.openingCashMinor).toBe(50000);
    expect(operating?.inflowMinor).toBe(10000);
    expect(result.cashFlow.netChangeMinor).toBe(10000);
    expect(result.cashFlow.closingCashMinor).toBe(60000);
    expect(result.cashFlow.reconciled).toBe(true);
  });

  test("rejects a malformed period", async () => {
    await expect(loadFinancialReports(new FakeClient(), {
      companyName: "BazarBee Trading",
      period: "2026/12",
    })).rejects.toThrow("YYYY-MM");
  });
});
