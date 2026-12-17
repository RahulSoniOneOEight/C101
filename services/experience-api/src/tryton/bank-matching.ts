/**
 * Automatic bank-statement to invoice matching.
 *
 * A bank statement line is matched only when the posted invoice/bill has the
 * same company, party, account, currency and an exactly equal amount to pay.
 * If more than one invoice matches, the matcher uses the statement description
 * as a reference hint; otherwise the line is reported as ambiguous and left
 * untouched for a human. Ambiguous amounts are never auto-posted.
 *
 * Setting `related_to` on a draft statement line lets Tryton's native
 * `account.statement` posting create the payment move and reconcile it to the
 * invoice. The matcher does not create journal entries itself.
 */

export interface TrytonStatementRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  write(model: string, ids: number[], values: Record<string, unknown>): Promise<void>;
}

export interface BankMatchOptions {
  /** How many days before the statement line an invoice may be dated. */
  lookbackDays?: number;
  /** How many days after the statement line an invoice may be dated. */
  futureDays?: number;
  /** Maximum invoices fetched per statement line. */
  candidateLimit?: number;
}

export interface InvoiceCandidate {
  id: number;
  number: string;
  partyId: number | null;
  accountId: number | null;
  currencyId: number | null;
  amountToPayMinor: bigint;
  invoiceDate: string;
}

export interface MatchedStatementLine {
  lineId: number;
  lineNumber: string | null;
  amount: string;
  invoiceId: number;
  invoiceNumber: string;
  reason: "exact_amount" | "amount_and_reference";
}

export type UnmatchedReason =
  | "no_invoice"
  | "ambiguous"
  | "missing_party"
  | "missing_account"
  | "zero_amount";

export interface UnmatchedStatementLine {
  lineId: number;
  lineNumber: string | null;
  amount: string;
  reason: UnmatchedReason;
  candidateInvoiceIds: number[];
}

export interface BankMatchResult {
  statementId: number;
  statementName: string;
  matched: MatchedStatementLine[];
  unmatched: UnmatchedStatementLine[];
  alreadyMatchedLineIds: number[];
}

export interface BankStatementLineSummary {
  id: number;
  number: string | null;
  date: string;
  amount: string;
  description: string;
  partyId: number | null;
  partyName: string;
  accountId: number | null;
  accountCode: string;
  matched: boolean;
  relatedTo: string | null;
}

export interface BankStatementSummary {
  id: number;
  name: string;
  state: string;
  companyId: number | null;
  date: string;
  totalAmount: string;
  lineCount: number;
  matchedCount: number;
  lines: BankStatementLineSummary[];
}

export interface ListBankStatementsOptions {
  companyId?: number;
  state?: string;
  limit?: number;
}

export class StatementNotFoundError extends Error {}
export class StatementNotDraftError extends Error {}

const DEFAULT_LOOKBACK_DAYS = 120;
const DEFAULT_FUTURE_DAYS = 0;
const DEFAULT_CANDIDATE_LIMIT = 50;

export function decimalToMinor(value: unknown): bigint {
  const text =
    value && typeof value === "object" && "decimal" in value
      ? String((value as { decimal: unknown }).decimal)
      : String(value ?? "0");
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Invalid decimal amount: ${text}`);
  const negative = match[1] === "-";
  const whole = BigInt(match[2]);
  const fraction = (match[3] ?? "").padEnd(2, "0").slice(0, 2);
  const minor = whole * 100n + BigInt(fraction);
  return negative ? -minor : minor;
}

export function formatMinor(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function chooseInvoice(
  amountMinor: bigint,
  description: string,
  candidates: InvoiceCandidate[],
  usedInvoiceIds: ReadonlySet<number> = new Set(),
): {
  candidate?: InvoiceCandidate;
  reason: "exact_amount" | "amount_and_reference" | "no_invoice" | "ambiguous";
  candidateIds: number[];
} {
  const target = amountMinor < 0n ? -amountMinor : amountMinor;
  const exact = candidates.filter(
    candidate =>
      candidate.amountToPayMinor === target &&
      candidate.amountToPayMinor > 0n &&
      !usedInvoiceIds.has(candidate.id),
  );
  if (exact.length === 0) {
    return { reason: "no_invoice", candidateIds: [] };
  }
  if (exact.length === 1) {
    return { candidate: exact[0], reason: "exact_amount", candidateIds: [exact[0].id] };
  }

  const haystack = normalizeReference(description);
  const referenced = exact.filter(candidate => {
    const needle = normalizeReference(candidate.number);
    return needle.length >= 4 && haystack.includes(needle);
  });
  if (referenced.length === 1) {
    return {
      candidate: referenced[0],
      reason: "amount_and_reference",
      candidateIds: [referenced[0].id],
    };
  }
  return { reason: "ambiguous", candidateIds: exact.map(candidate => candidate.id) };
}

export function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${date}`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function normalizeReference(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (Array.isArray(value) && value.length > 0) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) return idOf((value as { id: unknown }).id);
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
      const month = String(date.month).padStart(2, "0");
      const day = String(date.day).padStart(2, "0");
      return `${date.year}-${month}-${day}`;
    }
  }
  return "";
}

