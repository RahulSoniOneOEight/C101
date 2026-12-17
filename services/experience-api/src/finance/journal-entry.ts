import { createHash } from "node:crypto";
import type { JournalPosting, PostingLine } from "../tryton/posting.js";

/**
 * Manual journal entry builder (Phase 1.4).
 *
 * A finance operator supplies dated, balanced lines (account codes, optional party code, minor
 * units). The builder validates and produces the same `JournalPosting` contract used by every
 * automated posting, so manual entries go through the same idempotent Tryton posting path
 * (`bazarbee_reference`, balanced-move guard, outbox).
 */

export type JournalEntryLineInput = {
  account?: unknown;
  party?: unknown;
  debit_minor?: unknown;
  credit_minor?: unknown;
  description?: unknown;
};

export type JournalEntryInput = {
  company?: unknown;
  journal?: unknown;
  date?: unknown;
  description?: unknown;
  reference?: unknown;
  lines?: unknown;
};

export type JournalEntryBuild =
  | { ok: true; posting: JournalPosting }
  | { ok: false; errors: string[] };

const ACCOUNT_CODE = /^[0-9A-Za-z._-]{2,20}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function validCalendarDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function minorAmount(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return 0;
  const amount = typeof value === "string" ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) return null;
  return amount;
}

export function buildJournalPosting(input: JournalEntryInput): JournalEntryBuild {
  const errors: string[] = [];
  const company = typeof input.company === "string" && input.company.trim() ? input.company.trim() : "BazarBee India";
  const journal = typeof input.journal === "string" ? input.journal.trim() : "";
  const date = typeof input.date === "string" ? input.date.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!journal) errors.push("journal is required (for example 'Cash' or 'Miscellaneous Operations').");
  if (!DATE_PATTERN.test(date) || !validCalendarDate(date)) errors.push("date must be a valid YYYY-MM-DD date.");
  if (!description) errors.push("description is required.");

  const rawLines = Array.isArray(input.lines) ? (input.lines as JournalEntryLineInput[]) : [];
  if (rawLines.length < 2) errors.push("At least two journal lines are required.");

  const lines: PostingLine[] = [];
  let debitTotal = 0;
  let creditTotal = 0;
  rawLines.forEach((raw, index) => {
    const label = `Line ${index + 1}`;
    const account = typeof raw.account === "string" ? raw.account.trim() : "";
    if (!ACCOUNT_CODE.test(account)) errors.push(`${label}: account code is required.`);
    const debit = minorAmount(raw.debit_minor);
    const credit = minorAmount(raw.credit_minor);
    if (debit === null || credit === null) {
      errors.push(`${label}: debit_minor and credit_minor must be non-negative integer minor units.`);
      return;
    }
    if ((debit > 0) === (credit > 0)) {
      errors.push(`${label}: set exactly one of debit_minor or credit_minor.`);
      return;
    }
    debitTotal += debit;
    creditTotal += credit;
    const party = typeof raw.party === "string" && raw.party.trim() ? raw.party.trim() : undefined;
    const lineDescription = typeof raw.description === "string" && raw.description.trim() ? raw.description.trim() : undefined;
    lines.push({
      account,
      ...(party ? { party } : {}),
      ...(debit > 0 ? { debit: debit } : { credit: credit }),
      ...(lineDescription ? { description: lineDescription } : {}),
    });
  });

  if (rawLines.length >= 2 && debitTotal !== creditTotal) {
    errors.push(`Unbalanced entry: debit ${debitTotal} ≠ credit ${creditTotal} (minor units).`);
  }
  if (rawLines.length >= 2 && debitTotal === 0) errors.push("Entry total must be greater than zero.");
  if (errors.length) return { ok: false, errors };

  const explicitReference = typeof input.reference === "string" ? input.reference.trim() : "";
  const digest = createHash("sha256")
    .update(JSON.stringify({ company, journal, date, description, lines }))
    .digest("hex")
    .slice(0, 16);
  const reference = explicitReference || `manual:${date}:${digest}`;
  if (!/^[A-Za-z0-9:._/-]{4,120}$/.test(reference)) {
    errors.push("reference may contain letters, digits and : . _ / - (4–120 chars).");
    return { ok: false, errors };
  }
  return {
    ok: true,
    posting: {
      company,
      journal,
      date,
      description,
      reference,
      amountUnit: "minor",
      lines,
    },
  };
}
