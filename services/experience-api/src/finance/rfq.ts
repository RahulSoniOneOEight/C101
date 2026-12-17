/**
 * Phase 3.4 — RFQ → supplier quotation comparison → award-to-PO.
 *
 * Pure logic: RFQ/quote validation (prices in decimal strings, totals in integer paise),
 * comparison (total ranking, per-line best price, expiry handling, savings vs target) and
 * award selection. Creating the actual Tryton purchase orders happens in the API layer.
 */

export interface RfqLine {
  lineNo: number;
  sku: string;
  quantity: number;
  targetUnitPrice: string | null;
  targetUnitPriceMinor: number | null;
}

export interface RfqDraft {
  title: string;
  notes: string | null;
  requiredBy: string | null;
  lines: RfqLine[];
}

export interface RfqQuoteLine {
  sku: string;
  quantity: number;
  unitPrice: string;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface RfqQuoteDraft {
  supplierCode: string;
  supplierName: string | null;
  leadTimeDays: number | null;
  validUntil: string | null;
  notes: string | null;
  lines: RfqQuoteLine[];
  totalMinor: number;
}

export interface RfqQuoteView extends RfqQuoteDraft {
  id: string;
  rfqId?: string;
  createdAt?: string | null;
}

export type RfqResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const PRICE_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,79}$/;
const SUPPLIER_PATTERN = /^[A-Za-z0-9._/-]{2,60}$/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validDate(value: unknown): string | null {
  const date = text(value);
  if (!DATE_PATTERN.test(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Parse a positive decimal price ("105.50") into integer paise. Returns null if invalid. */
export function priceToMinor(value: unknown): number | null {
  const price = text(value);
  if (!PRICE_PATTERN.test(price)) return null;
  const [whole, fraction = ""] = price.split(".");
  const minor = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

export function validateRfqInput(input: unknown): RfqResult<RfqDraft> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const title = text(raw.title) || "Request for quotation";
  if (title.length > 160) errors.push("title must be at most 160 characters.");
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 1000) errors.push("notes must be at most 1000 characters.");
  let requiredBy: string | null = null;
  if (raw.required_by !== undefined && raw.required_by !== null && text(raw.required_by)) {
    requiredBy = validDate(raw.required_by);
    if (!requiredBy) errors.push("required_by must be a valid YYYY-MM-DD date.");
  }
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];
  if (!rawLines.length) errors.push("At least one RFQ line is required.");
  const seen = new Set<string>();
  const lines: RfqLine[] = [];
  rawLines.forEach((rawLine, index) => {
    const label = `Line ${index + 1}`;
    if (!rawLine || typeof rawLine !== "object") {
      errors.push(`${label}: must be an object.`);
      return;
    }
    const sku = text(rawLine.sku);
    if (!SKU_PATTERN.test(sku)) {
      errors.push(`${label}: sku is required (valid SKU code).`);
      return;
    }
    const upper = sku.toUpperCase();
    if (seen.has(upper)) {
      errors.push(`${label}: duplicate SKU ${sku}.`);
      return;
    }
    seen.add(upper);
    const quantityRaw = rawLine.quantity;
    const quantity = typeof quantityRaw === "number" ? quantityRaw : Number(quantityRaw);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      errors.push(`${label} (${sku}): quantity must be a positive integer.`);
      return;
    }
    let targetUnitPrice: string | null = null;
    let targetUnitPriceMinor: number | null = null;
    const targetRaw = rawLine.target_unit_price;
    if (targetRaw !== undefined && targetRaw !== null && targetRaw !== "") {
      const target = text(targetRaw);
      const targetMinor = priceToMinor(target);
      if (targetMinor === null) {
        errors.push(`${label} (${sku}): target_unit_price must be a positive price with at most two decimals.`);
      } else {
        targetUnitPrice = target;
        targetUnitPriceMinor = targetMinor;
      }
    }
    lines.push({
      lineNo: lines.length + 1,
      sku,
      quantity,
      targetUnitPrice,
      targetUnitPriceMinor,
    });
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { title, notes, requiredBy, lines } };
}

export function validateQuoteInput(input: unknown, rfqLines: readonly RfqLine[]): RfqResult<RfqQuoteDraft> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const supplierCode = text(raw.supplier_code);
  if (!SUPPLIER_PATTERN.test(supplierCode)) {
    errors.push("supplier_code is required (valid supplier code).");
  }
  const supplierName = text(raw.supplier_name) || null;
  let leadTimeDays: number | null = null;
  if (raw.lead_time_days !== undefined && raw.lead_time_days !== null && raw.lead_time_days !== "") {
    const lead = Number(raw.lead_time_days);
    if (!Number.isInteger(lead) || lead < 0 || lead > 365) {
      errors.push("lead_time_days must be an integer between 0 and 365.");
    } else {
      leadTimeDays = lead;
    }
  }
  let validUntil: string | null = null;
  if (raw.valid_until !== undefined && raw.valid_until !== null && text(raw.valid_until)) {
    validUntil = validDate(raw.valid_until);
    if (!validUntil) errors.push("valid_until must be a valid YYYY-MM-DD date.");
  }
  const notes = text(raw.notes) || null;
  if (notes && notes.length > 1000) errors.push("notes must be at most 1000 characters.");

  const rfqBySku = new Map(rfqLines.map((line) => [line.sku.toUpperCase(), line]));
  const rawLines = Array.isArray(raw.lines) ? (raw.lines as Array<Record<string, unknown>>) : [];
  if (!rawLines.length) errors.push("Quote lines are required.");
  const quotedSkus = new Set<string>();
  const lines: RfqQuoteLine[] = [];
  rawLines.forEach((rawLine, index) => {
    const label = `Line ${index + 1}`;
    if (!rawLine || typeof rawLine !== "object") {
      errors.push(`${label}: must be an object.`);
      return;
    }
    const sku = text(rawLine.sku);
    const rfqLine = rfqBySku.get(sku.toUpperCase());
    if (!rfqLine) {
      errors.push(`${label}: SKU ${sku || "(empty)"} is not part of this RFQ.`);
      return;
    }
    if (quotedSkus.has(sku.toUpperCase())) {
      errors.push(`${label}: duplicate quote line for ${sku}.`);
      return;
    }
    quotedSkus.add(sku.toUpperCase());
    const unitPrice = text(rawLine.unit_price);
    const unitPriceMinor = priceToMinor(unitPrice);
    if (unitPriceMinor === null) {
      errors.push(`${label} (${sku}): unit_price must be a positive price with at most two decimals.`);
      return;
    }
    lines.push({
      sku: rfqLine.sku,
      quantity: rfqLine.quantity,
      unitPrice,
      unitPriceMinor,
      lineTotalMinor: rfqLine.quantity * unitPriceMinor,
    });
  });
  for (const rfqLine of rfqLines) {
    if (!quotedSkus.has(rfqLine.sku.toUpperCase())) {
      errors.push(`Missing quote line for SKU ${rfqLine.sku}.`);
    }
  }
  if (errors.length) return { ok: false, errors };
  lines.sort((a, b) => {
    const aLine = rfqLines.find((line) => line.sku.toUpperCase() === a.sku.toUpperCase());
    const bLine = rfqLines.find((line) => line.sku.toUpperCase() === b.sku.toUpperCase());
    return (aLine?.lineNo ?? 0) - (bLine?.lineNo ?? 0);
  });
  const totalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  return {
    ok: true,
    value: {
      supplierCode,
      supplierName,
      leadTimeDays,
      validUntil,
      notes,
      lines,
      totalMinor,
    },
  };
}