async function loadInvoiceCandidates(
  client: TrytonStatementRpc,
  params: {
    companyId: number;
    partyId: number;
    accountId: number;
    currencyId: number | null;
    lineDate: string;
    lookbackDays: number;
    futureDays: number;
    candidateLimit: number;
  },
): Promise<InvoiceCandidate[]> {
  const {
    companyId,
    partyId,
    accountId,
    currencyId,
    lineDate,
    lookbackDays,
    futureDays,
    candidateLimit,
  } = params;
  const minDate = shiftDate(lineDate, -lookbackDays);
  const maxDate = shiftDate(lineDate, futureDays);
  const domain: unknown[] = [
    ["company", "=", companyId],
    ["party", "=", partyId],
    ["account", "=", accountId],
    ["state", "=", "posted"],
    ["invoice_date", ">=", minDate],
    ["invoice_date", "<=", maxDate],
  ];
  if (currencyId) domain.push(["currency", "=", currencyId]);
  const invoiceIds = await client.search("account.invoice", domain, candidateLimit);
  const invoiceRows = invoiceIds.length
    ? await client.read("account.invoice", invoiceIds, [
        "id",
        "number",
        "party",
        "account",
        "currency",
        "state",
        "amount_to_pay",
        "invoice_date",
      ])
    : [];
  const candidates: InvoiceCandidate[] = [];
  for (const invoice of invoiceRows) {
    const invoiceId = idOf(invoice.id);
    const invoicePartyId = idOf(invoice.party);
    const invoiceAccountId = idOf(invoice.account);
    const invoiceCurrencyId = idOf(invoice.currency);
    const invoiceDate = dateOf(invoice.invoice_date);
    if (!invoiceId || String(invoice.state) !== "posted") continue;
    if (invoicePartyId !== partyId || invoiceAccountId !== accountId) continue;
    if (currencyId && invoiceCurrencyId !== currencyId) continue;
    if (!invoiceDate || invoiceDate < minDate || invoiceDate > maxDate) continue;
    let amountToPayMinor: bigint;
    try {
      amountToPayMinor = decimalToMinor(invoice.amount_to_pay);
    } catch {
      continue;
    }
    if (amountToPayMinor <= 0n) continue;
    candidates.push({
      id: invoiceId,
      number: String(invoice.number ?? ""),
      partyId: invoicePartyId,
      accountId: invoiceAccountId,
      currencyId: invoiceCurrencyId,
      amountToPayMinor,
      invoiceDate,
    });
  }
  return candidates;
}

function isMissingRecordError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /don't exist|doesn't exist|does not exist|trying to read record|not found/i.test(message);
}

async function readStatementOrThrow(
  client: TrytonStatementRpc,
  statementId: number,
): Promise<Record<string, unknown>> {
  try {
    const [statement] = await client.read("account.statement", [statementId], [
      "id",
      "name",
      "state",
      "company",
      "date",
      "lines",
    ]);
    if (!statement) throw new StatementNotFoundError(`Bank statement ${statementId} was not found`);
    return statement;
  } catch (error) {
    if (error instanceof StatementNotFoundError) throw error;
    if (isMissingRecordError(error)) {
      throw new StatementNotFoundError(`Bank statement ${statementId} was not found`);
    }
    throw error;
  }
}

