import { describe, expect, test } from "bun:test";

import {
  StatementNotDraftError,
  chooseInvoice,
  decimalToMinor,
  formatMinor,
  listBankStatements,
  matchBankStatement,
  type InvoiceCandidate,
  type TrytonStatementRpc,
} from "./bank-matching";

type Row = Record<string, unknown>;

class FakeClient implements TrytonStatementRpc {
  statements: Row[] = [];
  lines: Row[] = [];
  invoices: Row[] = [];
  parties: Row[] = [];
  accounts: Row[] = [];
  writes: Array<{ model: string; id: number; values: Row }> = [];
  searches: Array<{ model: string; domain: unknown[] }> = [];

  async search(model: string, domain: unknown[], limit = 50): Promise<number[]> {
    this.searches.push({ model, domain });
    if (model === "account.invoice") {
      return this.invoices.map(invoice => Number(invoice.id)).slice(0, limit);
    }
    if (model === "account.statement") {
      return this.statements.map(statement => Number(statement.id)).slice(0, limit);
    }
    return [];
  }

  async read(model: string, ids: number[], _fields: string[]): Promise<Row[]> {
    const rows =
      model === "account.statement"
        ? this.statements
        : model === "account.statement.line"
          ? this.lines
          : model === "account.invoice"
            ? this.invoices
            : model === "party.party"
              ? this.parties
              : model === "account.account"
                ? this.accounts
                : [];
    return ids
      .map(id => rows.find(row => Number(row.id) === id))
      .filter((row): row is Row => row !== undefined)
      .map(row => ({ ...row }));
  }

  async write(model: string, ids: number[], values: Row): Promise<void> {
    for (const id of ids) {
      const line = this.lines.find(row => Number(row.id) === id);
      if (line) Object.assign(line, values);
      this.writes.push({ model, id, values });
    }
  }
}

function statement(overrides: Row = {}): Row {
  return {
    id: 1,
    name: "QC Bank Statement",
    state: "draft",
    company: 2,
    date: "2026-12-10",
    lines: [10],
    ...overrides,
  };
}

function line(overrides: Row = {}): Row {
  return {
    id: 10,
    number: "1",
    date: "2026-12-10",
    amount: "-100.00",
    party: 5,
    account: 20,
    currency: 1,
    description: "Supplier bill BBT-BILL-000001 payment",
    related_to: null,
    ...overrides,
  };
}

function invoice(overrides: Row = {}): Row {
  return {
    id: 100,
    number: "BBT-BILL-000001",
    party: 5,
    account: 20,
    currency: 1,
    state: "posted",
    amount_to_pay: "100.00",
    invoice_date: "2026-12-01",
    ...overrides,
  };
}

function client(): FakeClient {
  const fake = new FakeClient();
  fake.statements = [statement()];
  fake.lines = [line()];
  fake.invoices = [invoice()];
  return fake;
}

