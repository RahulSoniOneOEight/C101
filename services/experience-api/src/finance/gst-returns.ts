/**
 * GST returns pack (Phase 1.1).
 *
 * Pure builders turning completed marketplace orders (sales register) into:
 *  - an invoice-wise outward supplies register (GSTR-1 style: B2B/B2C, place of supply,
 *    intra-state CGST+SGST vs inter-state IGST split),
 *  - an HSN/SAC summary,
 *  - a GSTR-3B working (outward taxable supplies by rate).
 *
 * All amounts are integer minor units (paise). Selling prices on the storefront are
 * GST-inclusive; tax is back-computed from the gross transaction value after discount.
 */

export type GstSupplyType = "B2B" | "B2C";

export interface GstState {
  code: string;
  name: string;
}

export interface GstProductInfo {
  hsn?: string | null;
  gstRate?: number | string | null;
  uom?: string | null;
  title?: string | null;
}

export interface GstOrderLineInput {
  sku: string;
  title?: string | null;
  hsn?: string | null;
  uom?: string | null;
  quantity: number;
  /** Gross (tax-inclusive) line value in minor units after discount allocation. */
  grossMinor: number;
  /** GST rate percent; null/undefined falls back to 18% with a warning. */
  ratePercent?: number | null;
}

export interface GstOrderInput {
  orderRef: string;
  orderId?: string | null;
  /** ISO date/timestamp of the order (used for the period filter and invoice date). */
  date: string;
  buyerName?: string | null;
  gstin?: string | null;
  shippingState?: string | null;
  shippingPostcode?: string | null;
  shippingAddress1?: string | null;
  shippingCity?: string | null;
  buyerStateCode?: string | null;
  lines: readonly GstOrderLineInput[];
}

export interface GstOrderGroupLine {
  product_id?: unknown;
  sku?: unknown;
  title?: unknown;
  quantity?: unknown;
  unit_price?: unknown;
}

export interface GstOrderGroupInput {
  id?: unknown;
  customer_reference?: unknown;
  created_at?: unknown;
  lines?: unknown;
  amounts?: unknown;
  shipping_address?: unknown;
  gstin?: unknown;
  buyer_gstin?: unknown;
}

export type GstWarningCode =
  | "no_orders"
  | "pos_missing"
  | "gstin_invalid"
  | "hsn_missing"
  | "gst_rate_default"
  | "order_total_mismatch"
  | "empty_order";

export interface GstWarning {
  code: GstWarningCode;
  message: string;
  orderRef?: string;
  sku?: string;
}

export interface GstTaxSplit {
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  cessMinor: number;
  taxMinor: number;
  grossMinor: number;
}

export interface GstDocumentLine extends GstTaxSplit {
  sku: string;
  title: string;
  hsn: string;
  uom: string;
  quantity: number;
  ratePercent: number;
  interState: boolean;
}

export interface GstDocument extends GstTaxSplit {
  orderRef: string;
  orderId: string | null;
  invoiceDate: string;
  supplyType: GstSupplyType;
  gstin: string | null;
  buyerName: string | null;
  buyerAddress1: string | null;
  buyerCity: string | null;
  shippingPostcode: string | null;
  shippingStateCode: string | null;
  placeOfSupplyCode: string;
  placeOfSupply: string;
  interState: boolean;
  lines: GstDocumentLine[];
}

export interface GstHsnRow extends GstTaxSplit {
  hsn: string;
  uom: string;
  ratePercent: number;
  quantity: number;
  lineCount: number;
}

export interface GstRateRow extends GstTaxSplit {
  ratePercent: number;
  lineCount: number;
}

export interface GstReturnsTotals extends GstTaxSplit {
  documentCount: number;
  lineCount: number;
  b2bCount: number;
  b2cCount: number;
  intraStateCount: number;
  interStateCount: number;
}

export interface GstReturnsReport {
  period: string;
  generatedAt: string;
  currency: "INR";
  sellerState: GstState;
  totals: GstReturnsTotals;
  documents: GstDocument[];
  hsnSummary: GstHsnRow[];
  taxSummary: {
    section: string;
    byRate: GstRateRow[];
    totals: GstTaxSplit;
  };
  warnings: GstWarning[];
}

export const GST_STATE_NAMES: Readonly<Record<string, string>> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "96": "Foreign Country",
  "97": "Other Territory",
};

