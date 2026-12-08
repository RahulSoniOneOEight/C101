export type PostingAmountUnit = "minor" | "major";

export interface PostingLine {
  account: string;
  party?: string;
  debit?: string | number;
  credit?: string | number;
  description?: string;
}

export interface JournalPosting {
  company: string;
  journal: string;
  date: string;
  description: string;
  reference: string;
  amountUnit?: PostingAmountUnit;
  lines: PostingLine[];
}

export interface PostingResult {
  moveId: number;
  number: string | null;
  state: string;
  created: boolean;
}

/** Minimal RPC surface used by the posting service (TrytonClient satisfies it). */
export interface TrytonRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  create(model: string, values: Record<string, unknown>): Promise<number>;
  delete(model: string, ids: number[]): Promise<void>;
  execute(model: string, method: string, args?: unknown[]): Promise<unknown>;
  setContext?(context: Record<string, unknown>): void;
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

function toMinor(value: string | number | undefined, unit: PostingAmountUnit): bigint {
  if (value === undefined || value === null || value === "") return 0n;
  const text = String(value).trim();
  if (!DECIMAL.test(text)) {
    throw new Error(`Invalid posting amount: ${text}`);
  }
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  if (unit === "minor") {
    if (fraction) throw new Error(`Minor-unit amount must be an integer: ${text}`);
    const minor = BigInt(whole);
    return negative ? -minor : minor;
  }
  const minor = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return negative ? -minor : minor;
}