export function isQuoteExpired(validUntil: string | null | undefined, asOf: string): boolean {
  return Boolean(validUntil) && String(validUntil) < asOf;
}

export interface QuoteComparisonRow {
  quoteId: string;
  supplierCode: string;
  supplierName: string | null;
  totalMinor: number;
  leadTimeDays: number | null;
  validUntil: string | null;
  expired: boolean;
  rank: number;
  isLowestTotal: boolean;
  isRecommended: boolean;
  varianceToBestMinor: number;
  savingsVsTargetMinor: number | null;
  linePrices: Array<{
    sku: string;
    unitPrice: string;
    unitPriceMinor: number;
    lineTotalMinor: number;
    lowestForLine: boolean;
  }>;
}

export interface LineBest {
  sku: string;
  quantity: number;
  lowestUnitPrice: string;
  lowestUnitPriceMinor: number;
  quoteIds: string[];
  supplierCodes: string[];
  targetUnitPriceMinor: number | null;
}

export interface RfqComparison {
  asOf: string;
  quoteCount: number;
  validQuoteCount: number;
  targetTotalMinor: number | null;
  quotes: QuoteComparisonRow[];
  lineBest: LineBest[];
  bestTotalQuoteId: string | null;
  recommendedQuoteId: string | null;
  recommendedSupplierCode: string | null;
  recommendedTotalMinor: number | null;
  bestSavingsVsTargetMinor: number | null;
  expiredQuoteIds: string[];
}