const PROVINCE_ALIASES: Readonly<Record<string, string>> = {
  "jammu and kashmir": "01",
  "jammu & kashmir": "01",
  "j&k": "01",
  "himachal pradesh": "02",
  hp: "02",
  punjab: "03",
  chandigarh: "04",
  uttarakhand: "05",
  uttaranchal: "05",
  haryana: "06",
  delhi: "07",
  "new delhi": "07",
  "nct of delhi": "07",
  rajasthan: "08",
  "uttar pradesh": "09",
  up: "09",
  bihar: "10",
  sikkim: "11",
  "arunachal pradesh": "12",
  nagaland: "13",
  manipur: "14",
  mizoram: "15",
  tripura: "16",
  meghalaya: "17",
  assam: "18",
  "west bengal": "19",
  jharkhand: "20",
  odisha: "21",
  orissa: "21",
  chhattisgarh: "22",
  chattisgarh: "22",
  "madhya pradesh": "23",
  mp: "23",
  gujarat: "24",
  "daman and diu": "25",
  "daman & diu": "25",
  "dadra and nagar haveli and daman and diu": "26",
  "dadra & nagar haveli and daman & diu": "26",
  "dadra and nagar haveli": "26",
  maharashtra: "27",
  karnataka: "29",
  goa: "30",
  lakshadweep: "31",
  kerala: "32",
  "tamil nadu": "33",
  tamilnadu: "33",
  puducherry: "34",
  pondicherry: "34",
  "andaman and nicobar islands": "35",
  "andaman & nicobar islands": "35",
  "andaman and nicobar": "35",
  telangana: "36",
  "andhra pradesh": "37",
  ladakh: "38",
  "foreign country": "96",
  "other territory": "97",
};

/**
 * Best-effort PIN-code prefix fallback for an Indian state GST code, used only when the
 * shipping address has no province. Returns null for armed-forces PINs and unknown prefixes.
 */
const POSTCODE_PREFIX: Readonly<Record<string, string>> = {
  "11": "07",
  "12": "06",
  "13": "06",
  "14": "03",
  "15": "03",
  "16": "03",
  "17": "02",
  "18": "01",
  "19": "01",
  "20": "09",
  "21": "09",
  "22": "09",
  "23": "09",
  "24": "09",
  "25": "09",
  "26": "09",
  "27": "09",
  "28": "09",
  "30": "08",
  "31": "08",
  "32": "08",
  "33": "08",
  "34": "08",
  "36": "24",
  "37": "24",
  "38": "24",
  "39": "24",
  "40": "27",
  "41": "27",
  "42": "27",
  "43": "27",
  "44": "27",
  "45": "23",
  "46": "23",
  "47": "23",
  "48": "23",
  "49": "22",
  "50": "36",
  "51": "37",
  "52": "37",
  "53": "37",
  "56": "29",
  "57": "29",
  "58": "29",
  "59": "29",
  "60": "33",
  "61": "33",
  "62": "33",
  "63": "33",
  "64": "33",
  "67": "32",
  "68": "32",
  "69": "32",
  "70": "19",
  "71": "19",
  "72": "19",
  "73": "19",
  "74": "19",
  "75": "21",
  "76": "21",
  "77": "21",
  "78": "18",
  "80": "10",
  "81": "10",
  "82": "20",
  "83": "20",
};

const POSTCODE_PREFIX3: Readonly<Record<string, string>> = {
  "194": "38",
  "248": "05",
  "396": "26",
  "605": "34",
  "682": "31",
  "744": "35",
  "783": "18",
  "784": "18",
  "785": "18",
  "786": "18",
  "787": "18",
  "788": "18",
  "790": "12",
  "791": "12",
  "792": "12",
  "793": "17",
  "794": "17",
  "795": "14",
  "796": "15",
  "797": "13",
  "798": "13",
  "799": "16",
};

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/[._]/g, " ").replace(/\s+/g, " ");
}

/** Resolve a GST state code from a numeric code ("08"/"8") or a state name/alias. */
export function resolveStateCode(value: unknown): string | null {
  const text = cleanText(value);
  if (!text) return null;
  if (/^\d{1,2}$/.test(text)) {
    const code = text.padStart(2, "0");
    return code in GST_STATE_NAMES ? code : null;
  }
  const normalized = normalizeName(text);
  if (normalized in PROVINCE_ALIASES) return PROVINCE_ALIASES[normalized];
  const upper = text.toUpperCase();
  return upper in GST_STATE_NAMES ? upper : null;
}