describe("bank statement matching", () => {
  test("matches one invoice with an exact amount and writes related_to", async () => {
    const fake = client();
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].invoiceId).toBe(100);
    expect(result.matched[0].reason).toBe("exact_amount");
    expect(result.unmatched).toHaveLength(0);
    expect(fake.writes).toEqual([
      {
        model: "account.statement.line",
        id: 10,
        values: { related_to: "account.invoice,100" },
      },
    ]);
  });

  test("does not guess when two invoices share the amount", async () => {
    const fake = client();
    fake.invoices = [
      invoice({ id: 100, number: "INV-A" }),
      invoice({ id: 101, number: "INV-B" }),
    ];
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(0);
    expect(result.unmatched[0].reason).toBe("ambiguous");
    expect(result.unmatched[0].candidateInvoiceIds).toEqual([100, 101]);
    expect(fake.writes).toHaveLength(0);
  });

  test("uses the description reference to resolve an ambiguous amount", async () => {
    const fake = client();
    fake.invoices = [
      invoice({ id: 100, number: "INV-A" }),
      invoice({ id: 101, number: "INV-B" }),
    ];
    fake.lines = [line({ description: "NEFT payment for INV-B" })];
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].invoiceId).toBe(101);
    expect(result.matched[0].reason).toBe("amount_and_reference");
  });

  test("leaves a line unmatched when no invoice has the exact amount", async () => {
    const fake = client();
    fake.invoices = [invoice({ amount_to_pay: "99.00" })];
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(0);
    expect(result.unmatched[0].reason).toBe("no_invoice");
  });

  test("reports missing party and account without searching", async () => {
    const fake = client();
    fake.lines = [line({ party: null }), line({ id: 11, account: null })];
    fake.statements = [statement({ lines: [10, 11] })];
    const result = await matchBankStatement(fake, 1);

    expect(result.unmatched.map(item => item.reason)).toEqual([
      "missing_party",
      "missing_account",
    ]);
    expect(fake.searches).toHaveLength(0);
    expect(fake.writes).toHaveLength(0);
  });

  test("skips a line that already has a related invoice", async () => {
    const fake = client();
    fake.lines = [line({ related_to: "account.invoice,100" })];
    const result = await matchBankStatement(fake, 1);

    expect(result.alreadyMatchedLineIds).toEqual([10]);
    expect(fake.searches).toHaveLength(0);
    expect(fake.writes).toHaveLength(0);
  });

  test("never assigns one invoice to two statement lines", async () => {
    const fake = client();
    fake.lines = [line({ id: 10 }), line({ id: 11, number: "2" })];
    fake.statements = [statement({ lines: [10, 11] })];
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(1);
    expect(result.unmatched).toHaveLength(1);
    expect(result.unmatched[0].reason).toBe("no_invoice");
    expect(fake.writes).toHaveLength(1);
  });

  test("ignores invoices outside the date window", async () => {
    const fake = client();
    fake.invoices = [invoice({ invoice_date: "2020-01-01" })];
    const result = await matchBankStatement(fake, 1);

    expect(result.matched).toHaveLength(0);
    expect(result.unmatched[0].reason).toBe("no_invoice");
  });

  test("refuses to match a statement that is already posted", async () => {
    const fake = client();
    fake.statements = [statement({ state: "posted" })];

    await expect(matchBankStatement(fake, 1)).rejects.toBeInstanceOf(StatementNotDraftError);
  });

  test("matches when Tryton returns date objects", async () => {
    const fake = client();
    const date = (year: number, month: number, day: number) => ({
      __class__: "date",
      year,
      month,
      day,
    });
    fake.statements = [statement({ date: date(2026, 12, 10) })];
    fake.lines = [line({ date: date(2026, 12, 10) })];
    fake.invoices = [invoice({ invoice_date: date(2026, 12, 5) })];

    const result = await matchBankStatement(fake, 1);
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].invoiceId).toBe(100);
  });

  test("lists statements with line match state and names", async () => {
    const fake = client();
    fake.statements = [
      statement({ state: "posted", total_amount: "-100.00" }),
    ];
    fake.lines = [line({ related_to: "account.invoice,100" })];
    fake.parties = [{ id: 5, name: "QC Supplier" }];
    fake.accounts = [{ id: 20, code: "2000" }];

    const rows = await listBankStatements(fake, { companyId: 2, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0].matchedCount).toBe(1);
    expect(rows[0].lineCount).toBe(1);
    expect(rows[0].totalAmount).toBe("-100.00");
    expect(rows[0].lines[0].partyName).toBe("QC Supplier");
    expect(rows[0].lines[0].accountCode).toBe("2000");
    expect(rows[0].lines[0].matched).toBe(true);
  });

  test("parses and formats two-decimal amounts exactly", () => {    expect(decimalToMinor("100.00")).toBe(10000n);
    expect(decimalToMinor("-58.16")).toBe(-5816n);
    expect(decimalToMinor("100.0000")).toBe(10000n);
    expect(formatMinor(-5816n)).toBe("-58.16");
  });

  test("selects a single exact candidate without writing", () => {
    const candidates: InvoiceCandidate[] = [
      {
        id: 1,
        number: "INV-1",
        partyId: 5,
        accountId: 20,
        currencyId: 1,
        amountToPayMinor: 10000n,
        invoiceDate: "2026-12-01",
      },
    ];
    const choice = chooseInvoice(-10000n, "", candidates);
    expect(choice.candidate?.id).toBe(1);
    expect(choice.reason).toBe("exact_amount");
  });
});
