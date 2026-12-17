import { describe, expect, test } from "bun:test";
import { buildJournalPosting } from "./journal-entry.js";

const valid = {
  company: "BazarBee India",
  journal: "Miscellaneous Operations",
  date: "2026-12-18",
  description: "Bank charges",
  lines: [
    { account: "5010", debit_minor: 25000, description: "Bank charges" },
    { account: "1100", credit_minor: 25000 },
  ],
};

describe("manual journal entry builder", () => {
  test("builds a balanced posting with a stable reference", () => {
    const result = buildJournalPosting(valid);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.posting.reference).toMatch(/^manual:2026-12-18:[0-9a-f]{16}$/);
    expect(result.posting.amountUnit).toBe("minor");
    expect(result.posting.lines).toEqual([
      { account: "5010", debit: 25000, description: "Bank charges" },
      { account: "1100", credit: 25000 },
    ]);
    const again = buildJournalPosting(valid);
    expect(again.ok && again.posting.reference).toBe(result.posting.reference);
  });

  test("honours an explicit reference and optional party", () => {
    const result = buildJournalPosting({
      ...valid,
      reference: "manual:2026-12-18:bank-charges-1",
      lines: [
        { account: "5010", party: "SUP-001", debit_minor: 100 },
        { account: "1100", credit_minor: 100 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.posting.reference).toBe("manual:2026-12-18:bank-charges-1");
    expect(result.posting.lines[0].party).toBe("SUP-001");
  });

  test("rejects unbalanced, zero, one-sided and malformed entries", () => {
    const unbalanced = buildJournalPosting({ ...valid, lines: [
      { account: "5010", debit_minor: 100 },
      { account: "1100", credit_minor: 90 },
    ] });
    expect(unbalanced.ok).toBe(false);
    if (!unbalanced.ok) expect(unbalanced.errors.join(" ")).toContain("Unbalanced");

    const oneLine = buildJournalPosting({ ...valid, lines: [{ account: "5010", debit_minor: 100 }] });
    expect(oneLine.ok).toBe(false);

    const bothSides = buildJournalPosting({ ...valid, lines: [
      { account: "5010", debit_minor: 100, credit_minor: 100 },
      { account: "1100", credit_minor: 100 },
    ] });
    expect(bothSides.ok).toBe(false);

    const fractional = buildJournalPosting({ ...valid, lines: [
      { account: "5010", debit_minor: 100.5 },
      { account: "1100", credit_minor: 100 },
    ] });
    expect(fractional.ok).toBe(false);

    const zero = buildJournalPosting({ ...valid, lines: [
      { account: "5010" },
      { account: "1100" },
    ] });
    expect(zero.ok).toBe(false);

    const badDate = buildJournalPosting({ ...valid, date: "2026-02-31" });
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.errors.join(" ")).toContain("date");

    const noJournal = buildJournalPosting({ ...valid, journal: "" });
    expect(noJournal.ok).toBe(false);

    const badRef = buildJournalPosting({ ...valid, reference: "bad ref with spaces" });
    expect(badRef.ok).toBe(false);
  });
});