export function stateCodeFromProvince(province: unknown): string | null {
  return resolveStateCode(province);
}

export function stateNameFromCode(code: string): string {
  return GST_STATE_NAMES[code] ?? code;
}

/** Best-effort state code derived from a 6-digit Indian PIN code (fallback only). */
export function stateCodeFromPostcode(postcode: unknown): string | null {
  const digits = cleanText(postcode).replace(/\D/g, "");
  if (digits.length !== 6) return null;
  const prefix3 = digits.slice(0, 3);
  if (prefix3 in POSTCODE_PREFIX3) return POSTCODE_PREFIX3[prefix3];
  return POSTCODE_PREFIX[digits.slice(0, 2)] ?? null;
}

export interface ParsedGstin {
  gstin: string;
  valid: boolean;
  stateCode: string | null;
}

/** Validate a 15-character GSTIN and extract its embedded state code. */
export function parseGstin(raw: unknown): ParsedGstin | null {
  const text = cleanText(raw).toUpperCase();
  if (!text) return null;
  const valid = GSTIN_PATTERN.test(text);
  const prefix = text.slice(0, 2);
  const stateCode = valid && prefix in GST_STATE_NAMES ? prefix : null;
  return { gstin: text, valid, stateCode };
}

export function isValidGstin(raw: unknown): boolean {
  return parseGstin(raw)?.valid === true;
}

export interface PlaceOfSupply {
  code: string | null;
  source: "gstin" | "buyer_state" | "province" | "postcode" | null;
}

/** Determine the place of supply: buyer GSTIN state > explicit state > province > PIN prefix. */
export function resolvePlaceOfSupply(input: {
  gstin?: unknown;
  buyerStateCode?: unknown;
  shippingState?: unknown;
  shippingPostcode?: unknown;
}): PlaceOfSupply {
  const parsed = parseGstin(input.gstin);
  if (parsed?.valid && parsed.stateCode) {
    return { code: parsed.stateCode, source: "gstin" };
  }
  const buyerState = resolveStateCode(input.buyerStateCode);
  if (buyerState) return { code: buyerState, source: "buyer_state" };
  const province = stateCodeFromProvince(input.shippingState);
  if (province) return { code: province, source: "province" };
  const postcode = stateCodeFromPostcode(input.shippingPostcode);
  if (postcode) return { code: postcode, source: "postcode" };
  return { code: null, source: null };
}

/**
 * Split a GST-inclusive gross amount into taxable value and tax at `ratePercent`.
 * Intra-state supplies split tax into CGST (floor) + SGST (remainder); inter-state goes to IGST.
 */
export function splitInclusiveTax(
  grossMinor: number,
  ratePercent: number,
  interState: boolean,
): GstTaxSplit {
  const gross = Math.max(0, Math.round(grossMinor));
  const rate = Number.isFinite(ratePercent) && ratePercent >= 0 ? ratePercent : 18;
  const taxableMinor = rate === 0 ? gross : Math.round((gross * 100) / (100 + rate));
  const taxMinor = Math.max(0, gross - taxableMinor);
  let cgstMinor = 0;
  let sgstMinor = 0;
  let igstMinor = 0;
  if (interState) {
    igstMinor = taxMinor;
  } else if (taxMinor > 0) {
    cgstMinor = Math.floor(taxMinor / 2);
    sgstMinor = taxMinor - cgstMinor;
  }
  return {
    taxableMinor,
    cgstMinor,
    sgstMinor,
    igstMinor,
    cessMinor: 0,
    taxMinor,
    grossMinor: gross,
  };
}

export function normalizeUom(raw: unknown): string {
  const text = cleanText(raw).toLowerCase();
  if (!text) return "OTH";
  if (["piece", "pieces", "pcs", "pc", "nos", "no", "unit", "units", "ea", "each"].includes(text)) {
    return "PCS";
  }
  if (["kg", "kgs", "kilogram", "kilograms"].includes(text)) return "KGS";
  if (["g", "gm", "gms", "gram", "grams"].includes(text)) return "GMS";
  if (["l", "ltr", "litre", "liter", "litres", "liters"].includes(text)) return "LTR";
  if (["m", "mtr", "metre", "meter", "metres", "meters"].includes(text)) return "MTR";
  if (["sqm", "sq m", "square meter", "square metre"].includes(text)) return "SQM";
  const mapped = text.toUpperCase();
  return /^[A-Z0-9]{2,8}$/.test(mapped) ? mapped : "OTH";
}