export async function matchBankStatement(
  client: TrytonStatementRpc,
  statementId: number,
  options: BankMatchOptions = {},
): Promise<BankMatchResult> {  if (!Number.isSafeInteger(statementId) || statementId <= 0) {
    throw new Error("statementId must be a positive integer");
  }

  const statement = await readStatementOrThrow(client, statementId);
  if (String(statement.state) !== "draft") {
    throw new StatementNotDraftError(
      `Bank statement ${statementId} is ${String(statement.state)}; only draft statements can be matched`,
    );
  }

  const companyId = idOf(statement.company);
  if (!companyId) throw new Error(`Bank statement ${statementId} has no company`);

  const lineIds = Array.isArray(statement.lines)
    ? statement.lines.map(idOf).filter((id): id is number => id !== null)
    : [];
  if (lineIds.length === 0) {
    return {
      statementId,
      statementName: String(statement.name ?? ""),
      matched: [],
      unmatched: [],
      alreadyMatchedLineIds: [],
    };
  }

  const lines = await client.read("account.statement.line", lineIds, [
    "id",
    "number",
    "date",
    "amount",
    "party",
    "account",
    "currency",
    "description",
    "related_to",
  ]);

  const lookbackDays = options.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
  const futureDays = options.futureDays ?? DEFAULT_FUTURE_DAYS;
  const candidateLimit = options.candidateLimit ?? DEFAULT_CANDIDATE_LIMIT;
  const usedInvoiceIds = new Set<number>();
  const matched: MatchedStatementLine[] = [];
  const unmatched: UnmatchedStatementLine[] = [];
  const alreadyMatchedLineIds: number[] = [];

  for (const line of lines) {
    const lineId = idOf(line.id) ?? 0;
    const lineNumber = line.number === null || line.number === undefined ? null : String(line.number);
    const amountMinor = decimalToMinor(line.amount);
    const amount = formatMinor(amountMinor);

    if (line.related_to !== null && line.related_to !== undefined && String(line.related_to) !== "") {
      alreadyMatchedLineIds.push(lineId);
      continue;
    }

    const partyId = idOf(line.party);
    if (!partyId) {
      unmatched.push({
        lineId,
        lineNumber,
        amount,
        reason: "missing_party",
        candidateInvoiceIds: [],
      });
      continue;
    }
    const accountId = idOf(line.account);
    if (!accountId) {
      unmatched.push({
        lineId,
        lineNumber,
        amount,
        reason: "missing_account",
        candidateInvoiceIds: [],
      });
      continue;
    }
    if (amountMinor === 0n) {
      unmatched.push({
        lineId,
        lineNumber,
        amount,
        reason: "zero_amount",
        candidateInvoiceIds: [],
      });
      continue;
    }

    const lineDate = dateOf(line.date) || dateOf(statement.date);
    if (!lineDate) {
      unmatched.push({
        lineId,
        lineNumber,
        amount,
        reason: "no_invoice",
        candidateInvoiceIds: [],
      });
      continue;
    }

    const currencyId = idOf(line.currency);
    const candidates = await loadInvoiceCandidates(client, {
      companyId,
      partyId,
      accountId,
      currencyId,
      lineDate,
      lookbackDays,
      futureDays,
      candidateLimit,
    });

    const choice = chooseInvoice(
      amountMinor,
      String(line.description ?? ""),
      candidates,
      usedInvoiceIds,
    );
    if (!choice.candidate) {
      unmatched.push({
        lineId,
        lineNumber,
        amount,
        reason: choice.reason === "ambiguous" ? "ambiguous" : "no_invoice",
        candidateInvoiceIds: choice.candidateIds,
      });
      continue;
    }

    await client.write("account.statement.line", [lineId], {
      related_to: `account.invoice,${choice.candidate.id}`,
    });
    usedInvoiceIds.add(choice.candidate.id);
    matched.push({
      lineId,
      lineNumber,
      amount,
      invoiceId: choice.candidate.id,
      invoiceNumber: choice.candidate.number,
      reason: choice.reason as "exact_amount" | "amount_and_reference",
    });
  }

  return {
    statementId,
    statementName: String(statement.name ?? ""),
    matched,
    unmatched,
    alreadyMatchedLineIds,
  };
}

