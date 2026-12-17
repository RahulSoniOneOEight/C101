import { createHash } from "node:crypto";
import type { JournalPosting, PostingLine } from "../tryton/posting.js";
import { resolveStateCode } from "./gst-returns.js";

/**
 * Credit / debit note builder (Phase 1.4).
 *
 * A GST credit or debit note is a balanced double-entry posted through the idempotent Tryton
 * outbox. Defaults target the BazarBee Trading chart of accounts (company 2) and can be
 * overridden per request with explicit account codes.
 *
 *  supplier credit (purchase return):  Dr Trade Payables (party) / Cr Purchase Returns + GST Input
 *  supplier debit  (extra purchase):    Dr Purchases + GST Input / Cr Trade Payables (party)
 *  customer credit (sales return):      Dr Sales Returns + GST Output / Cr Trade Receivables (party)
 *  customer debit  (price increase):    Dr Trade Receivables (party) / Cr Sales + GST Output
 */

export type NoteType = "credit" | "debit";
export type PartyRole = "supplier" | "customer";
export type CustomerSegment = "b2c" | "b2b";

export interface CreditDebitNoteSummary {
  type: NoteType;
  party: string;
  partyRole: PartyRole;
  segment: CustomerSegment | null;
  company: string;
  journal: string;
  date: string;
  reason: string;
  reference: string;
  taxableMinor: number;
  gstMinor: number;
  amountMinor: number;
  interState: boolean;
  taxSplit: { cgstMinor: number; sgstMinor: number; igstMinor: number };
  accounts: {
    control: string;
    contra: string;
    cgst: string;
    sgst: string;
    igst: string;
  };
}

export interface CreditDebitNoteBuild {
  posting: JournalPosting;
  note: CreditDebitNoteSummary;
}

export type CreditDebitNoteResult =
  | ({ ok: true } & CreditDebitNoteBuild)
  | { ok: false; errors: string[] };

const ACCOUNT_CODE = /^[0-9A-Za-z._-]{2,20}$/;
const PARTY_CODE = /^[A-Za-z0-9._/-]{2,60}$/;
const JOURNAL_CODE = /^[A-Z0-9-]{2,12}$/;
const REFERENCE_PATTERN = /^[A-Za-z0-9:._/-]{4,120}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_ACCOUNTS = {
  supplier: {
    control: "2000",
    contraCredit: "5010",
    contraDebit: "5000",
    cgst: "1240",
    sgst: "1250",
    igst: "1260",
  },
  customer: {
    controlB2c: "1200",
    controlB2b: "1210",
    contraCreditB2c: "4020",
    contraCreditB2b: "4030",
    contraDebitB2c: "4000",
    contraDebitB2b: "4010",
    cgst: "2030",
    sgst: "2040",
    igst: "2050",
  },
} as const;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function minor(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const amount = typeof value === "string" ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) return null;
  return amount;
}

function optionalAccount(value: unknown, label: string, errors: string[]): string | null {
  const code = text(value);
  if (!code) return null;
  if (!ACCOUNT_CODE.test(code)) {
    errors.push(`${label} must be a valid account code.`);
    return null;
  }
  return code;
}