function normalizeHsn(raw: unknown): string | null {
  const text = cleanText(raw).replace(/\s+/g, "");
  return text ? text.toUpperCase() : null;
}

function parseRate(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 28 ? value : null;
}

/**
 * Allocate an order-level discount across goods lines proportionally to their gross value,
 * with largest-remainder rounding so the allocated paise sum exactly to the discount.
 */
export function allocateDiscount(grosses: readonly number[], discountMinor: number): number[] {
  const total = grosses.reduce((sum, value) => sum + Math.max(0, Math.round(value)), 0);
  if (discountMinor <= 0 || total <= 0) return grosses.map(() => 0);
  const capped = Math.min(Math.round(discountMinor), total);
  const floors = grosses.map((gross) => Math.floor((Math.max(0, Math.round(gross)) * capped) / total));
  let remainder = capped - floors.reduce((sum, value) => sum + value, 0);
  const byFraction = grosses
    .map((gross, index) => ({
      index,
      fraction: (Math.max(0, Math.round(gross)) * capped) % total,
    }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < byFraction.length && remainder > 0; i += 1, remainder -= 1) {
    floors[byFraction[i].index] += 1;
  }
  return floors;
}

export interface BuildGstOrdersResult {
  orders: GstOrderInput[];
  warnings: GstWarning[];
}

/**
 * Convert completed order groups (correlation `medusa_order_group`) into GST order inputs.
 * Product info is looked up by product id first, then SKU. Order-level discount is allocated
 * across goods lines; delivery charges become a separate taxable freight (SAC 996812) line.
 */
export function ordersFromOrderGroups(
  groups: readonly GstOrderGroupInput[],
  productInfo: ReadonlyMap<string, GstProductInfo>,
  options: { period?: string; sellerStateCode?: string } = {},
): BuildGstOrdersResult {
  const warnings: GstWarning[] = [];
  const orders: GstOrderInput[] = [];
  for (const group of groups) {
    const date = cleanText(group.created_at);
    const ref =
      cleanText(group.customer_reference) ||
      cleanText(group.id) ||
      "UNKNOWN";
    if (options.period && date.slice(0, 7) !== options.period) continue;
    const rawLines = Array.isArray(group.lines) ? (group.lines as GstOrderGroupLine[]) : [];
    const parsedLines: Array<{
      sku: string;
      title: string;
      hsn: string | null;
      uom: string;
      quantity: number;
      grossMinor: number;
      ratePercent: number | null;
    }> = [];
    for (const raw of rawLines) {
      const sku = cleanText(raw.sku);
      const quantity = Number(raw.quantity ?? 0);
      const unitPrice = Number(raw.unit_price ?? 0);
      const grossMinor = Math.round(quantity * unitPrice);
      if (!sku || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || grossMinor <= 0) {
        continue;
      }
      const productId = cleanText(raw.product_id);
      const info = (productId ? productInfo.get(productId) : undefined) ?? productInfo.get(sku);
      parsedLines.push({
        sku,
        title: cleanText(info?.title) || cleanText(raw.title) || sku,
        hsn: normalizeHsn(info?.hsn),
        uom: normalizeUom(info?.uom),
        quantity,
        grossMinor,
        ratePercent: parseRate(info?.gstRate),
      });
    }
    if (!parsedLines.length) {
      warnings.push({
        code: "empty_order",
        message: `Order ${ref} has no billable lines and was skipped.`,
        orderRef: ref,
      });
      continue;
    }
    const amounts =
      group.amounts && typeof group.amounts === "object"
        ? (group.amounts as Record<string, unknown>)
        : {};
    const discountRaw = Number(amounts.discount ?? 0);
    const discountMinor = Number.isFinite(discountRaw) && discountRaw > 0 ? Math.round(discountRaw) : 0;
    const shippingRaw = Number(amounts.shipping ?? 0);
    const shippingMinor = Number.isFinite(shippingRaw) && shippingRaw > 0 ? Math.round(shippingRaw) : 0;
    const allocated = allocateDiscount(
      parsedLines.map((line) => line.grossMinor),
      discountMinor,
    );
    const lines: GstOrderLineInput[] = parsedLines.map((line, index) => ({
      sku: line.sku,
      title: line.title,
      hsn: line.hsn,
      uom: line.uom,
      quantity: line.quantity,
      grossMinor: line.grossMinor - allocated[index],
      ratePercent: line.ratePercent,
    }));
    if (shippingMinor > 0) {
      lines.push({
        sku: "FREIGHT",
        title: "Delivery charges",
        hsn: "996812",
        uom: "OTH",
        quantity: 1,
        grossMinor: shippingMinor,
        ratePercent: 18,
      });
    }
    const computedTotal = lines.reduce((sum, line) => sum + line.grossMinor, 0);
    const declaredTotal = Number(amounts.total);
    if (Number.isFinite(declaredTotal) && Math.round(declaredTotal) !== computedTotal) {
      warnings.push({
        code: "order_total_mismatch",
        message: `Order ${ref}: line total ${computedTotal} differs from order total ${Math.round(declaredTotal)} minor units.`,
        orderRef: ref,
      });
    }
    const address =
      group.shipping_address && typeof group.shipping_address === "object"
        ? (group.shipping_address as Record<string, unknown>)
        : {};
    const buyerName =
      cleanText(address.company) ||
      [cleanText(address.first_name), cleanText(address.last_name)].filter(Boolean).join(" ") ||
      null;
    const gstin = cleanText(group.gstin) || cleanText(group.buyer_gstin) || cleanText(address.gstin) || null;
    orders.push({
      orderRef: ref,
      orderId: cleanText(group.id) || null,
      date,
      buyerName,
      gstin,
      shippingState: cleanText(address.province) || null,
      shippingPostcode: cleanText(address.postal_code) || null,
      shippingAddress1: cleanText(address.address_1) || null,
      shippingCity: cleanText(address.city) || null,
      lines,
    });
  }
  orders.sort((a, b) => a.date.localeCompare(b.date) || a.orderRef.localeCompare(b.orderRef));
  return { orders, warnings };
}

export interface BuildGstReturnsOptions {
  period: string;
  sellerStateCode?: string;
  generatedAt?: string;
  warnings?: readonly GstWarning[];
}

function emptyTotals(): GstTaxSplit {
  return {
    taxableMinor: 0,
    cgstMinor: 0,
    sgstMinor: 0,
    igstMinor: 0,
    cessMinor: 0,
    taxMinor: 0,
    grossMinor: 0,
  };
}

function addSplit(target: GstTaxSplit, source: GstTaxSplit): void {
  target.taxableMinor += source.taxableMinor;
  target.cgstMinor += source.cgstMinor;
  target.sgstMinor += source.sgstMinor;
  target.igstMinor += source.igstMinor;
  target.cessMinor += source.cessMinor;
  target.taxMinor += source.taxMinor;
  target.grossMinor += source.grossMinor;
}

/** Build the complete GST returns pack from normalized outward supply orders. */
export function buildGstReturns(
  orders: readonly GstOrderInput[],
  options: BuildGstReturnsOptions,
): GstReturnsReport {
  const sellerStateCode = resolveStateCode(options.sellerStateCode) ?? "08";
  const sellerState: GstState = {
    code: sellerStateCode,
    name: stateNameFromCode(sellerStateCode),
  };
  const warningKeys = new Set<string>();
  const warnings: GstWarning[] = [];
  const addWarning = (warning: GstWarning): void => {
    const key = `${warning.code}|${warning.orderRef ?? ""}|${warning.sku ?? ""}`;
    if (warningKeys.has(key)) return;
    warningKeys.add(key);
    warnings.push(warning);
  };
  for (const warning of options.warnings ?? []) addWarning(warning);

  const documents: GstDocument[] = [];
  const hsnMap = new Map<string, GstHsnRow>();
  const rateMap = new Map<number, GstRateRow>();
  const totals: GstReturnsTotals = {
    documentCount: 0,
    lineCount: 0,
    b2bCount: 0,
    b2cCount: 0,
    intraStateCount: 0,
    interStateCount: 0,
    ...emptyTotals(),
  };

  const sortedOrders = [...orders].sort(
    (a, b) => a.date.localeCompare(b.date) || a.orderRef.localeCompare(b.orderRef),
  );

  for (const order of sortedOrders) {
    const parsedGstin = parseGstin(order.gstin);
    if (parsedGstin && !parsedGstin.valid) {
      addWarning({
        code: "gstin_invalid",
        message: `Order ${order.orderRef}: GSTIN "${parsedGstin.gstin}" is not a valid 15-character GSTIN; treated as B2C.`,
        orderRef: order.orderRef,
      });
    }
    const validGstin = parsedGstin?.valid ? parsedGstin : null;
    const supplyType: GstSupplyType = validGstin ? "B2B" : "B2C";
    const pos = resolvePlaceOfSupply({
      gstin: validGstin?.gstin,
      buyerStateCode: order.buyerStateCode,
      shippingState: order.shippingState,
      shippingPostcode: order.shippingPostcode,
    });
    let posCode = pos.code;
    if (!posCode) {
      posCode = sellerStateCode;
      addWarning({
        code: "pos_missing",
        message: `Order ${order.orderRef}: place of supply is missing; assumed seller state ${sellerStateCode} (intra-state).`,
        orderRef: order.orderRef,
      });
    }
    const interState = posCode !== sellerStateCode;
    const shippingStateCode =
      resolveStateCode(order.shippingState) ??
      stateCodeFromPostcode(order.shippingPostcode) ??
      posCode;
    const doc: GstDocument = {
      orderRef: order.orderRef,
      orderId: order.orderId ?? null,
      invoiceDate: order.date.slice(0, 10),
      supplyType,
      gstin: validGstin?.gstin ?? null,
      buyerName: order.buyerName ?? null,
      buyerAddress1: order.shippingAddress1 ?? null,
      buyerCity: order.shippingCity ?? null,
      shippingPostcode: order.shippingPostcode ?? null,
      shippingStateCode,
      placeOfSupplyCode: posCode,
      placeOfSupply: stateNameFromCode(posCode),
      interState,
      lines: [],
      ...emptyTotals(),
    };

    for (const line of order.lines) {
      const gross = Math.round(Number(line.grossMinor));
      if (!Number.isFinite(gross) || gross <= 0) continue;
      let rate = line.ratePercent;
      if (rate === null || rate === undefined || !Number.isFinite(rate) || rate < 0 || rate > 28) {
        rate = 18;
        addWarning({
          code: "gst_rate_default",
          message: `SKU ${line.sku}: GST rate not set; 18% default applied.`,
          sku: line.sku,
        });
      }
      const hsn = normalizeHsn(line.hsn);
      if (!hsn) {
        addWarning({
          code: "hsn_missing",
          message: `Order ${order.orderRef} SKU ${line.sku}: HSN/SAC missing; reported as UNSPECIFIED.`,
          orderRef: order.orderRef,
          sku: line.sku,
        });
      }
      const split = splitInclusiveTax(gross, rate, interState);
      const docLine: GstDocumentLine = {
        sku: line.sku,
        title: line.title?.trim() || line.sku,
        hsn: hsn ?? "UNSPECIFIED",
        uom: normalizeUom(line.uom),
        quantity: Number(line.quantity),
        ratePercent: rate,
        interState,
        ...split,
      };
      doc.lines.push(docLine);
      addSplit(doc, split);
      totals.lineCount += 1;

      const hsnKey = `${docLine.hsn}|${docLine.uom}|${docLine.ratePercent}`;
      let hsnRow = hsnMap.get(hsnKey);
      if (!hsnRow) {
        hsnRow = {
          hsn: docLine.hsn,
          uom: docLine.uom,
          ratePercent: docLine.ratePercent,
          quantity: 0,
          lineCount: 0,
          ...emptyTotals(),
        };
        hsnMap.set(hsnKey, hsnRow);
      }
      hsnRow.quantity += docLine.quantity;
      hsnRow.lineCount += 1;
      addSplit(hsnRow, split);

      let rateRow = rateMap.get(rate);
      if (!rateRow) {
        rateRow = { ratePercent: rate, lineCount: 0, ...emptyTotals() };
        rateMap.set(rate, rateRow);
      }
      rateRow.lineCount += 1;
      addSplit(rateRow, split);
    }

    if (!doc.lines.length) {
      addWarning({
        code: "empty_order",
        message: `Order ${order.orderRef} has no billable lines and was skipped.`,
        orderRef: order.orderRef,
      });
      continue;
    }
    documents.push(doc);
    totals.documentCount += 1;
    if (supplyType === "B2B") totals.b2bCount += 1;
    else totals.b2cCount += 1;
    if (interState) totals.interStateCount += 1;
    else totals.intraStateCount += 1;
    addSplit(totals, doc);
  }

  if (!documents.length) {
    addWarning({
      code: "no_orders",
      message: `No outward supplies found for ${options.period}.`,
    });
  }

  const hsnSummary = [...hsnMap.values()].sort(
    (a, b) => a.hsn.localeCompare(b.hsn) || a.uom.localeCompare(b.uom) || a.ratePercent - b.ratePercent,
  );
  const byRate = [...rateMap.values()].sort((a, b) => a.ratePercent - b.ratePercent);
  const taxTotals = emptyTotals();
  for (const row of byRate) addSplit(taxTotals, row);

  return {
    period: options.period,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    currency: "INR",
    sellerState,
    totals,
    documents,
    hsnSummary,
    taxSummary: {
      section: "3.1(a) Outward taxable supplies (other than zero-rated, nil-rated and exempted)",
      byRate,
      totals: taxTotals,
    },
    warnings,
  };
}

function inr(minor: number): string {
  return (minor / 100).toFixed(2);
}

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(",");
}

