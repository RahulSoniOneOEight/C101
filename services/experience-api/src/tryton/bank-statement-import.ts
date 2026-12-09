import { decimalToMinor, formatMinor } from "./bank-matching.js";

export type BankStatementFormat = "csv" | "mt940";

export class BankStatementParseError extends Error {}

export interface ParsedBankStatementLine {
  date: string;
  description: string;
  amountMinor: bigint;
  partyCode?: string;
  accountCode?: string;
  reference?: string;
}

export interface ParsedBankStatement {
  format: BankStatementFormat;
  lines: ParsedBankStatementLine[];
  errors: string[];
}

export interface BankStatementImportInput {
  companyId: number;
  statementJournalId: number;
  format: BankStatementFormat;
  content: string;
  name?: string;
  date?: string;
}

export interface BankStatementImportLine {
  id: number;
  number: string | null;
  date: string;
  description: string;
  amount: string;
  accountId: number | null;
  partyId: number | null;
}

export interface BankStatementImportResult {
  statementId: number;
  name: string;
  state: string;
  date: string;
  totalAmount: string;
  lineCount: number;
  lines: BankStatementImportLine[];
  created: boolean;
}

export interface TrytonImportRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  create(model: string, values: Record<string, unknown>): Promise<number>;
  delete?(model: string, ids: number[]): Promise<void>;
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (Array.isArray(value) && value.length > 0) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

function dateOf(value: unknown): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (value && typeof value === "object") {
    const date = value as { year?: unknown; month?: unknown; day?: unknown };
    if (
      Number.isInteger(date.year) &&
      Number.isInteger(date.month) &&
      Number.isInteger(date.day)
    ) {
      return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    }
  }
  return "";
}

export function parseStatementDate(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  let year: number;
  let month: number;
  let day: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(text);
    if (match) {
      day = Number(match[1]);
      month = Number(match[2]);
      year = Number(match[3]);
    } else {
      match = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{2,4})$/.exec(text);
      if (!match) return "";
      day = Number(match[1]);
      month = MONTHS[match[2].slice(0, 3).toUpperCase()] ?? 0;
      year = Number(match[3]);
    }
  }
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  return date.toISOString().slice(0, 10);
}

export function parseStatementAmount(value: unknown): bigint | null {
  let text = String(value ?? "").trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/[₹,\s]/g, "").replace(/INR/gi, "");
  const suffix = /(DR|CR)$/i.exec(text);
  if (suffix) {
    if (suffix[1].toUpperCase() === "DR") negative = !negative;
    text = text.slice(0, -suffix[0].length);
  }
  if (text.startsWith("-")) {
    negative = !negative;
    text = text.slice(1);
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const minor = decimalToMinor(text);
  return negative ? -minor : minor;
}

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter(cells => cells.some(cell => cell.trim() !== ""));
}

function selectColumn(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const index = headers.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
}

export function parseCsvBankStatement(content: string): ParsedBankStatement {
  const text = content.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";")
    ? ";"
    : firstLine.includes("\t")
      ? "\t"
      : ",";
  const rows = parseCsvRows(text, delimiter);
  if (rows.length < 2) {
    return { format: "csv", lines: [], errors: ["CSV has no data rows."] };
  }
  const headers = rows[0].map(normalizeHeader);
  const dateColumn = selectColumn(headers, [
    "date", "txndate", "transactiondate", "valuedate", "postdate",
  ]);
  const descriptionColumn = selectColumn(headers, [
    "description", "narration", "particulars", "details", "remarks",
    "transactiondescription",
  ]);
  const debitColumn = selectColumn(headers, [
    "debit", "withdrawal", "withdrawalamt", "withdrawals", "debitamount", "paidout",
    "withdrawaldr", "debitdr",
  ]);
  const creditColumn = selectColumn(headers, [
    "credit", "deposit", "depositamt", "deposits", "creditamount", "paidin",
    "depositcr", "creditcr",
  ]);
  const amountColumn = selectColumn(headers, [
    "amount", "transactionamount", "amt",
  ]);
  const partyColumn = selectColumn(headers, [
    "partycode", "party", "suppliercode", "vendorcode",
  ]);
  const accountColumn = selectColumn(headers, [
    "accountcode", "account", "ledgeraccount",
  ]);
  const referenceColumn = selectColumn(headers, [
    "reference", "refno", "chequeno", "instrumentno", "transactionid",
  ]);
  if (dateColumn < 0) {
    return { format: "csv", lines: [], errors: ["CSV is missing a date column."] };
  }
  if (descriptionColumn < 0) {
    return {
      format: "csv",
      lines: [],
      errors: ["CSV is missing a description/narration column."],
    };
  }
  if (amountColumn < 0 && debitColumn < 0 && creditColumn < 0) {
    return {
      format: "csv",
      lines: [],
      errors: ["CSV needs an amount column or debit/credit columns."],
    };
  }

  const lines: ParsedBankStatementLine[] = [];
  const errors: string[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const cells = rows[index];
    const rowNumber = index + 1;
    const date = parseStatementDate(cells[dateColumn]);
    if (!date) {
      errors.push(`Row ${rowNumber}: invalid date "${cells[dateColumn] ?? ""}".`);
      continue;
    }
    let amountMinor: bigint | null;
    if (debitColumn >= 0 || creditColumn >= 0) {
      const debit = debitColumn >= 0 ? parseStatementAmount(cells[debitColumn]) : null;
      const credit = creditColumn >= 0 ? parseStatementAmount(cells[creditColumn]) : null;
      if (debit && credit) {
        errors.push(`Row ${rowNumber}: both debit and credit are set.`);
        continue;
      }
      const debitMinor = debit === null ? 0n : debit < 0n ? -debit : debit;
      const creditMinor = credit === null ? 0n : credit < 0n ? -credit : credit;
      amountMinor = creditMinor - debitMinor;
    } else {
      amountMinor = parseStatementAmount(cells[amountColumn]);
    }
    if (amountMinor === null || amountMinor === 0n) {
      errors.push(`Row ${rowNumber}: invalid or zero amount.`);
      continue;
    }
    const description = String(cells[descriptionColumn] ?? "").trim() || "Bank transaction";
    const partyCode = partyColumn >= 0 ? String(cells[partyColumn] ?? "").trim() : "";
    const accountCode = accountColumn >= 0 ? String(cells[accountColumn] ?? "").trim() : "";
    const reference = referenceColumn >= 0 ? String(cells[referenceColumn] ?? "").trim() : "";
    lines.push({
      date,
      description,
      amountMinor,
      ...(partyCode ? { partyCode } : {}),
      ...(accountCode ? { accountCode } : {}),
      ...(reference ? { reference } : {}),
    });
  }
  if (lines.length === 0 && errors.length === 0) errors.push("CSV has no transactions.");
  return { format: "csv", lines, errors };
}