function minorToPrice(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Compare all quotes for an RFQ. Ranking is by total (ascending), then lead time, then
 * supplier code. Expired quotes remain visible and ranked but are not recommended; if every
 * quote is expired the cheapest quote is still shown as the fallback recommendation.
 */
export function compareQuotes(
  rfq: { lines: readonly RfqLine[] },
  quotes: readonly RfqQuoteView[],
  options: { asOf?: string } = {},
): RfqComparison {
  const asOf = validDate(options.asOf) ?? new Date().toISOString().slice(0, 10);
  const rows = quotes.map((quote) => ({
    quote,
    expired: isQuoteExpired(quote.validUntil, asOf),
  }));
  const sortedAll = [...rows].sort(
    (a, b) =>
      a.quote.totalMinor - b.quote.totalMinor ||
      (a.quote.leadTimeDays ?? Number.MAX_SAFE_INTEGER) -
        (b.quote.leadTimeDays ?? Number.MAX_SAFE_INTEGER) ||
      a.quote.supplierCode.localeCompare(b.quote.supplierCode),
  );
  const validRows = sortedAll.filter((row) => !row.expired);
  const pool = validRows.length ? validRows : sortedAll;
  const recommended = pool[0] ?? null;
  const bestTotalQuoteId = recommended?.quote.id ?? null;
  const lowestOverallId = sortedAll[0]?.quote.id ?? null;

  const targetComplete =
    rfq.lines.length > 0 && rfq.lines.every((line) => line.targetUnitPriceMinor !== null);
  const targetTotalMinor = targetComplete
    ? rfq.lines.reduce(
        (sum, line) => sum + line.quantity * (line.targetUnitPriceMinor ?? 0),
        0,
      )
    : null;

  // Best price per RFQ line among valid quotes (falls back to all quotes if all expired).
  const linePool = validRows.length ? validRows : sortedAll;
  const lineBest: LineBest[] = rfq.lines.map((line) => {
    let lowest: number | null = null;
    for (const row of linePool) {
      const lineQuote = row.quote.lines.find(
        (quoteLine) => quoteLine.sku.toUpperCase() === line.sku.toUpperCase(),
      );
      if (!lineQuote) continue;
      if (lowest === null || lineQuote.unitPriceMinor < lowest) lowest = lineQuote.unitPriceMinor;
    }
    const bestMinor = lowest ?? 0;
    const winners = linePool.filter((row) =>
      row.quote.lines.some(
        (quoteLine) =>
          quoteLine.sku.toUpperCase() === line.sku.toUpperCase() &&
          quoteLine.unitPriceMinor === bestMinor,
      ),
    );
    return {
      sku: line.sku,
      quantity: line.quantity,
      lowestUnitPrice: minorToPrice(bestMinor),
      lowestUnitPriceMinor: bestMinor,
      quoteIds: winners.map((row) => row.quote.id),
      supplierCodes: winners.map((row) => row.quote.supplierCode),
      targetUnitPriceMinor: line.targetUnitPriceMinor,
    };
  });

  const recommendedTotal = recommended?.quote.totalMinor ?? 0;
  const rankById = new Map(sortedAll.map((row, index) => [row.quote.id, index + 1]));
  const comparisonRows: QuoteComparisonRow[] = sortedAll.map(({ quote, expired }) => {
    const savings =
      targetTotalMinor !== null ? targetTotalMinor - quote.totalMinor : null;
    return {
      quoteId: quote.id,
      supplierCode: quote.supplierCode,
      supplierName: quote.supplierName,
      totalMinor: quote.totalMinor,
      leadTimeDays: quote.leadTimeDays,
      validUntil: quote.validUntil,
      expired,
      rank: rankById.get(quote.id) ?? 0,
      isLowestTotal: quote.id === lowestOverallId,
      isRecommended: quote.id === bestTotalQuoteId,
      varianceToBestMinor: recommended ? quote.totalMinor - recommendedTotal : 0,
      savingsVsTargetMinor: savings,
      linePrices: rfq.lines.map((line) => {
        const lineQuote = quote.lines.find(
          (quoteLine) => quoteLine.sku.toUpperCase() === line.sku.toUpperCase(),
        );
        const best = lineBest.find((entry) => entry.sku === line.sku);
        return {
          sku: line.sku,
          unitPrice: lineQuote?.unitPrice ?? "",
          unitPriceMinor: lineQuote?.unitPriceMinor ?? 0,
          lineTotalMinor: lineQuote?.lineTotalMinor ?? 0,
          lowestForLine: Boolean(lineQuote && best && lineQuote.unitPriceMinor === best.lowestUnitPriceMinor),
        };
      }),
    };
  });

  return {
    asOf,
    quoteCount: quotes.length,
    validQuoteCount: rows.filter((row) => !row.expired).length,
    targetTotalMinor,
    quotes: comparisonRows,
    lineBest,
    bestTotalQuoteId,
    recommendedQuoteId: recommended?.quote.id ?? null,
    recommendedSupplierCode: recommended?.quote.supplierCode ?? null,
    recommendedTotalMinor: recommended ? recommended.quote.totalMinor : null,
    bestSavingsVsTargetMinor:
      recommended && targetTotalMinor !== null
        ? targetTotalMinor - recommended.quote.totalMinor
        : null,
    expiredQuoteIds: rows.filter((row) => row.expired).map((row) => row.quote.id),
  };
}

export interface RfqAward {
  quoteId: string;
  supplierCode: string;
  supplierName: string | null;
  totalMinor: number;
  lines: Array<{
    sku: string;
    quantity: number;
    unitPrice: string;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
  allowExpiredUsed: boolean;
}

/** Validate that `quote` can be awarded for the RFQ (not awarded/cancelled, complete, unexpired). */
export function awardQuote(
  rfq: { id: string; status: string; lines: readonly RfqLine[] },
  quote: RfqQuoteView,
  options: { asOf?: string; allowExpired?: boolean } = {},
): RfqResult<RfqAward> {
  const errors: string[] = [];
  if (rfq.status === "awarded") errors.push("RFQ is already awarded.");
  if (rfq.status === "cancelled") errors.push("RFQ is cancelled and cannot be awarded.");
  const rfqSkus = new Set(rfq.lines.map((line) => line.sku.toUpperCase()));
  const quoteSkus = new Set(quote.lines.map((line) => line.sku.toUpperCase()));
  for (const sku of rfqSkus) {
    if (!quoteSkus.has(sku)) errors.push(`Quote is missing SKU ${sku}.`);
  }
  for (const sku of quoteSkus) {
    if (!rfqSkus.has(sku)) errors.push(`Quote contains SKU ${sku} not in the RFQ.`);
  }
  const asOf = validDate(options.asOf) ?? new Date().toISOString().slice(0, 10);
  const expired = isQuoteExpired(quote.validUntil, asOf);
  if (expired && !options.allowExpired) {
    errors.push(
      `Quote from ${quote.supplierCode} expired on ${quote.validUntil} (as of ${asOf}). Set allow_expired=true to award anyway.`,
    );
  }
  if (errors.length) return { ok: false, errors };
  const lines = rfq.lines.map((rfqLine) => {
    const quoteLine = quote.lines.find(
      (line) => line.sku.toUpperCase() === rfqLine.sku.toUpperCase(),
    )!;
    return {
      sku: rfqLine.sku,
      quantity: rfqLine.quantity,
      unitPrice: quoteLine.unitPrice,
      unitPriceMinor: quoteLine.unitPriceMinor,
      lineTotalMinor: rfqLine.quantity * quoteLine.unitPriceMinor,
    };
  });
  return {
    ok: true,
    value: {
      quoteId: quote.id,
      supplierCode: quote.supplierCode,
      supplierName: quote.supplierName,
      totalMinor: lines.reduce((sum, line) => sum + line.lineTotalMinor, 0),
      lines,
      allowExpiredUsed: expired,
    },
  };
}