/** Invoice-wise outward supplies register (GSTR-1 style, one row per invoice line). */
export function gstOutwardCsv(report: GstReturnsReport): string {
  const rows: string[] = [
    csvRow([
      "gstin",
      "buyer_name",
      "invoice_number",
      "invoice_date",
      "supply_type",
      "place_of_supply",
      "inter_state",
      "sku",
      "description",
      "hsn_sac",
      "uom",
      "quantity",
      "rate_percent",
      "invoice_value",
      "taxable_value",
      "cgst",
      "sgst",
      "igst",
      "cess",
      "total_tax",
    ]),
  ];
  for (const doc of report.documents) {
    for (const line of doc.lines) {
      rows.push(
        csvRow([
          doc.gstin ?? "",
          doc.buyerName ?? "",
          doc.orderRef,
          doc.invoiceDate,
          doc.supplyType,
          doc.placeOfSupplyCode,
          doc.interState ? "Y" : "N",
          line.sku,
          line.title,
          line.hsn,
          line.uom,
          line.quantity,
          line.ratePercent,
          inr(doc.grossMinor),
          inr(line.taxableMinor),
          inr(line.cgstMinor),
          inr(line.sgstMinor),
          inr(line.igstMinor),
          inr(line.cessMinor),
          inr(line.taxMinor),
        ]),
      );
    }
  }
  return rows.join("\n") + "\n";
}

