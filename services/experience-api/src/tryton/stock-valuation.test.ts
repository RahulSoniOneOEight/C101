import { describe, expect, test } from "bun:test";

import { loadStockValuation, type StockValuationRpc } from "./stock-valuation";

type Row = Record<string, unknown>;

class FakeClient implements StockValuationRpc {
  moves: Row[] = [
    {
      id: 1,
      product: 1,
      from_location: 1,
      to_location: 2,
      quantity: 10,
      cost_price: "10.00",
      state: "done",
    },
    {
      id: 2,
      product: 1,
      from_location: 2,
      to_location: 3,
      quantity: 3,
      cost_price: "10.00",
      state: "done",
    },
  ];
  locations: Row[] = [
    { id: 1, name: "Supplier", type: "supplier" },
    { id: 2, name: "Storage", type: "storage" },
    { id: 3, name: "Customer", type: "customer" },
  ];
  products: Row[] = [{ id: 1, code: "SKU-1", template: 11 }];
  templates: Row[] = [{ id: 11, name: "Widget" }];
  accountMoves: Row[] = [
    { id: 100, origin: "stock.move,1", lines: [1001, 1002] },
    { id: 101, origin: "stock.move,2", lines: [1003, 1004] },
  ];
  lines: Row[] = [
    { id: 1001, account: 1, debit: "100.00", credit: "0" },
    { id: 1002, account: 2, debit: "0", credit: "100.00" },
    { id: 1003, account: 3, debit: "30.00", credit: "0" },
    { id: 1004, account: 1, debit: "0", credit: "30.00" },
  ];
  accounts: Row[] = [
    { id: 1, code: "1100" },
    { id: 2, code: "1150" },
    { id: 3, code: "1160" },
  ];

  async search(model: string, _domain: unknown[], limit = 50): Promise<number[]> {
    if (model === "party.party") return [1];
    if (model === "company.company") return [2];
    if (model === "stock.move") return this.moves.map(row => Number(row.id)).slice(0, limit);
    if (model === "account.move") {
      return this.accountMoves.map(row => Number(row.id)).slice(0, limit);
    }
    return [];
  }

  async read(
    model: string,
    ids: number[],
    _fields: string[],
  ): Promise<Row[]> {
    const rows =
      model === "stock.move"
        ? this.moves
        : model === "stock.location"
          ? this.locations
          : model === "product.product"
            ? this.products
            : model === "product.template"
              ? this.templates
              : model === "account.move"
                ? this.accountMoves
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

describe("stock valuation", () => {
  test("values on-hand stock from the inventory GL and ties", async () => {
    const report = await loadStockValuation(new FakeClient(), {
      companyName: "BazarBee Trading",
      asOf: "2026-12-31",
    });

    expect(report.totalQuantity).toBe(7);
    expect(report.glInventoryMinor).toBe(7000);
    expect(report.totalValueMinor).toBe(7000);
    expect(report.differenceMinor).toBe(0);
    expect(report.unallocatedGlMinor).toBe(0);
    expect(report.tied).toBe(true);
    expect(report.costLayerDifferenceMinor).toBe(0);

    const product = report.products[0];
    expect(product.sku).toBe("SKU-1");
    expect(product.quantity).toBe(7);
    expect(product.averageCostMinor).toBe(1000);
    expect(product.locations).toHaveLength(1);
    expect(product.locations[0].locationName).toBe("Storage");
    expect(product.locations[0].quantity).toBe(7);
    expect(product.locations[0].valueMinor).toBe(7000);
  });

  test("reports inventory GL that is not backed by a stock move", async () => {
    const client = new FakeClient();
    client.accountMoves.push({ id: 102, origin: "account.invoice,9", lines: [1005] });
    client.lines.push({ id: 1005, account: 1, debit: "5.00", credit: "0" });
    client.accounts.push({ id: 4, code: "1100" });

    const report = await loadStockValuation(client, {
      companyName: "BazarBee Trading",
      asOf: "2026-12-31",
    });

    expect(report.glInventoryMinor).toBe(7500);
    expect(report.totalValueMinor).toBe(7000);
    expect(report.unallocatedGlMinor).toBe(500);
    expect(report.differenceMinor).toBe(500);
    expect(report.tied).toBe(false);
  });

  test("rejects a malformed as-of date", async () => {
    await expect(loadStockValuation(new FakeClient(), {
      companyName: "BazarBee Trading",
      asOf: "2026/12/31",
    })).rejects.toThrow("YYYY-MM-DD");
  });
});