export function buildCreditDebitNotePosting(input: unknown): CreditDebitNoteResult {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];

  const noteTypeRaw = text(raw.note_type).toLowerCase();
  const noteType = noteTypeRaw === "credit" || noteTypeRaw === "debit" ? (noteTypeRaw as NoteType) : null;
  if (!noteType) errors.push("note_type must be credit or debit.");

  const party = text(raw.party);
  if (!PARTY_CODE.test(party)) errors.push("party is required (Tryton party code, e.g. SUP-001).");

  const roleRaw = text(raw.party_role).toLowerCase() || "supplier";
  const role = roleRaw === "supplier" || roleRaw === "customer" ? (roleRaw as PartyRole) : null;
  if (!role) errors.push("party_role must be supplier or customer.");

  const segmentRaw = text(raw.segment).toLowerCase();
  const segment: CustomerSegment | null =
    role === "customer" ? (segmentRaw === "b2b" ? "b2b" : "b2c") : null;
  if (role === "customer" && segmentRaw && segmentRaw !== "b2c" && segmentRaw !== "b2b") {
    errors.push("segment must be b2c or b2b.");
  }

  const company = text(raw.company) || "BazarBee Trading";
  const journal = (text(raw.journal) || "ADJ").toUpperCase();
  if (!JOURNAL_CODE.test(journal)) errors.push("journal must be a Tryton journal code (e.g. ADJ).");

  const date = text(raw.date);
  if (!validCalendarDate(date)) errors.push("date must be a valid YYYY-MM-DD date.");

  const reason = text(raw.reason);
  if (!reason) errors.push("reason is required.");
  if (reason.length > 240) errors.push("reason must be at most 240 characters.");

  const taxable = minor(raw.taxable_minor);
  if (taxable === null || taxable <= 0) {
    errors.push("taxable_minor must be a positive integer (paise).");
  }
  let gst = minor(raw.gst_minor);
  if (raw.gst_minor !== undefined && raw.gst_minor !== null && raw.gst_minor !== "" && gst === null) {
    errors.push("gst_minor must be a non-negative integer (paise).");
  }
  if ((raw.gst_minor === undefined || raw.gst_minor === null || raw.gst_minor === "") && raw.gst_rate_percent !== undefined && raw.gst_rate_percent !== null && raw.gst_rate_percent !== "") {
    const rate = Number(raw.gst_rate_percent);
    if (!Number.isFinite(rate) || rate < 0 || rate > 28) {
      errors.push("gst_rate_percent must be between 0 and 28.");
    } else if (taxable !== null) {
      gst = Math.round((taxable * rate) / 100);
    }
  }
  if (gst === null) gst = 0;
  const total = (taxable ?? 0) + gst;
  if (raw.amount_minor !== undefined && raw.amount_minor !== null && raw.amount_minor !== "") {
    const declared = minor(raw.amount_minor);
    if (declared === null) errors.push("amount_minor must be a non-negative integer (paise).");
    else if (taxable !== null && declared !== total) {
      errors.push(`amount_minor (${declared}) must equal taxable_minor + gst_minor (${total}).`);
    }
  }

  // Intra-state (CGST+SGST) vs inter-state (IGST): explicit place of supply wins.
  const sellerState = resolveStateCode(raw.seller_state_code) ?? "08";
  let interState = raw.inter_state === true;
  if (raw.place_of_supply !== undefined && raw.place_of_supply !== null && text(raw.place_of_supply)) {
    const pos = resolveStateCode(raw.place_of_supply);
    if (!pos) errors.push("place_of_supply must be a GST state code or name.");
    else interState = pos !== sellerState;
  }

  const controlOverride = optionalAccount(raw.control_account, "control_account", errors);
  const contraOverride = optionalAccount(raw.contra_account, "contra_account", errors);
  let taxOverride: Record<string, unknown> = {};
  if (raw.tax_accounts && typeof raw.tax_accounts === "object") {
    taxOverride = raw.tax_accounts as Record<string, unknown>;
  }
  const cgstOverride = optionalAccount(taxOverride.cgst, "tax_accounts.cgst", errors);
  const sgstOverride = optionalAccount(taxOverride.sgst, "tax_accounts.sgst", errors);
  const igstOverride = optionalAccount(taxOverride.igst, "tax_accounts.igst", errors);

  const explicitReference = text(raw.reference);
  if (explicitReference && !REFERENCE_PATTERN.test(explicitReference)) {
    errors.push("reference may contain letters, digits and : . _ / - (4-120 chars).");
  }

  if (errors.length || !noteType || !role || taxable === null) {
    return { ok: false, errors };
  }

  const cgstMinor = gst > 0 && !interState ? Math.floor(gst / 2) : 0;
  const sgstMinor = gst > 0 && !interState ? gst - cgstMinor : 0;
  const igstMinor = gst > 0 && interState ? gst : 0;

  let control: string;
  let contra: string;
  let cgst: string;
  let sgst: string;
  let igst: string;
  if (role === "supplier") {
    control = controlOverride ?? DEFAULT_ACCOUNTS.supplier.control;
    contra =
      contraOverride ??
      (noteType === "credit" ? DEFAULT_ACCOUNTS.supplier.contraCredit : DEFAULT_ACCOUNTS.supplier.contraDebit);
    cgst = cgstOverride ?? DEFAULT_ACCOUNTS.supplier.cgst;
    sgst = sgstOverride ?? DEFAULT_ACCOUNTS.supplier.sgst;
    igst = igstOverride ?? DEFAULT_ACCOUNTS.supplier.igst;
  } else {
    const seg = segment ?? "b2c";
    control =
      controlOverride ??
      (seg === "b2b" ? DEFAULT_ACCOUNTS.customer.controlB2b : DEFAULT_ACCOUNTS.customer.controlB2c);
    contra =
      contraOverride ??
      (noteType === "credit"
        ? seg === "b2b"
          ? DEFAULT_ACCOUNTS.customer.contraCreditB2b
          : DEFAULT_ACCOUNTS.customer.contraCreditB2c
        : seg === "b2b"
          ? DEFAULT_ACCOUNTS.customer.contraDebitB2b
          : DEFAULT_ACCOUNTS.customer.contraDebitB2c);
    cgst = cgstOverride ?? DEFAULT_ACCOUNTS.customer.cgst;
    sgst = sgstOverride ?? DEFAULT_ACCOUNTS.customer.sgst;
    igst = igstOverride ?? DEFAULT_ACCOUNTS.customer.igst;
  }

  const debitLine = (account: string, amount: number, withParty = false): PostingLine => ({
    account,
    ...(withParty ? { party } : {}),
    debit: amount,
  });
  const creditLine = (account: string, amount: number, withParty = false): PostingLine => ({
    account,
    ...(withParty ? { party } : {}),
    credit: amount,
  });

  const taxLines: PostingLine[] = [];
  if (cgstMinor > 0) taxLines.push(creditLine(cgst, cgstMinor));
  if (sgstMinor > 0) taxLines.push(creditLine(sgst, sgstMinor));
  if (igstMinor > 0) taxLines.push(creditLine(igst, igstMinor));

  let lines: PostingLine[];
  if (role === "supplier") {
    if (noteType === "credit") {
      // Purchase return / supplier credit note: reduce payable, reverse purchase and input GST.
      lines = [debitLine(control, total, true), creditLine(contra, taxable), ...taxLines];
    } else {
      // Extra purchase cost / supplier debit note: add purchase and input GST, increase payable.
      lines = [debitLine(contra, taxable)];
      if (cgstMinor > 0) lines.push(debitLine(cgst, cgstMinor));
      if (sgstMinor > 0) lines.push(debitLine(sgst, sgstMinor));
      if (igstMinor > 0) lines.push(debitLine(igst, igstMinor));
      lines.push(creditLine(control, total, true));
    }
  } else if (noteType === "credit") {
    // Sales return / customer credit note: reverse sale and output GST, reduce receivable.
    lines = [debitLine(contra, taxable)];
    if (cgstMinor > 0) lines.push(debitLine(cgst, cgstMinor));
    if (sgstMinor > 0) lines.push(debitLine(sgst, sgstMinor));
    if (igstMinor > 0) lines.push(debitLine(igst, igstMinor));
    lines.push(creditLine(control, total, true));
  } else {
    // Price increase / customer debit note: increase receivable, add sale and output GST.
    lines = [debitLine(control, total, true), creditLine(contra, taxable)];
    if (cgstMinor > 0) lines.push(creditLine(cgst, cgstMinor));
    if (sgstMinor > 0) lines.push(creditLine(sgst, sgstMinor));
    if (igstMinor > 0) lines.push(creditLine(igst, igstMinor));
  }

  const debitTotal = lines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0);
  const creditTotal = lines.reduce((sum, line) => sum + Number(line.credit ?? 0), 0);
  if (debitTotal !== creditTotal || debitTotal !== total) {
    return { ok: false, errors: ["Credit/debit note does not balance."] };
  }

  const prefix = noteType === "credit" ? "CN" : "DN";
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        company,
        journal,
        noteType,
        party,
        role,
        segment,
        date,
        reason,
        taxable,
        gst,
        interState,
      }),
    )
    .digest("hex")
    .slice(0, 16);
  const reference = explicitReference || `${prefix}:${date}:${party}:${digest}`;
  if (!REFERENCE_PATTERN.test(reference)) {
    return { ok: false, errors: ["reference may contain letters, digits and : . _ / - (4-120 chars)."] };
  }
  const label = noteType === "credit" ? "Credit note" : "Debit note";
  const posting: JournalPosting = {
    company,
    journal,
    date,
    description: `${label} ${party} - ${reason}`.slice(0, 240),
    reference,
    amountUnit: "minor",
    lines,
  };
  const note: CreditDebitNoteSummary = {
    type: noteType,
    party,
    partyRole: role,
    segment,
    company,
    journal,
    date,
    reason,
    reference,
    taxableMinor: taxable,
    gstMinor: gst,
    amountMinor: total,
    interState,
    taxSplit: { cgstMinor, sgstMinor, igstMinor },
    accounts: { control, contra, cgst, sgst, igst },
  };
  return { ok: true, posting, note };
}
