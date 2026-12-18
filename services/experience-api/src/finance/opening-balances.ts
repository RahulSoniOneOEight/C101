/**
 * Opening stock (Phase 0.2) and opening trial balance (Phase 0.5) CSV parsing / validation.
 *
 * Pure helpers used by the Opening balances wizard previews. Nothing here writes to the
 * database or Tryton: commits go through the existing stock-count request workflow
 * (Inventory requests → approve → post) and the journal voucher maker-checker workflow.
 */

export interface OpeningStockRow {
  rowNumber: number;
  sku: string;
  countedQty: number;
  companyName: string;
  locationId: number | null;
  sellerId: string | null;
}

export interface OpeningStockPreview {
  rows: OpeningStockRow[];
  errors: string[];
  totals: {
    rowCount: number;
    totalQuantity: number;
    byCompany: Record<string, number>;
  };
}

export interface OpeningTrialBalanceLine {
  rowNumber: number;
  account: string;
  party: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
}

export interface OpeningTrialBalancePreview {
  lines: OpeningTrialBalanceLine[];
  errors: string[];
  totals: {
    lineCount: number;
    debitMinor: number;
    creditMinor: number;
    differenceMinor: number;
    balanced: boolean;
  };
}

export interface OpeningJournalBuildResult {
  ok: boolean;
  payload?: Record<string, unknown>;
  errors: string[];
}

const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,79}$/;
const ACCOUNT_PATTERN = /^[0-9A-Za-z._-]{2,20}$/;
const DEFAULT_STOCK_COMPANY = "BazarBee Trading";

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseDelimitedRows(text: string, delimiter: string): string[][] {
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
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  return firstLine.includes(";") ? ";" : firstLine.includes("\t") ? "\t" : ",";
}

function selectColumn(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const index = headers.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
}

/** Parse a rupees amount (optional commas / INR / ₹) into paise; blank returns null. */
function parseRupeeCell(value: string): { minor: number | null; provided: boolean } {
  let text = String(value ?? "").trim();
  if (!text) return { minor: 0, provided: false };
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/[₹,\s]/g, "").replace(/INR/gi, "");
  if (text.startsWith("-")) {
    negative = true;
    text = text.slice(1);
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return { minor: null, provided: true };
  const minor = Math.round(Number(text) * 100);
  if (!Number.isSafeInteger(minor)) return { minor: null, provided: true };
  return { minor: negative ? -minor : minor, provided: true };
}

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function splitCsv(content: string): { rows: string[][]; delimiter: string } | { rows: []; delimiter: string } {
  const text = content.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  return { rows: parseDelimitedRows(text, delimiter), delimiter };
}