/** HSN/SAC summary rows (GSTR-1 Table 12 style). */
export function gstHsnCsv(report: GstReturnsReport): string {
  const rows: string[] = [
    csvRow([
      "hsn_sac",
      "uom",
      "rate_percent",
      "quantity",
      "line_count",
      "taxable_value",
      "cgst",
      "sgst",
      "igst",
      "cess",
      "total_tax",
      "gross_value",
    ]),
  ];
  for (const row of report.hsnSummary) {
    rows.push(
      csvRow([
        row.hsn,
        row.uom,
        row.ratePercent,
        row.quantity,
        row.lineCount,
        inr(row.taxableMinor),
        inr(row.cgstMinor),
        inr(row.sgstMinor),
        inr(row.igstMinor),
        inr(row.cessMinor),
        inr(row.taxMinor),
        inr(row.grossMinor),
      ]),
    );
  }
  return rows.join("\n") + "\n";
}

/** GSTR-3B working: outward taxable supplies by rate + totals. */
export function gstTaxSummaryCsv(report: GstReturnsReport): string {
  const rows: string[] = [
    csvRow([
      "section",
      "rate_percent",
      "line_count",
      "taxable_value",
      "cgst",
      "sgst",
      "igst",
      "cess",
      "total_tax",
      "gross_value",
    ]),
  ];
  for (const row of report.taxSummary.byRate) {
    rows.push(
      csvRow([
        report.taxSummary.section,
        row.ratePercent,
        row.lineCount,
        inr(row.taxableMinor),
        inr(row.cgstMinor),
        inr(row.sgstMinor),
        inr(row.igstMinor),
        inr(row.cessMinor),
        inr(row.taxMinor),
        inr(row.grossMinor),
      ]),
    );
  }
  const total = report.taxSummary.totals;
  rows.push(
    csvRow([
      "TOTAL",
      "",
      report.totals.lineCount,
      inr(total.taxableMinor),
      inr(total.cgstMinor),
      inr(total.sgstMinor),
      inr(total.igstMinor),
      inr(total.cessMinor),
      inr(total.taxMinor),
      inr(total.grossMinor),
    ]),
  );
  return rows.join("\n") + "\n";
}
