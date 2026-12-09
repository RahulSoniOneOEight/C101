import { describe, expect, test } from "bun:test";

import {
  loadCodReconciliation,
  reconcileCodRows,
  type TrytonReconcileRpc,
} from "./reconciliation";

class FakeClient implements TrytonReconcileRpc {
  moves = [
    {
      id: 1,
      number: "BBI-000001",
      state: "posted",
      total_amount: "100.00",
      bazarbee_reference: "COD-DUES:2026-12:S1",
      lines: [1],
    },
    {
      id: 2,
      number: "BBI-000002",
      state: "posted",
      total_amount: "60.00",
      bazarbee_reference: "COD-RCPT:2026-12:S1:R1",
      lines: [2],
    },
    {
      id: 3,
      number: "BBI-000003",
      state: "posted",
      total_amount: "40.00",
      bazarbee_reference: "COD-RCPT:2026-12:S1:R2",
      lines: [3],
    },
    {
      id: 4,
      number: "BBI-000004",
      state: "posted",
      total_amount: "50.00",
      bazarbee_reference: "COD-DUES:2026-12:S2",
      lines: [4],
    },
  ];

  async search(model: string, domain: unknown[], limit = 50): Promise<number[]> {
    if (model === "party.party") return [1];
    if (model === "company.company") return [2];
    if (model === "account.move") {
      const like = domain.find(
        clause => Array.isArray(clause) && clause[0] === "bazarbee_reference",
      ) as [string, string, string] | undefined;
      const prefix = like?.[2]?.replace(/%$/, "") ?? "";
      return this.moves
        .filter(move => move.bazarbee_reference.startsWith(prefix))
        .map(move => move.id)
        .slice(0, limit);
    }
    return [];
  }

  async read(
    model: string,
    ids: number[],
    _fields: string[],
  ): Promise<Record<string, unknown>[]> {
    if (model === "account.move") {
      return this.moves
        .filter(move => ids.includes(move.id))
        .map(move => ({ ...move }));
    }
    if (model === "account.move.line") {
      return ids
        .map(id => this.moves.find(move => move.id === id))
        .filter((move): move is (typeof this.moves)[number] => move !== undefined)
        .map(move => ({
          id: move.id,
          debit: move.total_amount,
          credit: "0",
        }));
    }
    return [];
  }

  setContext(): void {
    // The fake does not evaluate record rules.
  }
}

describe("COD reconciliation", () => {
  test("marks matching seller totals and exceptions", () => {
    const result = reconcileCodRows(
      "BazarBee India",
      "2026-12",
      [
        { sellerId: "S1", amountMinor: 10000 },
        { sellerId: "S2", amountMinor: 6000 },
        { sellerId: "S3", amountMinor: 2500 },
      ],
      [
        { sellerId: "S1", amountMinor: 10000 },
        { sellerId: "S3", amountMinor: 2500 },
      ],
      new Map([["S1", 10000], ["S2", 5000]]),
      new Map([["S1", 10000]]),
    );

    expect(result.rows).toHaveLength(3);
    expect(result.rows.find(row => row.sellerId === "S1")?.status).toBe("matched");
    expect(result.rows.find(row => row.sellerId === "S2")).toMatchObject({
      duesDifferenceMinor: 1000,
      status: "exception",
    });
    expect(result.rows.find(row => row.sellerId === "S3")).toMatchObject({
      receiptsDifferenceMinor: 2500,
      status: "exception",
    });
    expect(result.adminDuesTotalMinor).toBe(18500);
    expect(result.trytonDuesTotalMinor).toBe(15000);
    expect(result.unexplainedDifferenceMinor).toBe(6000);
  });

  test("loads posted move totals and groups them by seller", async () => {
    const result = await loadCodReconciliation(new FakeClient(), {
      companyName: "BazarBee India",
      period: "2026-12",
      dues: [
        { sellerId: "S1", amountMinor: 10000 },
        { sellerId: "S2", amountMinor: 5000 },
      ],
      receipts: [{ sellerId: "S1", amountMinor: 10000 }],
    });

    expect(result.rows.map(row => row.sellerId)).toEqual(["S1", "S2"]);
    expect(result.rows[0]).toMatchObject({
      trytonDuesMinor: 10000,
      trytonReceiptsMinor: 10000,
      status: "matched",
    });
    expect(result.rows[1]).toMatchObject({
      trytonDuesMinor: 5000,
      trytonReceiptsMinor: 0,
      status: "matched",
    });
    expect(result.unexplainedDifferenceMinor).toBe(0);
  });

  test("rejects a malformed period", async () => {
    await expect(loadCodReconciliation(new FakeClient(), {
      companyName: "BazarBee India",
      period: "2026/12",
      dues: [],
      receipts: [],
    })).rejects.toThrow("YYYY-MM");
  });
});