export function parseOpeningStockCsv(
  content: string,
  options: { defaultCompanyName?: string } = {},
): OpeningStockPreview {
  const rows: OpeningStockRow[] = [];
  const errors: string[] = [];
  const { rows: rawRows } = splitCsv(String(content ?? ""));
  if (rawRows.length < 2) {
    return {
      rows,
      errors: ["CSV has no data rows (expected a header row and at least one SKU row)."],
      totals: { rowCount: 0, totalQuantity: 0, byCompany: {} },
    };
  }
  const headers = rawRows[0].map(normalizeHeader);
  const skuCol = selectColumn(headers, ["sku", "skucode", "productsku", "product"]);
  const qtyCol = selectColumn(headers, [
    "countedqty",
    "countedquantity",
    "qty",
    "quantity",
    "count",
    "openingqty",
  ]);
  const companyCol = selectColumn(headers, ["companyname", "company"]);
  const locationCol = selectColumn(headers, ["locationid", "location"]);
  const sellerCol = selectColumn(headers, ["sellerid", "seller"]);
  if (skuCol < 0) errors.push("CSV is missing a sku column.");
  if (qtyCol < 0) errors.push("CSV is missing a counted_qty (or qty) column.");
  if (errors.length) {
    return { rows, errors, totals: { rowCount: 0, totalQuantity: 0, byCompany: {} } };
  }
  const defaultCompany = String(options.defaultCompanyName ?? "").trim() || DEFAULT_STOCK_COMPANY;
  const seen = new Map<string, number>();
  const byCompany: Record<string, number> = {};
  let totalQuantity = 0;
  for (let index = 1; index < rawRows.length; index += 1) {
    const cells = rawRows[index];
    const rowNumber = index + 1;
    if (rows.length >= 1000) {
      errors.push("Opening stock CSV is limited to 1000 SKU rows.");
      break;
    }
    const sku = String(cells[skuCol] ?? "").trim();
    if (!SKU_PATTERN.test(sku)) {
      errors.push(`Row ${rowNumber}: sku "${sku}" is not a valid SKU code.`);
      continue;
    }
    const qtyRaw = String(cells[qtyCol] ?? "").trim();
    if (!/^\d+$/.test(qtyRaw)) {
      errors.push(`Row ${rowNumber} (${sku}): counted_qty must be a non-negative integer.`);
      continue;
    }
    const countedQty = Number(qtyRaw);
    if (!Number.isSafeInteger(countedQty) || countedQty < 0) {
      errors.push(`Row ${rowNumber} (${sku}): counted_qty must be a non-negative integer.`);
      continue;
    }
    const companyFromCsv = companyCol >= 0 ? String(cells[companyCol] ?? "").trim() : "";
    const companyName = companyFromCsv || defaultCompany;
    let locationId: number | null = null;
    const locationRaw = locationCol >= 0 ? String(cells[locationCol] ?? "").trim() : "";
    if (locationRaw) {
      if (!/^\d+$/.test(locationRaw) || Number(locationRaw) <= 0) {
        errors.push(`Row ${rowNumber} (${sku}): location_id must be a positive integer.`);
        continue;
      }
      locationId = Number(locationRaw);
    }
    const sellerId = sellerCol >= 0 ? String(cells[sellerCol] ?? "").trim() || null : null;
    const key = `${sku.toUpperCase()}|${companyName.toLowerCase()}|${locationId ?? "default"}`;
    const previous = seen.get(key);
    if (previous !== undefined) {
      errors.push(
        `Row ${rowNumber} (${sku}): duplicate opening stock row for the same company/location (first at row ${previous}).`,
      );
      continue;
    }
    seen.set(key, rowNumber);
    rows.push({ rowNumber, sku, countedQty, companyName, locationId, sellerId });
    totalQuantity += countedQty;
    byCompany[companyName] = (byCompany[companyName] ?? 0) + countedQty;
  }
  if (rows.length === 0 && errors.length === 0) errors.push("CSV has no opening stock rows.");
  return {
    rows,
    errors,
    totals: { rowCount: rows.length, totalQuantity, byCompany },
  };
}

export function parseOpeningTrialBalanceCsv(content: string): OpeningTrialBalancePreview {
  const lines: OpeningTrialBalanceLine[] = [];
  const errors: string[] = [];
  const { rows: rawRows } = splitCsv(String(content ?? ""));
  if (rawRows.length < 2) {
    return {
      lines,
      errors: ["CSV has no data rows (expected a header row and at least one account row)."],
      totals: { lineCount: 0, debitMinor: 0, creditMinor: 0, differenceMinor: 0, balanced: false },
    };
  }
  const headers = rawRows[0].map(normalizeHeader);
  const accountCol = selectColumn(headers, ["account", "accountcode", "code", "ledger", "ledgeraccount"]);
  const descriptionCol = selectColumn(headers, ["description", "narration", "name", "particulars"]);
  const partyCol = selectColumn(headers, ["party", "partycode"]);
  const debitCol = selectColumn(headers, ["debit", "debitamount", "dr", "debitinr"]);
  const creditCol = selectColumn(headers, ["credit", "creditamount", "cr", "creditinr"]);
  if (accountCol < 0) errors.push("CSV is missing an account column.");
  if (debitCol < 0 && creditCol < 0) {
    errors.push("CSV needs a debit column, a credit column, or both.");
  }
  if (errors.length) {
    return {
      lines,
      errors,
      totals: { lineCount: 0, debitMinor: 0, creditMinor: 0, differenceMinor: 0, balanced: false },
    };
  }
  const seen = new Set<string>();
  let debitMinorTotal = 0;
  let creditMinorTotal = 0;
  for (let index = 1; index < rawRows.length; index += 1) {
    const cells = rawRows[index];
    const rowNumber = index + 1;
    if (lines.length >= 500) {
      errors.push("Opening trial balance CSV is limited to 500 lines.");
      break;
    }
    const account = String(cells[accountCol] ?? "").trim();
    if (!ACCOUNT_PATTERN.test(account)) {
      errors.push(`Row ${rowNumber}: account "${account}" is not a valid account code.`);
      continue;
    }
    const debit = debitCol >= 0 ? parseRupeeCell(cells[debitCol]) : { minor: 0, provided: false };
    const credit = creditCol >= 0 ? parseRupeeCell(cells[creditCol]) : { minor: 0, provided: false };
    if (debit.minor === null || debit.minor < 0) {
      errors.push(`Row ${rowNumber} (${account}): debit must be a non-negative amount with at most 2 decimals.`);
      continue;
    }
    if (credit.minor === null || credit.minor < 0) {
      errors.push(`Row ${rowNumber} (${account}): credit must be a non-negative amount with at most 2 decimals.`);
      continue;
    }
    const debitMinor = debit.minor;
    const creditMinor = credit.minor;
    if ((debitMinor > 0) === (creditMinor > 0)) {
      errors.push(`Row ${rowNumber} (${account}): enter exactly one of debit or credit (non-zero).`);
      continue;
    }
    const description =
      descriptionCol >= 0 ? String(cells[descriptionCol] ?? "").trim() || null : null;
    const party = partyCol >= 0 ? String(cells[partyCol] ?? "").trim() || null : null;
    const key = `${account.toUpperCase()}|${party ?? ""}`;
    if (seen.has(key)) {
      errors.push(`Row ${rowNumber} (${account}): duplicate opening balance row for this account/party.`);
      continue;
    }
    seen.add(key);
    lines.push({ rowNumber, account, party, description, debitMinor, creditMinor });
    debitMinorTotal += debitMinor;
    creditMinorTotal += creditMinor;
  }
  if (lines.length === 0 && errors.length === 0) errors.push("CSV has no opening balance rows.");
  const balanced = lines.length > 0 && debitMinorTotal === creditMinorTotal && debitMinorTotal > 0;
  return {
    lines,
    errors,
    totals: {
      lineCount: lines.length,
      debitMinor: debitMinorTotal,
      creditMinor: creditMinorTotal,
      differenceMinor: debitMinorTotal - creditMinorTotal,
      balanced,
    },
  };
}