function parseMt940Amount(raw: string): bigint | null {
  let text = raw.replace(/\s/g, "");
  if (text.includes(",")) {
    text = text.replace(/\./g, "").replace(",", ".");
  } else {
    text = text.replace(/,/g, "");
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  return decimalToMinor(text);
}

function mt940Date(value: string): string {
  if (!/^\d{6}$/.test(value)) return "";
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  return date.toISOString().slice(0, 10);
}

export function parseMt940BankStatement(content: string): ParsedBankStatement {
  const rawLines = content.replace(/\r/g, "").split("\n");
  const lines: ParsedBankStatementLine[] = [];
  const errors: string[] = [];
  let openingDate = "";

  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index].trim();
    if (raw.startsWith(":60F:")) {
      const match = /^:60F:[CD](\d{6})/.exec(raw);
      if (match) openingDate = mt940Date(match[1]);
      continue;
    }
    if (!raw.startsWith(":61:")) continue;

    const match = /^:61:(\d{6})(\d{4})?(R?)([CD])([0-9.,]+)([A-Z0-9]*)(.*)$/.exec(raw);
    if (!match) {
      errors.push(`MT940 line ${index + 1}: invalid :61: field.`);
      continue;
    }
    const date = mt940Date(match[1]) || openingDate;
    if (!date) {
      errors.push(`MT940 line ${index + 1}: invalid value date.`);
      continue;
    }
    const reversal = match[3] === "R";
    const credit = match[4] === "C";
    let amountMinor = parseMt940Amount(match[5]);
    if (amountMinor === null || amountMinor === 0n) {
      errors.push(`MT940 line ${index + 1}: invalid amount "${match[5]}".`);
      continue;
    }
    if (!credit) amountMinor = -amountMinor;
    if (reversal) amountMinor = -amountMinor;

    const type = match[6] ?? "";
    const reference = (match[7] ?? "").trim();
    let description = "";
    let next = index + 1;
    while (next < rawLines.length) {
      const candidate = rawLines[next].trim();
      if (candidate.startsWith(":86:")) {
        description = candidate.slice(4).trim();
        next += 1;
        while (next < rawLines.length) {
          const continuation = rawLines[next].trim();
          if (!continuation || continuation.startsWith(":")) break;
          description = `${description} ${continuation}`.trim();
          next += 1;
        }
        break;
      }
      if (candidate.startsWith(":")) break;
      next += 1;
    }
    if (!description) {
      description = [type, reference].filter(Boolean).join(" ").trim() || "Bank transaction";
    }
    lines.push({ date, description, amountMinor });
    index = next - 1;
  }

  if (lines.length === 0 && errors.length === 0) errors.push("MT940 has no :61: transactions.");
  return { format: "mt940", lines, errors };
}

export function parseBankStatement(
  format: BankStatementFormat,
  content: string,
): ParsedBankStatement {
  return format === "mt940"
    ? parseMt940BankStatement(content)
    : parseCsvBankStatement(content);
}