// ---------------------------------------------------------------------------
// Rule-window suggestions (advisory, never writes)
// ---------------------------------------------------------------------------

export type SuggestionRule =
  | "exact_amount"
  | "exact_amount_reference"
  | "reference_match"
  | "amount_tolerance"
  | "amount_tolerance_reference";

export interface SuggestionCandidate {
  invoiceId: number;
  invoiceNumber: string;
  invoiceDate: string;
  amountToPay: string;
  amountDifferenceMinor: string;
  daysOffset: number;
  rules: SuggestionRule[];
  score: number;
  confidence: "high" | "medium" | "low";
}

export interface SuggestCandidatesInput {
  amountMinor: bigint;
  description: string;
  lineDate: string;
  candidates: readonly InvoiceCandidate[];
  toleranceMinor?: bigint;
  limit?: number;
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function dayNumber(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = Date.UTC(year, month - 1, day);
  return Number.isFinite(parsed) ? Math.floor(parsed / 86_400_000) : null;
}

/**
 * Rank invoices for one statement line using amount, narration reference and date rules.
 * Exact amount is the strongest amount rule; an invoice number mentioned in the narration
 * is the strongest reference rule; a small amount tolerance surfaces near-matches for review.
 */
export function suggestInvoiceCandidates(input: SuggestCandidatesInput): SuggestionCandidate[] {
  const target = absBigInt(input.amountMinor);
  if (target === 0n) return [];
  const tolerance =
    input.toleranceMinor !== undefined && input.toleranceMinor >= 0n ? input.toleranceMinor : 0n;
  const narration = normalizeReference(input.description);
  const lineDay = dayNumber(input.lineDate);
  const limit = Math.max(1, Math.min(input.limit ?? 10, 50));
  const ranked: Array<{ candidate: SuggestionCandidate; absDiff: bigint }> = [];

  for (const candidate of input.candidates) {
    if (candidate.amountToPayMinor <= 0n) continue;
    const needle = normalizeReference(candidate.number);
    const referenceMatch = needle.length >= 4 && narration.includes(needle);
    const diff = candidate.amountToPayMinor - target;
    const absDiff = absBigInt(diff);
    const exact = diff === 0n;
    const withinTolerance = !exact && absDiff <= tolerance;
    if (!exact && !withinTolerance && !referenceMatch) continue;

    let rules: SuggestionRule[];
    let score: number;
    let confidence: SuggestionCandidate["confidence"];
    if (exact && referenceMatch) {
      rules = ["exact_amount_reference", "exact_amount", "reference_match"];
      score = 100;
      confidence = "high";
    } else if (exact) {
      rules = ["exact_amount"];
      score = 85;
      confidence = "high";
    } else if (referenceMatch && withinTolerance) {
      rules = ["amount_tolerance_reference", "reference_match", "amount_tolerance"];
      score = 88;
      confidence = "high";
    } else if (referenceMatch) {
      rules = ["reference_match"];
      score = 72;
      confidence = "medium";
    } else {
      rules = ["amount_tolerance"];
      score = 55;
      confidence = "low";
    }
    const invoiceDay = dayNumber(candidate.invoiceDate);
    const daysOffset = lineDay !== null && invoiceDay !== null ? invoiceDay - lineDay : 0;
    ranked.push({
      absDiff,
      candidate: {
        invoiceId: candidate.id,
        invoiceNumber: candidate.number,
        invoiceDate: candidate.invoiceDate,
        amountToPay: formatMinor(candidate.amountToPayMinor),
        amountDifferenceMinor: formatMinor(diff),
        daysOffset,
        rules,
        score,
        confidence,
      },
    });
  }

  ranked.sort((left, right) => {
    if (right.candidate.score !== left.candidate.score) {
      return right.candidate.score - left.candidate.score;
    }
    if (left.absDiff !== right.absDiff) return left.absDiff < right.absDiff ? -1 : 1;
    const leftDays = Math.abs(left.candidate.daysOffset);
    const rightDays = Math.abs(right.candidate.daysOffset);
    if (leftDays !== rightDays) return leftDays - rightDays;
    return left.candidate.invoiceId - right.candidate.invoiceId;
  });
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

export interface BankLineSuggestion {
  lineId: number;
  lineNumber: string | null;
  date: string;
  description: string;
  amount: string;
  reason: null | "already_matched" | "missing_party" | "missing_account" | "zero_amount" | "missing_date";
  suggestions: SuggestionCandidate[];
}

export interface BankStatementSuggestions {
  statementId: number;
  statementName: string;
  lookbackDays: number;
  futureDays: number;
  toleranceMinor: string;
  lines: BankLineSuggestion[];
}

export interface BankSuggestionOptions {
  lookbackDays?: number;
  futureDays?: number;
  toleranceMinor?: bigint;
  candidateLimit?: number;
}

export async function suggestBankStatementMatches(
  client: TrytonStatementRpc,
  statementId: number,
  options: BankSuggestionOptions = {},
): Promise<BankStatementSuggestions> {
  if (!Number.isSafeInteger(statementId) || statementId <= 0) {
    throw new Error("statementId must be a positive integer");
  }
  const statement = await readStatementOrThrow(client, statementId);
  if (String(statement.state) !== "draft") {
    throw new StatementNotDraftError(
      `Bank statement ${statementId} is ${String(statement.state)}; suggestions are available only for draft statements`,
    );
  }
  const lookbackDays = options.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
  const futureDays = options.futureDays ?? DEFAULT_FUTURE_DAYS;
  const toleranceMinor =
    options.toleranceMinor !== undefined && options.toleranceMinor >= 0n ? options.toleranceMinor : 0n;
  const candidateLimit = options.candidateLimit ?? DEFAULT_CANDIDATE_LIMIT;
  const companyId = idOf(statement.company);
  const base = {
    statementId,
    statementName: String(statement.name ?? ""),
    lookbackDays,
    futureDays,
    toleranceMinor: formatMinor(toleranceMinor),
  };
  if (!companyId) throw new Error(`Bank statement ${statementId} has no company`);
  const lineIds = Array.isArray(statement.lines)
    ? statement.lines.map(idOf).filter((id): id is number => id !== null)
    : [];
  if (lineIds.length === 0) return { ...base, lines: [] };
  const lines = await client.read("account.statement.line", lineIds, [
    "id",
    "number",
    "date",
    "amount",
    "party",
    "account",
    "currency",
    "description",
    "related_to",
  ]);
  const results: BankLineSuggestion[] = [];
  for (const line of lines) {
    const lineId = idOf(line.id) ?? 0;
    const lineNumber = line.number === null || line.number === undefined ? null : String(line.number);
    const amountMinor = decimalToMinor(line.amount);
    const description = String(line.description ?? "");
    const lineDate = dateOf(line.date) || dateOf(statement.date);
    const entry: BankLineSuggestion = {
      lineId,
      lineNumber,
      date: lineDate,
      description,
      amount: formatMinor(amountMinor),
      reason: null,
      suggestions: [],
    };
    if (line.related_to !== null && line.related_to !== undefined && String(line.related_to) !== "") {
      results.push({ ...entry, reason: "already_matched" });
      continue;
    }
    const partyId = idOf(line.party);
    if (!partyId) {
      results.push({ ...entry, reason: "missing_party" });
      continue;
    }
    const accountId = idOf(line.account);
    if (!accountId) {
      results.push({ ...entry, reason: "missing_account" });
      continue;
    }
    if (amountMinor === 0n) {
      results.push({ ...entry, reason: "zero_amount" });
      continue;
    }
    if (!lineDate) {
      results.push({ ...entry, reason: "missing_date" });
      continue;
    }
    const candidates = await loadInvoiceCandidates(client, {
      companyId,
      partyId,
      accountId,
      currencyId: idOf(line.currency),
      lineDate,
      lookbackDays,
      futureDays,
      candidateLimit,
    });
    entry.suggestions = suggestInvoiceCandidates({
      amountMinor,
      description,
      lineDate,
      candidates,
      toleranceMinor,
      limit: 10,
    });
    results.push(entry);
  }
  return { ...base, lines: results };
}

export class StatementLineMatchError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface BankLineMatchResult {
  statementId: number;
  statementName: string;
  lineId: number;
  lineNumber: string | null;
  invoiceId: number;
  invoiceNumber: string;
  amount: string;
  reason: "manual_match";
}

/**
 * Accept a suggested/manual invoice for one draft statement line by writing `related_to`.
 * The invoice must be posted and belong to the same company, party, account and currency.
 */
export async function matchBankStatementLine(
  client: TrytonStatementRpc,
  statementId: number,
  lineId: number,
  invoiceId: number,
): Promise<BankLineMatchResult> {
  if (!Number.isSafeInteger(statementId) || statementId <= 0) {
    throw new StatementLineMatchError("invalid-statement", 400, "statementId must be a positive integer");
  }
  if (!Number.isSafeInteger(lineId) || lineId <= 0) {
    throw new StatementLineMatchError("invalid-line", 400, "line_id must be a positive integer");
  }
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
    throw new StatementLineMatchError("invalid-invoice", 400, "invoice_id must be a positive integer");
  }
  const statement = await readStatementOrThrow(client, statementId);
  if (String(statement.state) !== "draft") {
    throw new StatementNotDraftError(
      `Bank statement ${statementId} is ${String(statement.state)}; only draft statements can be matched`,
    );
  }
  const companyId = idOf(statement.company);
  const lineIds = Array.isArray(statement.lines)
    ? statement.lines.map(idOf).filter((id): id is number => id !== null)
    : [];
  if (!lineIds.includes(lineId)) {
    throw new StatementLineMatchError(
      "line-not-found",
      404,
      `Statement line ${lineId} is not part of statement ${statementId}`,
    );
  }
  const [line] = await client.read("account.statement.line", [lineId], [
    "id",
    "number",
    "date",
    "amount",
    "party",
    "account",
    "currency",
    "description",
    "related_to",
  ]);
  if (!line) {
    throw new StatementLineMatchError("line-not-found", 404, `Statement line ${lineId} was not found`);
  }
  if (line.related_to !== null && line.related_to !== undefined && String(line.related_to) !== "") {
    throw new StatementLineMatchError(
      "line-already-matched",
      409,
      `Statement line ${lineId} is already related to ${String(line.related_to)}`,
    );
  }
  let invoice: Record<string, unknown> | undefined;
  try {
    [invoice] = await client.read("account.invoice", [invoiceId], [
      "id",
      "number",
      "party",
      "account",
      "currency",
      "state",
      "amount_to_pay",
      "invoice_date",
      "company",
    ]);
  } catch (error) {
    if (isMissingRecordError(error)) {
      throw new StatementLineMatchError("invoice-not-found", 404, `Invoice ${invoiceId} was not found`);
    }
    throw error;
  }
  if (!invoice) {
    throw new StatementLineMatchError("invoice-not-found", 404, `Invoice ${invoiceId} was not found`);
  }
  if (String(invoice.state) !== "posted") {
    throw new StatementLineMatchError(
      "invoice-not-posted",
      409,
      `Invoice ${invoiceId} is ${String(invoice.state)}; only posted invoices can be matched`,
    );
  }
  const invoiceCompanyId = idOf(invoice.company);
  if (invoiceCompanyId !== null && companyId !== null && invoiceCompanyId !== companyId) {
    throw new StatementLineMatchError(
      "invoice-company-mismatch",
      422,
      "The invoice belongs to a different company than the bank statement.",
    );
  }
  if (idOf(invoice.party) !== idOf(line.party)) {
    throw new StatementLineMatchError(
      "invoice-party-mismatch",
      422,
      "The invoice party does not match the statement line party.",
    );
  }
  if (idOf(invoice.account) !== idOf(line.account)) {
    throw new StatementLineMatchError(
      "invoice-account-mismatch",
      422,
      "The invoice account does not match the statement line account.",
    );
  }
  const lineCurrencyId = idOf(line.currency);
  if (lineCurrencyId && idOf(invoice.currency) !== lineCurrencyId) {
    throw new StatementLineMatchError(
      "invoice-currency-mismatch",
      422,
      "The invoice currency does not match the statement line currency.",
    );
  }
  let amountToPayMinor: bigint;
  try {
    amountToPayMinor = decimalToMinor(invoice.amount_to_pay);
  } catch {
    amountToPayMinor = 0n;
  }
  if (amountToPayMinor <= 0n) {
    throw new StatementLineMatchError(
      "invoice-settled",
      409,
      "The invoice has no outstanding amount to pay.",
    );
  }
  await client.write("account.statement.line", [lineId], {
    related_to: `account.invoice,${invoiceId}`,
  });
  return {
    statementId,
    statementName: String(statement.name ?? ""),
    lineId,
    lineNumber: line.number === null || line.number === undefined ? null : String(line.number),
    invoiceId,
    invoiceNumber: String(invoice.number ?? `#${invoiceId}`),
    amount: formatMinor(decimalToMinor(line.amount)),
    reason: "manual_match",
  };
}

export async function listBankStatements(
  client: TrytonStatementRpc,
  options: ListBankStatementsOptions = {},
): Promise<BankStatementSummary[]> {
  const domain: unknown[] = [];
  if (options.companyId) domain.push(["company", "=", options.companyId]);
  if (options.state) domain.push(["state", "=", options.state]);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const statementIds = await client.search("account.statement", domain, limit);
  if (!statementIds.length) return [];

  const statements = await client.read("account.statement", statementIds, [
    "id",
    "name",
    "state",
    "company",
    "date",
    "total_amount",
    "lines",
  ]);
  const lineIds = statements.flatMap(statement =>
    Array.isArray(statement.lines)
      ? statement.lines.map(idOf).filter((id): id is number => id !== null)
      : [],
  );
  const lines = lineIds.length
    ? await client.read("account.statement.line", lineIds, [
        "id",
        "number",
        "date",
        "amount",
        "description",
        "party",
        "account",
        "related_to",
      ])
    : [];

  const partyIds = [
    ...new Set(
      lines.map(line => idOf(line.party)).filter((id): id is number => id !== null),
    ),
  ];
  const parties = partyIds.length
    ? await client.read("party.party", partyIds, ["id", "name"])
    : [];
  const partyNames = new Map(parties.map(party => [Number(party.id), String(party.name ?? "")]));

  const accountIds = [
    ...new Set(
      lines.map(line => idOf(line.account)).filter((id): id is number => id !== null),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code"])
    : [];
  const accountCodes = new Map(
    accounts.map(account => [Number(account.id), String(account.code ?? "")]),
  );
  const lineById = new Map(lines.map(line => [Number(line.id), line]));

  return statements
    .slice()
    .sort((left, right) => Number(right.id) - Number(left.id))
    .map(statement => {
      const statementLines = (Array.isArray(statement.lines) ? statement.lines : [])
        .map(idOf)
        .filter((id): id is number => id !== null)
        .map(id => lineById.get(id))
        .filter((line): line is Record<string, unknown> => line !== undefined)
        .map(line => {
          const relatedTo =
            line.related_to === null || line.related_to === undefined
              ? null
              : String(line.related_to);
          return {
            id: Number(line.id),
            number: line.number === null || line.number === undefined ? null : String(line.number),
            date: dateOf(line.date),
            amount: formatMinor(decimalToMinor(line.amount)),
            description: String(line.description ?? ""),
            partyId: idOf(line.party),
            partyName: partyNames.get(idOf(line.party) ?? 0) ?? "",
            accountId: idOf(line.account),
            accountCode: accountCodes.get(idOf(line.account) ?? 0) ?? "",
            matched: relatedTo !== null && relatedTo !== "",
            relatedTo,
          };
        });
      return {
        id: Number(statement.id),
        name: String(statement.name ?? ""),
        state: String(statement.state ?? ""),
        companyId: idOf(statement.company),
        date: dateOf(statement.date),
        totalAmount: formatMinor(decimalToMinor(statement.total_amount)),
        lineCount: statementLines.length,
        matchedCount: statementLines.filter(line => line.matched).length,
        lines: statementLines,
      };
    });
}