/** Validate the wizard header fields and build the journal voucher request payload. */
export function buildOpeningJournalPayload(input: {
  company?: unknown;
  journal?: unknown;
  date?: unknown;
  description?: unknown;
  lines: readonly OpeningTrialBalanceLine[];
}): OpeningJournalBuildResult {
  const errors: string[] = [];
  const company = typeof input.company === "string" ? input.company.trim() : "";
  const journal = typeof input.journal === "string" ? input.journal.trim() : "";
  const date = typeof input.date === "string" ? input.date.trim() : "";
  const descriptionRaw = typeof input.description === "string" ? input.description.trim() : "";
  if (!company) errors.push("company is required.");
  if (!journal) errors.push("journal is required (for example MISC).");
  if (!validIsoDate(date)) errors.push("date must be a valid YYYY-MM-DD date.");
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length < 2) errors.push("At least two opening balance lines are required.");
  let debitTotal = 0;
  let creditTotal = 0;
  for (const line of lines) {
    if (!ACCOUNT_PATTERN.test(line.account)) {
      errors.push(`Line ${line.rowNumber}: account "${line.account}" is not a valid account code.`);
    }
    if (!Number.isSafeInteger(line.debitMinor) || !Number.isSafeInteger(line.creditMinor) || line.debitMinor < 0 || line.creditMinor < 0) {
      errors.push(`Line ${line.rowNumber} (${line.account}): amounts must be non-negative integer minor units.`);
      continue;
    }
    if ((line.debitMinor > 0) === (line.creditMinor > 0)) {
      errors.push(`Line ${line.rowNumber} (${line.account}): set exactly one of debit or credit.`);
    }
    debitTotal += line.debitMinor;
    creditTotal += line.creditMinor;
  }
  if (lines.length >= 2 && debitTotal !== creditTotal) {
    errors.push(
      `Opening trial balance is not balanced: debit ${debitTotal} != credit ${creditTotal} (minor units).`,
    );
  }
  if (lines.length >= 2 && debitTotal === 0) {
    errors.push("Opening trial balance total must be greater than zero.");
  }
  if (errors.length) return { ok: false, errors };
  const description = descriptionRaw || `Opening balances as of ${date}`;
  if (description.length > 300) {
    return { ok: false, errors: ["description must be at most 300 characters."] };
  }
  const payload = {
    kind: "journal",
    company,
    journal,
    date,
    description,
    lines: lines.map((line) => ({
      account: line.account,
      ...(line.party ? { party: line.party } : {}),
      ...(line.debitMinor > 0 ? { debit_minor: line.debitMinor } : { credit_minor: line.creditMinor }),
      ...(line.description ? { description: line.description } : {}),
    })),
  };
  return { ok: true, payload, errors: [] };
}