function formatMinor(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

function assertPosting(posting: JournalPosting): void {
  if (!posting.company.trim()) throw new Error("Posting company is required");
  if (!posting.journal.trim()) throw new Error("Posting journal is required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(posting.date)) throw new Error("Posting date must be YYYY-MM-DD");
  if (!posting.reference.trim()) throw new Error("Posting reference is required");
  if (!posting.lines.length) throw new Error("Posting has no lines");

  const unit = posting.amountUnit ?? "minor";
  const debits = posting.lines.map(line => toMinor(line.debit, unit));
  const credits = posting.lines.map(line => toMinor(line.credit, unit));
  posting.lines.forEach((line, index) => {
    if (debits[index] < 0n || credits[index] < 0n) {
      throw new Error(`Line ${index + 1}: amounts cannot be negative`);
    }
    if ((debits[index] > 0n) === (credits[index] > 0n)) {
      throw new Error(`Line ${index + 1}: set exactly one of debit or credit`);
    }
  });
  const debitTotal = debits.reduce((sum, value) => sum + value, 0n);
  const creditTotal = credits.reduce((sum, value) => sum + value, 0n);
  if (debitTotal !== creditTotal) {
    throw new Error(`Unbalanced posting: debit ${formatMinor(debitTotal)} credit ${formatMinor(creditTotal)}`);
  }
  if (debitTotal === 0n) throw new Error("Posting total is zero");
}

/**
 * Posts a balanced journal to Tryton exactly once.
 *
 * The stable `reference` is stored in the `bazarbee_reference` field on
 * account.move. A retry returns the existing move instead of creating another.
 * A partial failure leaves no draft move behind.
 */
export class TrytonPostingService {
  constructor(private readonly client: TrytonRpc) {}

  async postJournal(posting: JournalPosting): Promise<PostingResult> {
    assertPosting(posting);
    const companyId = await this.resolveCompany(posting.company);
    this.client.setContext?.({ company: companyId });

    const existing = await this.findByReference(posting.reference);
    if (existing) {
      const filed = await this.ensurePosted(existing);
      return { ...filed, created: false };
    }

    const unit = posting.amountUnit ?? "minor";
    const journalId = await this.resolveJournal(posting.journal);
    const periodId = await this.resolvePeriod(companyId, posting.date);
    const accounts = await this.resolveAccounts(companyId, posting.lines.map(line => line.account));

    const parties = new Map<string, number>();
    for (const line of posting.lines) {
      if (line.party && !parties.has(line.party)) {
        const found = await this.client.search(
          "party.party",
          [["code", "=", line.party]],
          1,
        );
        if (!found.length) throw new Error(`Unknown party: ${line.party}`);
        parties.set(line.party, found[0]);
      }
    }

    let moveId: number;
    try {
      moveId = await this.client.create("account.move", {
        journal: journalId,
        period: periodId,
        date: posting.date,
        description: posting.description,
        bazarbee_reference: posting.reference,
      });
    } catch (error) {
      const raced = await this.findByReference(posting.reference);
      if (raced) {
        const filed = await this.ensurePosted(raced);
        return { ...filed, created: false };
      }
      throw error;
    }

    try {
      await this.client.execute("account.move.line", "create", [
        posting.lines.map(line => ({
          move: moveId,
          account: accounts.get(line.account),
          party: line.party ? parties.get(line.party) : null,
          debit: formatMinor(toMinor(line.debit, unit)),
          credit: formatMinor(toMinor(line.credit, unit)),
          description: line.description ?? posting.description,
        })),
      ]);
      await this.client.execute("account.move", "post", [[moveId]]);
    } catch (error) {
      // Do not leave a half-built draft that blocks the reference forever.
      await this.client.delete("account.move", [moveId]).catch(() => undefined);
      throw error;
    }

    const [move] = await this.client.read("account.move", [moveId], [
      "id",
      "number",
      "state",
    ]);
    if (!move) throw new Error("Posted move could not be read back");
    return {
      moveId,
      number: move.number ? String(move.number) : null,
      state: String(move.state ?? ""),
      created: true,
    };
  }

  private async resolveCompany(name: string): Promise<number> {
    const parties = await this.client.search("party.party", [["name", "=", name]], 5);
    for (const party of parties) {
      const companies = await this.client.search("company.company", [["party", "=", party]], 1);
      if (companies.length) return companies[0];
    }
    throw new Error(`Unknown Tryton company: ${name}`);
  }

  private async resolveJournal(code: string): Promise<number> {
    const journals = await this.client.search("account.journal", [["code", "=", code]], 1);
    if (!journals.length) throw new Error(`Unknown journal: ${code}`);
    return journals[0];
  }

  private async resolvePeriod(company: number, date: string): Promise<number> {
    const periods = await this.client.search("account.period", [
      ["fiscalyear.company", "=", company],
      ["start_date", "<=", date],
      ["end_date", ">=", date],
      ["state", "=", "open"],
    ], 1);
    if (!periods.length) throw new Error(`No open accounting period for ${date}`);
    return periods[0];
  }

  private async resolveAccounts(company: number, codes: string[]): Promise<Map<string, number>> {
    const accounts = await this.client.search("account.account", [
      ["code", "in", [...new Set(codes)]],
      ["company", "=", company],
    ], codes.length);
    if (accounts.length !== new Set(codes).size) {
      const rows = accounts.length
        ? await this.client.read("account.account", accounts, ["code", "company"])
        : [];
      const found = new Set(rows.map(row => String(row.code)));
      const missing = [...new Set(codes)].filter(code => !found.has(code));
      throw new Error(`Missing accounts for company ${company}: ${missing.join(", ")}`);
    }
    const rows = await this.client.read("account.account", accounts, ["code"]);
    return new Map(rows.map(row => [String(row.code), Number(row.id)]));
  }

  private async findByReference(reference: string): Promise<Record<string, unknown> | null> {
    const ids = await this.client.search("account.move", [
      ["bazarbee_reference", "=", reference],
    ], 1);
    if (!ids.length) return null;
    const [move] = await this.client.read("account.move", ids, [
      "id",
      "number",
      "state",
      "bazarbee_reference",
    ]);
    return move ?? null;
  }

  private async ensurePosted(move: Record<string, unknown>): Promise<PostingResult> {
    const moveId = Number(move.id);
    let state = String(move.state ?? "");
    if (state === "posted") {
      return {
        moveId,
        number: move.number ? String(move.number) : null,
        state,
        created: false,
      };
    }
    if (state !== "draft") {
      throw new Error(`Move ${moveId} is in state ${state}; cannot retry`);
    }
    const lines = await this.client.search("account.move.line", [["move", "=", moveId]], 1);
    if (!lines.length) {
      await this.client.delete("account.move", [moveId]);
      throw new Error(`Removed empty draft move ${moveId}; repost the journal`);
    }
    await this.client.execute("account.move", "post", [[moveId]]);
    const [refreshed] = await this.client.read("account.move", [moveId], [
      "id",
      "number",
      "state",
    ]);
    state = String(refreshed?.state ?? "");
    return {
      moveId,
      number: refreshed?.number ? String(refreshed.number) : null,
      state,
      created: false,
    };
  }
}
