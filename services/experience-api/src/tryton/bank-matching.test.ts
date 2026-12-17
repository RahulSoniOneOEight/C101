import { describe, expect, test } from "bun:test";

import {
  StatementLineMatchError,
  StatementNotDraftError,
  chooseInvoice,
  decimalToMinor,
  formatMinor,
  listBankStatements,
  matchBankStatement,
  matchBankStatementLine,
  suggestBankStatementMatches,
  suggestInvoiceCandidates,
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

describe("bank rule-window suggestions", () => {
  const candidate = (overrides: Partial<InvoiceCandidate> = {}): InvoiceCandidate => ({
    id: 1,
    number: "INV-0001",
    partyId: 5,
    accountId: 20,
    currencyId: 1,
    amountToPayMinor: 10000n,
    invoiceDate: "2026-12-05",
    ...overrides,
  });

  test("ranks exact+reference, reference+tolerance, exact, reference and tolerance rules", () => {
    const suggestions = suggestInvoiceCandidates({
      amountMinor: -10000n,
      description: "NEFT payment INV-0002",
      lineDate: "2026-12-10",
      toleranceMinor: 100n,
      candidates: [
        candidate({ id: 1, number: "INV-0001", amountToPayMinor: 10000n }), // exact only
        candidate({ id: 2, number: "INV-0002", amountToPayMinor: 10050n, invoiceDate: "2026-12-08" }), // ref + tolerance
        candidate({ id: 3, number: "INV-0003", amountToPayMinor: 9975n }), // tolerance only
        candidate({ id: 4, number: "INV-0004", amountToPayMinor: 5000n }), // out of tolerance, no ref
        candidate({ id: 5, number: "INV-0005", amountToPayMinor: 5000n }), // reference only, far amount
      ],
    });
    // INV-0002: ref + tolerance = 88; INV-0005: reference only = 72 (INV-0002 is referenced, INV-0005 is not in text)
    // Only INV-0002 matches the narration "INV-0002": reference rule needs the invoice number itself.
    expect(suggestions.map((item) => item.invoiceId)).toEqual([2, 1, 3]);
    expect(suggestions[0].rules).toEqual(["amount_tolerance_reference", "reference_match", "amount_tolerance"]);
    expect(suggestions[0].confidence).toBe("high");
    expect(suggestions[0].amountDifferenceMinor).toBe("0.50");
    expect(suggestions[0].daysOffset).toBe(-2);
    expect(suggestions[1].rules).toEqual(["exact_amount"]);
    expect(suggestions[1].confidence).toBe("high");
    expect(suggestions[2].rules).toEqual(["amount_tolerance"]);
    expect(suggestions[2].confidence).toBe("low");
  });

  test("rewards an exact amount with a narration reference above a plain exact match", () => {
    const suggestions = suggestInvoiceCandidates({
      amountMinor: -10000n,
      description: "UPI INV-0002 settlement",
      lineDate: "2026-12-10",
      toleranceMinor: 0n,
      candidates: [
        candidate({ id: 1, number: "INV-0001", amountToPayMinor: 10000n }),
        candidate({ id: 2, number: "INV-0002", amountToPayMinor: 10000n }),
      ],
    });
    expect(suggestions.map((item) => item.invoiceId)).toEqual([2, 1]);
    expect(suggestions[0].rules).toEqual(["exact_amount_reference", "exact_amount", "reference_match"]);
    expect(suggestions[0].score).toBe(100);
    expect(suggestions[1].score).toBe(85);
  });

  test("returns reference-only matches even when the amount differs (partial payment hint)", () => {
    const suggestions = suggestInvoiceCandidates({
      amountMinor: -5000n,
      description: "Part payment INV-0009",
      lineDate: "2026-12-10",
      toleranceMinor: 0n,
      candidates: [candidate({ id: 9, number: "INV-0009", amountToPayMinor: 10000n })],
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].rules).toEqual(["reference_match"]);
    expect(suggestions[0].confidence).toBe("medium");
    expect(suggestions[0].amountDifferenceMinor).toBe("50.00");
  });

  test("suggestBankStatementMatches is read-only and reports line reasons", async () => {
    const fake = client();
    fake.lines = [
      line({ id: 10 }),
      line({ id: 11, number: "2", party: null }),
      line({ id: 12, number: "3", related_to: "account.invoice,100" }),
    ];
    fake.statements = [statement({ lines: [10, 11, 12] })];
    fake.invoices = [invoice({ id: 100, amount_to_pay: "99.50" })]; // within default 0 tolerance? no — pass tolerance
    const result = await suggestBankStatementMatches(fake, 1, { toleranceMinor: 100n });
    expect(result.statementId).toBe(1);
    expect(result.toleranceMinor).toBe("1.00");
    expect(result.lines[0].suggestions).toHaveLength(1);
    expect(result.lines[0].suggestions[0].invoiceId).toBe(100);
    expect(result.lines[0].suggestions[0].rules).toContain("amount_tolerance");
    expect(result.lines[1].reason).toBe("missing_party");
    expect(result.lines[2].reason).toBe("already_matched");
    expect(fake.writes).toHaveLength(0);
  });

  test("suggestions reject non-draft statements", async () => {
    const fake = client();
    fake.statements = [statement({ state: "posted" })];
    await expect(suggestBankStatementMatches(fake, 1)).rejects.toBeInstanceOf(StatementNotDraftError);
  });

  test("accepting a suggestion writes related_to after validating invoice compatibility", async () => {
    const fake = client();
    const result = await matchBankStatementLine(fake, 1, 10, 100);
    expect(result).toMatchObject({
      statementId: 1,
      lineId: 10,
      invoiceId: 100,
      invoiceNumber: "BBT-BILL-000001",
      reason: "manual_match",
    });
    expect(fake.writes).toEqual([
      {
        model: "account.statement.line",
        id: 10,
        values: { related_to: "account.invoice,100" },
      },
    ]);
  });

  test("accepting rejects wrong party, non-draft statements, already matched lines and settled invoices", async () => {
    const wrongParty = client();
    wrongParty.invoices = [invoice({ party: 6 })];
    await expect(matchBankStatementLine(wrongParty, 1, 10, 100)).rejects.toMatchObject({
      code: "invoice-party-mismatch",
      status: 422,
    });

    const posted = client();
    posted.statements = [statement({ state: "posted" })];
    await expect(matchBankStatementLine(posted, 1, 10, 100)).rejects.toBeInstanceOf(StatementNotDraftError);

    const matched = client();
    matched.lines = [line({ related_to: "account.invoice,100" })];
    await expect(matchBankStatementLine(matched, 1, 10, 100)).rejects.toBeInstanceOf(StatementLineMatchError);

    const settled = client();
    settled.invoices = [invoice({ amount_to_pay: "0.00" })];
    await expect(matchBankStatementLine(settled, 1, 10, 100)).rejects.toMatchObject({
      code: "invoice-settled",
      status: 409,
    });
    expect(wrongParty.writes).toHaveLength(0);
    expect(posted.writes).toHaveLength(0);
    expect(matched.writes).toHaveLength(0);
    expect(settled.writes).toHaveLength(0);
  });
});
