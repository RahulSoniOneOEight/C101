import { describe, expect, test } from "bun:test";
import { buildCreditDebitNotePosting } from "./credit-debit-note.js";

const base = {
  note_type: "credit",
  party: "SUP-001",
  party_role: "supplier",
  date: "2026-12-18",
  reason: "Damaged goods returned to vendor",
  taxable_minor: 100000,
  gst_minor: 18000,
};

describe("credit / debit note builder", () => {
  test("supplier credit note reverses purchase and input GST against payables", () => {
    const result = buildCreditDebitNotePosting(base);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.note).toMatchObject({
      type: "credit",
      party: "SUP-001",
      partyRole: "supplier",
      segment: null,
      company: "BazarBee Trading",
      journal: "ADJ",
      date: "2026-12-18",
      taxableMinor: 100000,
      gstMinor: 18000,
      amountMinor: 118000,
      interState: false,
      taxSplit: { cgstMinor: 9000, sgstMinor: 9000, igstMinor: 0 },
      accounts: {
        control: "2000",
        contra: "5010",
        cgst: "1240",
        sgst: "1250",
        igst: "1260",
      },
    });
    expect(result.note.reference).toMatch(/^CN:2026-12-18:SUP-001:[0-9a-f]{16}$/);
    expect(result.posting).toMatchObject({
      company: "BazarBee Trading",
      journal: "ADJ",
      date: "2026-12-18",
      amountUnit: "minor",
      reference: result.note.reference,
    });
    expect(result.posting.lines).toEqual([
      { account: "2000", party: "SUP-001", debit: 118000 },
      { account: "5010", credit: 100000 },
      { account: "1240", credit: 9000 },
      { account: "1250", credit: 9000 },
    ]);
    expect(result.posting.description).toBe("Credit note SUP-001 - Damaged goods returned to vendor");
  });

  test("supplier debit note with inter-state IGST debits purchases and input IGST", () => {
    const result = buildCreditDebitNotePosting({
      ...base,
      note_type: "debit",
      reason: "Freight recovery billed by vendor",
      place_of_supply: "Karnataka",
      gst_minor: 18001,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.note.interState).toBe(true);
    expect(result.note.taxSplit).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 18001 });
    expect(result.note.reference).toMatch(/^DN:2026-12-18:SUP-001:[0-9a-f]{16}$/);
    expect(result.posting.lines).toEqual([
      { account: "5000", debit: 100000 },
      { account: "1260", debit: 18001 },
      { account: "2000", party: "SUP-001", credit: 118001 },
    ]);
  });

  test("customer credit note uses sales returns and output GST (b2b control account)", () => {
    const result = buildCreditDebitNotePosting({
      ...base,
      party: "CUST-001",
      party_role: "customer",
      segment: "b2b",
      reason: "Rate difference on invoice",
      gst_minor: 0,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.note).toMatchObject({
      segment: "b2b",
      amountMinor: 100000,
      accounts: { control: "1210", contra: "4030", cgst: "2030", sgst: "2040", igst: "2050" },
    });
    expect(result.posting.lines).toEqual([
      { account: "4030", debit: 100000 },
      { account: "1210", party: "CUST-001", credit: 100000 },
    ]);
  });

  test("customer debit note (b2c) increases receivable with CGST/SGST split", () => {
    const result = buildCreditDebitNotePosting({
      ...base,
      note_type: "debit",
      party: "CUST-002",
      party_role: "customer",
      reason: "Additional packing charge",
      taxable_minor: 1001,
      gst_minor: undefined,
      gst_rate_percent: 18,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    // gst = round(1001 * 18 / 100) = 180; intra split 90 + 90.
    expect(result.note.gstMinor).toBe(180);
    expect(result.note.amountMinor).toBe(1181);
    expect(result.note.taxSplit).toEqual({ cgstMinor: 90, sgstMinor: 90, igstMinor: 0 });
    expect(result.posting.lines).toEqual([
      { account: "1200", party: "CUST-002", debit: 1181 },
      { account: "4000", credit: 1001 },
      { account: "2030", credit: 90 },
      { account: "2040", credit: 90 },
    ]);
  });

  test("odd paise tax split and explicit reference/account overrides", () => {
    const result = buildCreditDebitNotePosting({
      ...base,
      gst_minor: 15,
      reference: "CN:2026-12-18:manual-override",
      control_account: "2010",
      contra_account: "5060",
      tax_accounts: { cgst: "1270", sgst: "1270" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.note.reference).toBe("CN:2026-12-18:manual-override");
    expect(result.note.taxSplit).toEqual({ cgstMinor: 7, sgstMinor: 8, igstMinor: 0 });
    expect(result.posting.lines).toEqual([
      { account: "2010", party: "SUP-001", debit: 100015 },
      { account: "5060", credit: 100000 },
      { account: "1270", credit: 7 },
      { account: "1270", credit: 8 },
    ]);
  });

  test("auto reference is deterministic for identical input", () => {
    const a = buildCreditDebitNotePosting(base);
    const b = buildCreditDebitNotePosting({ ...base });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.note.reference).toBe(b.note.reference);
    const c = buildCreditDebitNotePosting({ ...base, taxable_minor: 100001 });
    if (a.ok && c.ok) expect(c.note.reference).not.toBe(a.note.reference);
  });

  test("rejects invalid inputs", () => {
    const bad = buildCreditDebitNotePosting({
      note_type: "refund",
      party: "!",
      party_role: "vendor",
      date: "2026-02-31",
      reason: "",
      taxable_minor: 12.5,
      gst_minor: -1,
      amount_minor: 99,
      journal: "bad code",
      place_of_supply: "Atlantis",
      reference: "bad ref with spaces",
      control_account: "!",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("note_type");
      expect(text).toContain("party is required");
      expect(text).toContain("party_role");
      expect(text).toContain("date");
      expect(text).toContain("reason");
      expect(text).toContain("taxable_minor");
      expect(text).toContain("gst_minor");
      expect(text).toContain("journal");
      expect(text).toContain("place_of_supply");
      expect(text).toContain("reference");
      expect(text).toContain("control_account");
    }

    const mismatch = buildCreditDebitNotePosting({ ...base, amount_minor: 100 });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.errors.join(" ")).toContain("must equal taxable_minor + gst_minor");

    const badRate = buildCreditDebitNotePosting({ ...base, gst_minor: undefined, gst_rate_percent: 99 });
    expect(badRate.ok).toBe(false);
    const badSegment = buildCreditDebitNotePosting({
      ...base,
      party_role: "customer",
      segment: "b2x",
    });
    expect(badSegment.ok).toBe(false);
    const nonObject = buildCreditDebitNotePosting("nope");
    expect(nonObject.ok).toBe(false);
  });
});