async function readStatement(
  client: TrytonImportRpc,
  statementId: number,
): Promise<BankStatementImportResult | null> {
  const [statement] = await client.read("account.statement", [statementId], [
    "id",
    "name",
    "state",
    "date",
    "total_amount",
    "lines",
  ]);
  if (!statement) return null;
  const lineIds = Array.isArray(statement.lines)
    ? statement.lines.map(idOf).filter((id): id is number => id !== null)
    : [];
  const lines = lineIds.length
    ? await client.read("account.statement.line", lineIds, [
        "id",
        "number",
        "date",
        "description",
        "amount",
        "account",
        "party",
      ])
    : [];
  return {
    statementId: Number(statement.id),
    name: String(statement.name ?? ""),
    state: String(statement.state ?? ""),
    date: dateOf(statement.date),
    totalAmount: formatMinor(decimalToMinor(statement.total_amount)),
    lineCount: lines.length,
    lines: lines.map(line => ({
      id: Number(line.id),
      number: line.number === null || line.number === undefined ? null : String(line.number),
      date: dateOf(line.date),
      description: String(line.description ?? ""),
      amount: formatMinor(decimalToMinor(line.amount)),
      accountId: idOf(line.account),
      partyId: idOf(line.party),
    })),
    created: false,
  };
}

export async function importBankStatement(
  client: TrytonImportRpc,
  input: BankStatementImportInput,
): Promise<BankStatementImportResult> {
  if (!Number.isSafeInteger(input.companyId) || input.companyId <= 0) {
    throw new Error("companyId must be a positive integer");
  }
  if (!Number.isSafeInteger(input.statementJournalId) || input.statementJournalId <= 0) {
    throw new Error("statementJournalId must be a positive integer");
  }
  const parsed = parseBankStatement(input.format, input.content);
  if (parsed.errors.length) {
    throw new BankStatementParseError(parsed.errors.slice(0, 5).join(" "));
  }
  if (!parsed.lines.length) {
    throw new BankStatementParseError("The statement has no transactions.");
  }

  const [journal] = await client.read("account.statement.journal", [
    input.statementJournalId,
  ], ["id", "name", "company", "account", "currency", "journal"]);
  if (!journal) throw new Error(`Statement journal ${input.statementJournalId} was not found`);
  if (idOf(journal.company) !== input.companyId) {
    throw new Error("The statement journal belongs to a different company");
  }
  const defaultAccountId = idOf(journal.account);
  if (!defaultAccountId) throw new Error("The statement journal has no bank account");

  const dates = parsed.lines.map(line => line.date).sort();
  const minDate = dates[0];
  const maxDate = dates[dates.length - 1];
  const name = input.name?.trim() || `Bank import ${input.format.toUpperCase()} ${minDate} to ${maxDate}`;
  const existing = await client.search("account.statement", [["name", "=", name]], 1);
  if (existing.length) {
    const found = await readStatement(client, existing[0]);
    if (found) return found;
  }

  const partyCache = new Map<string, number>();
  const accountCache = new Map<string, number>();
  const lineValues: Array<Record<string, unknown>> = [];
  for (let index = 0; index < parsed.lines.length; index += 1) {
    const line = parsed.lines[index];
    let accountId = defaultAccountId;
    if (line.accountCode) {
      if (!accountCache.has(line.accountCode)) {
        const ids = await client.search("account.account", [
          ["code", "=", line.accountCode],
          ["company", "=", input.companyId],
        ], 1);
        if (!ids.length) {
          throw new Error(`Unknown account code on row ${index + 1}: ${line.accountCode}`);
        }
        accountCache.set(line.accountCode, ids[0]);
      }
      accountId = accountCache.get(line.accountCode)!;
    }
    let partyId: number | null = null;
    if (line.partyCode) {
      if (!partyCache.has(line.partyCode)) {
        const ids = await client.search("party.party", [["code", "=", line.partyCode]], 1);
        if (!ids.length) {
          throw new Error(`Unknown party code on row ${index + 1}: ${line.partyCode}`);
        }
        partyCache.set(line.partyCode, ids[0]);
      }
      partyId = partyCache.get(line.partyCode)!;
    }
    lineValues.push({
      number: String(index + 1),
      date: line.date,
      description: line.reference
        ? `${line.description} · ${line.reference}`
        : line.description,
      amount: formatMinor(line.amountMinor),
      account: accountId,
      ...(partyId ? { party: partyId } : {}),
    });
  }

  const total = parsed.lines.reduce((sum, line) => sum + line.amountMinor, 0n);
  const statementId = await client.create("account.statement", {
    name,
    company: input.companyId,
    journal: input.statementJournalId,
    date: input.date?.trim() || maxDate,
    total_amount: formatMinor(total),
  });
  try {
    for (const values of lineValues) {
      await client.create("account.statement.line", {
        statement: statementId,
        ...values,
      });
    }
  } catch (error) {
    if (client.delete) {
      await client.delete("account.statement", [statementId]).catch(() => undefined);
    }
    throw error;
  }
  const result = await readStatement(client, statementId);
  if (!result) throw new Error("The imported statement could not be read back");
  return { ...result, created: true };
}
