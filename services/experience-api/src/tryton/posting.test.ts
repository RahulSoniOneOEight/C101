import { describe, expect, test } from "bun:test";
import { TrytonPostingService, type JournalPosting, type TrytonRpc } from "./posting";

class FakeRpc implements TrytonRpc {
  context: Record<string, unknown> = {};
  moves: Array<Record<string, unknown>> = [];
  lines: Array<Record<string, unknown>> = [];
  private nextId = 1;

  setContext(context: Record<string, unknown>): void {
    this.context = context;
  }

  async search(model: string, domain: unknown[], limit = 20): Promise<number[]> {
    const [field, , value] = domain[0] as [string, string, unknown];
    if (model === "party.party" && field === "name") return [10];
    if (model === "party.party" && field === "code") return [20];
    if (model === "company.company") return [30];
    if (model === "account.journal") return [40];
    if (model === "account.period") return [50];
    if (model === "account.account") {
      const codes = (domain[0] as [string, string, string[]])[2];
      const known = ["1200", "4000", "2200", "2210"];
      return codes.map(code => known.includes(code) ? 100 + known.indexOf(code) : -1)
        .filter(id => id >= 0)
        .slice(0, limit);
    }
    if (model === "account.move" && field === "bazarbee_reference") {
      return this.moves.filter(move => move.bazarbee_reference === value).map(move => Number(move.id));
    }
    if (model === "account.move.line") {
      const moveId = Number((domain[0] as [string, string, number])[2]);
      return this.lines.filter(line => line.move === moveId).map(line => Number(line.id));
    }
    return [];
  }

  async read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]> {
    if (model === "account.move") {
      return this.moves.filter(move => ids.includes(Number(move.id)))
        .map(move => Object.fromEntries(fields.map(field => [field, move[field]])));
    }
    if (model === "account.account") {
      const codes = ["1200", "4000", "2200", "2210"];
      return ids.map((id, index) => ({ id, code: codes[index] }));
    }
    return ids.map(id => ({ id }));
  }

  async create(model: string, values: Record<string, unknown>): Promise<number> {
    const id = this.nextId++;
    if (model === "account.move") {
      this.moves.push({ id, ...values, number: `BBI-${String(id).padStart(6, "0")}`, state: "draft" });
    }
    return id;
  }

  async delete(model: string, ids: number[]): Promise<void> {
    if (model === "account.move") this.moves = this.moves.filter(move => !ids.includes(Number(move.id)));
  }

  async execute(model: string, method: string, args: unknown[] = []): Promise<unknown> {
    if (model === "account.move.line" && method === "create") {
      const lines = args[0] as Array<Record<string, unknown>>;
      for (const line of lines) this.lines.push({ id: this.nextId++, ...line });
      return lines.map(line => line.move);
    }
    if (model === "account.move" && method === "post") {
      const ids = args[0] as number[];
      for (const move of this.moves) if (ids.includes(Number(move.id))) move.state = "posted";
      return null;
    }
    return null;
  }
}

const posting = (overrides: Partial<JournalPosting> = {}): JournalPosting => ({
  company: "BazarBee India",
  journal: "COD-DUES",
  date: "2026-12-09",
  description: "COD dues QC",
  reference: "QC-COD-2026-12-0001",
  amountUnit: "minor",
  lines: [
    { account: "1200", party: "SELLER-sel_1", debit: 15816, credit: 0 },
    { account: "4000", debit: 0, credit: 11970 },
    { account: "2200", debit: 0, credit: 2155 },
    { account: "2210", debit: 0, credit: 1691 },
  ],
  ...overrides,
});

describe("Tryton posting service", () => {
  test("posts a balanced journal and stores the reference", async () => {
    const rpc = new FakeRpc();
    const result = await new TrytonPostingService(rpc).postJournal(posting());
    expect(result.created).toBe(true);
    expect(result.state).toBe("posted");
    expect(result.number).toBe("BBI-000001");
    expect(rpc.moves[0].bazarbee_reference).toBe("QC-COD-2026-12-0001");
    expect(rpc.lines).toHaveLength(4);
    expect(rpc.lines[0].debit).toBe("158.16");
  });

  test("returns the existing move on a retry without creating a duplicate", async () => {
    const rpc = new FakeRpc();
    const service = new TrytonPostingService(rpc);
    const first = await service.postJournal(posting());
    const second = await service.postJournal(posting());
    expect(first.moveId).toBe(second.moveId);
    expect(second.created).toBe(false);
    expect(rpc.moves).toHaveLength(1);
  });

  test("accepts major-unit input and normalizes to two decimals", async () => {
    const rpc = new FakeRpc();
    const result = await new TrytonPostingService(rpc).postJournal(posting({
      amountUnit: "major",
      lines: [
        { account: "1200", party: "SELLER-sel_1", debit: "158.16", credit: 0 },
        { account: "4000", debit: 0, credit: "119.70" },
        { account: "2200", debit: 0, credit: "21.55" },
        { account: "2210", debit: 0, credit: "16.91" },
      ],
    }));
    expect(result.state).toBe("posted");
    expect(rpc.lines[0].debit).toBe("158.16");
  });

  test("rejects an unbalanced journal before calling Tryton", async () => {
    const rpc = new FakeRpc();
    await expect(new TrytonPostingService(rpc).postJournal(posting({
      lines: [
        { account: "1200", party: "SELLER-sel_1", debit: 100, credit: 0 },
        { account: "4000", debit: 0, credit: 90 },
      ],
    }))).rejects.toThrow("Unbalanced posting");
    expect(rpc.moves).toHaveLength(0);
  });

  test("rejects a line with both debit and credit", async () => {
    const rpc = new FakeRpc();
    await expect(new TrytonPostingService(rpc).postJournal(posting({
      lines: [{ account: "1200", debit: 10, credit: 10 }],
    }))).rejects.toThrow("exactly one of debit or credit");
  });

  test("rejects a missing account", async () => {
    const rpc = new FakeRpc();
    await expect(new TrytonPostingService(rpc).postJournal(posting({
      lines: [
        { account: "9999", debit: 100, credit: 0 },
        { account: "4000", debit: 0, credit: 100 },
      ],
    }))).rejects.toThrow("Missing accounts");
  });
});
