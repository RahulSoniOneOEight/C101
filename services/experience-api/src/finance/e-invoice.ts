/**
 * E-invoice / e-way bill queue (Phase 1.2).
 *
 * Pure builders and state machine for the manual-upload workflow: eligible outward supply
 * documents become queue entries with a frozen IRP (e-invoice) or EWB (e-way bill) JSON payload.
 * Finance operators download the payload, upload it on the government portal, and record the
 * outcome (IRN / EWB number, acknowledgement, failure reason) through status transitions.
 */

import {
  isValidGstin,
  normalizeUom,
  parseGstin,
  resolveStateCode,
  stateCodeFromPostcode,
  stateNameFromCode,
  type GstDocument,
  type GstDocumentLine,
  type GstSupplyType,
} from "./gst-returns.js";

export type QueueDocType = "einvoice" | "eway";

export type QueueStatus =
  | "queued"
  | "exported"
  | "uploaded"
  | "generated"
  | "failed"
  | "cancelled";

export const QUEUE_DOC_TYPES: readonly QueueDocType[] = ["einvoice", "eway"];
export const QUEUE_STATUSES: readonly QueueStatus[] = [
  "queued",
  "exported",
  "uploaded",
  "generated",
  "failed",
  "cancelled",
];

export type QueueAction =
  | "mark_exported"
  | "mark_uploaded"
  | "mark_generated"
  | "mark_failed"
  | "cancel";

/** Consignment value threshold for an e-way bill (₹50,000 in paise). */
export const DEFAULT_EWAY_THRESHOLD_MINOR = 5_000_000;

export interface SellerProfile {
  gstin: string;
  legalName: string;
  tradeName?: string | null;
  address1: string;
  address2?: string | null;
  city: string;
  pin: string;
  stateCode: string;
}

/** Default seller profile assembled from environment variables (BazarBee Trading, Rajasthan). */
export function sellerProfileFromEnv(env: Record<string, string | undefined>): SellerProfile {
  const stateCode = resolveStateCode(env.BAZARBEE_SELLER_STATE_CODE) ?? "08";
  return {
    gstin: (env.BAZARBEE_SELLER_GSTIN ?? "").trim().toUpperCase(),
    legalName: (env.BAZARBEE_SELLER_LEGAL_NAME ?? "").trim() || "BazarBee Trading",
    tradeName: (env.BAZARBEE_SELLER_TRADE_NAME ?? "").trim() || "BazarBee",
    address1: (env.BAZARBEE_SELLER_ADDRESS1 ?? "").trim() || "Banswara",
    address2: (env.BAZARBEE_SELLER_ADDRESS2 ?? "").trim() || null,
    city: (env.BAZARBEE_SELLER_CITY ?? "").trim() || "Banswara",
    pin: (env.BAZARBEE_SELLER_PIN ?? "").trim() || "327001",
    stateCode,
  };
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Validate and normalize a seller profile used in IRP / e-way payloads. */
export function validateSellerProfile(input: unknown): ValidationResult<SellerProfile> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Seller profile must be a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const gstin = text(raw.gstin ?? raw.gstin_code).toUpperCase();
  const parsed = parseGstin(gstin);
  if (!parsed?.valid) errors.push("gstin must be a valid 15-character GSTIN.");
  const stateCode = resolveStateCode(raw.state_code ?? raw.stateCode ?? raw.state);
  if (!stateCode) errors.push("state_code must be a GST state code or name.");
  if (parsed?.valid && stateCode && parsed.stateCode && parsed.stateCode !== stateCode) {
    errors.push("state_code does not match the GSTIN state prefix.");
  }
  const legalName = text(raw.legal_name ?? raw.legalName);
  if (!legalName) errors.push("legal_name is required.");
  const address1 = text(raw.address1 ?? raw.address_1);
  if (!address1) errors.push("address1 is required.");
  const city = text(raw.city ?? raw.loc);
  if (!city) errors.push("city is required.");
  const pin = text(raw.pin ?? raw.postal_code ?? raw.pincode);
  if (!/^\d{6}$/.test(pin)) errors.push("pin must be a 6-digit postal code.");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      gstin,
      legalName,
      tradeName: text(raw.trade_name ?? raw.tradeName) || null,
      address1,
      address2: text(raw.address2 ?? raw.address_2) || null,
      city,
      pin,
      stateCode: stateCode!,
    },
  };
}

function rupees(minor: number): number {
  return Number((minor / 100).toFixed(2));
}

/** Format YYYY-MM-DD as DD/MM/YYYY (IRP and EWB date format). */
export function portalDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function validDate(value: unknown): string | null {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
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

/** Goods value (excluding the freight/SAC 996812 line) in minor units. */
export function goodsValueMinor(doc: GstDocument): number {
  return doc.lines
    .filter((line) => line.sku !== "FREIGHT" && line.hsn !== "996812")
    .reduce((sum, line) => sum + line.grossMinor, 0);
}

function missingHsnLines(doc: GstDocument): string[] {
  return doc.lines
    .filter((line) => !line.hsn || line.hsn === "UNSPECIFIED")
    .map((line) => line.sku);
}

export interface DocumentEligibility {
  einvoice: { applicable: boolean; reason: string };
  eway: { applicable: boolean; reason: string; goodsValueMinor: number };
}

/** Decide whether a GST outward-supply document belongs in the e-invoice / e-way queue. */
export function evaluateDocumentEligibility(
  doc: GstDocument,
  options: { thresholdMinor?: number } = {},
): DocumentEligibility {
  const threshold = options.thresholdMinor ?? DEFAULT_EWAY_THRESHOLD_MINOR;
  const missingHsn = missingHsnLines(doc);
  const validGstin = isValidGstin(doc.gstin);
  const pinOk = /^\d{6}$/.test(doc.shippingPostcode ?? "");
  const stateOk = Boolean(doc.shippingStateCode && /^\d{2}$/.test(doc.shippingStateCode));
  const goods = goodsValueMinor(doc);

  let einvoice: { applicable: boolean; reason: string };
  if (doc.supplyType !== "B2B" || !validGstin) {
    einvoice = { applicable: false, reason: "B2C supply — recipient GSTIN not available." };
  } else if (missingHsn.length) {
    einvoice = { applicable: false, reason: `HSN/SAC missing for SKU ${missingHsn.join(", ")}.` };
  } else if (!pinOk) {
    einvoice = { applicable: false, reason: "Destination PIN code is missing or invalid." };
  } else if (!stateOk) {
    einvoice = { applicable: false, reason: "Destination state code is missing." };
  } else {
    einvoice = { applicable: true, reason: "Eligible: B2B supply with recipient GSTIN." };
  }

  let eway: { applicable: boolean; reason: string };
  if (goods < threshold) {
    eway = {
      applicable: false,
      reason: `Goods value ₹${(goods / 100).toFixed(2)} is below the ₹${(threshold / 100).toFixed(2)} e-way threshold.`,
    };
  } else if (missingHsn.length) {
    eway = { applicable: false, reason: `HSN/SAC missing for SKU ${missingHsn.join(", ")}.` };
  } else if (!pinOk) {
    eway = { applicable: false, reason: "Destination PIN code is missing or invalid." };
  } else if (!stateOk) {
    eway = { applicable: false, reason: "Destination state code is missing." };
  } else {
    eway = {
      applicable: true,
      reason: `Eligible: goods value ₹${(goods / 100).toFixed(2)} meets the threshold.`,
    };
  }
  return { einvoice, eway: { ...eway, goodsValueMinor: goods } };
}

function requireSeller(seller: SellerProfile): void {
  if (!isValidGstin(seller.gstin)) throw new Error("Seller GSTIN is not configured or invalid.");
  if (!/^\d{6}$/.test(seller.pin)) throw new Error("Seller PIN code is missing or invalid.");
  if (!seller.stateCode) throw new Error("Seller state code is missing.");
}

function requirePortalDocument(doc: GstDocument): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.invoiceDate)) throw new Error("Invoice date is invalid.");
  if (!doc.orderRef) throw new Error("Invoice number is required.");
  const missingHsn = missingHsnLines(doc);
  if (missingHsn.length) throw new Error(`HSN/SAC missing for SKU ${missingHsn.join(", ")}.`);
  if (!/^\d{6}$/.test(doc.shippingPostcode ?? "")) {
    throw new Error("Destination PIN code is required.");
  }
  if (!doc.shippingStateCode || !/^\d{2}$/.test(doc.shippingStateCode)) {
    throw new Error("Destination state code is required.");
  }
}

/** Build the IRP e-invoice JSON payload (schema v1.1 style) from a GST document. */
export function buildEinvoicePayload(
  doc: GstDocument,
  seller: SellerProfile,
): Record<string, unknown> {
  requireSeller(seller);
  requirePortalDocument(doc);
  if (doc.supplyType !== "B2B" || !isValidGstin(doc.gstin)) {
    throw new Error("E-invoice payload requires a B2B supply with a valid recipient GSTIN.");
  }
  const items = doc.lines.map((line, index) => ({
    SlNo: String(index + 1),
    PrdDesc: line.title,
    IsServc: line.hsn === "996812" ? "Y" : "N",
    HsnCd: line.hsn,
    Qty: line.quantity,
    FreeQty: 0,
    Unit: line.uom,
    UnitPrice: rupees(line.quantity > 0 ? Math.round(line.taxableMinor / line.quantity) : line.taxableMinor),
    TotAmt: rupees(line.grossMinor),
    Discount: 0,
    PreAssVal: rupees(line.grossMinor),
    TaxableVal: rupees(line.taxableMinor),
    GstRate: line.ratePercent,
    CgstAmt: rupees(line.cgstMinor),
    SgstAmt: rupees(line.sgstMinor),
    IgstAmt: rupees(line.igstMinor),
    CessAmt: rupees(line.cessMinor),
  }));
  return {
    Version: "1.1",
    TranDtls: {
      TaxSch: "GST",
      SupTyp: "B2B",
      RegRev: "N",
      IgstOnIntra: "N",
    },
    DocDtls: {
      Typ: "INV",
      No: doc.orderRef,
      Dt: portalDate(doc.invoiceDate),
    },
    SellerDtls: {
      Gstin: seller.gstin.toUpperCase(),
      LglNm: seller.legalName,
      TrdNm: seller.tradeName || seller.legalName,
      Addr1: seller.address1,
      ...(seller.address2 ? { Addr2: seller.address2 } : {}),
      Loc: seller.city,
      Pin: Number(seller.pin),
      Stcd: seller.stateCode,
    },
    BuyerDtls: {
      Gstin: doc.gstin!.toUpperCase(),
      LglNm: doc.buyerName || "Registered Buyer",
      Pos: doc.placeOfSupplyCode,
      Addr1: doc.buyerAddress1 || doc.placeOfSupply,
      Loc: doc.buyerCity || doc.placeOfSupply,
      Pin: Number(doc.shippingPostcode),
      Stcd: doc.shippingStateCode!,
    },
    ItemList: items,
    ValDtls: {
      AssVal: rupees(doc.taxableMinor),
      CgstVal: rupees(doc.cgstMinor),
      SgstVal: rupees(doc.sgstMinor),
      IgstVal: rupees(doc.igstMinor),
      CessVal: rupees(doc.cessMinor),
      Discount: 0,
      TotInvVal: rupees(doc.grossMinor),
    },
  };
}

/** Build the e-way bill JSON payload (EWB API v1.0.0621 style) from a GST document. */
export function buildEwayPayload(
  doc: GstDocument,
  seller: SellerProfile,
): Record<string, unknown> {
  requireSeller(seller);
  requirePortalDocument(doc);
  const items = doc.lines.map((line, index) => ({
    itemNo: index + 1,
    productName: line.title,
    productDesc: line.title,
    hsnCode: /^\d+$/.test(line.hsn) ? Number(line.hsn) : line.hsn,
    quantity: line.quantity,
    qtyUnit: line.uom,
    taxableAmount: rupees(line.taxableMinor),
    gstRate: line.ratePercent,
    cgstRate: line.interState ? 0 : line.ratePercent / 2,
    sgstRate: line.interState ? 0 : line.ratePercent / 2,
    igstRate: line.interState ? line.ratePercent : 0,
    cessRate: 0,
  }));
  return {
    version: "1.0.0621",
    supplyType: "O",
    subSupplyType: "1",
    docType: "INV",
    docNo: doc.orderRef,
    docDate: portalDate(doc.invoiceDate),
    fromGstin: seller.gstin.toUpperCase(),
    fromTrdName: seller.tradeName || seller.legalName,
    fromAddr1: seller.address1,
    fromPlace: seller.city,
    fromPincode: Number(seller.pin),
    fromStateCode: Number(seller.stateCode),
    toGstin: doc.gstin ? doc.gstin.toUpperCase() : "URP",
    toTrdName: doc.buyerName || "Consumer",
    toAddr1: doc.buyerAddress1 || doc.placeOfSupply,
    toPlace: doc.buyerCity || doc.placeOfSupply,
    toPincode: Number(doc.shippingPostcode),
    toStateCode: Number(doc.shippingStateCode!),
    transMode: "1",
    totalValue: rupees(doc.taxableMinor),
    cgstValue: rupees(doc.cgstMinor),
    sgstValue: rupees(doc.sgstMinor),
    igstValue: rupees(doc.igstMinor),
    cessValue: rupees(doc.cessMinor),
    totInvValue: rupees(doc.grossMinor),
    itemList: items,
  };
}

export type QueueActionInput = {
  action?: unknown;
  portal_reference?: unknown;
  ack_number?: unknown;
  ack_date?: unknown;
  valid_until?: unknown;
  error?: unknown;
  reason?: unknown;
  note?: unknown;
};

export type QueueActionPatch = {
  status: QueueStatus;
  portalReference: string | null;
  ackNumber: string | null;
  ackDate: string | null;
  validUntil: string | null;
  error: string | null;
  note: string | null;
  history: {
    action: QueueAction;
    from: QueueStatus;
    to: QueueStatus;
    at: string;
    note: string | null;
    portalReference: string | null;
  };
};

const TRANSITIONS: Record<QueueAction, { from: QueueStatus[]; to: QueueStatus }> = {
  mark_exported: { from: ["queued", "failed"], to: "exported" },
  mark_uploaded: { from: ["exported", "failed"], to: "uploaded" },
  mark_generated: { from: ["uploaded"], to: "generated" },
  mark_failed: { from: ["uploaded"], to: "failed" },
  cancel: { from: ["queued", "exported", "uploaded", "failed", "generated"], to: "cancelled" },
};

export const QUEUE_ACTIONS: readonly QueueAction[] = [
  "mark_exported",
  "mark_uploaded",
  "mark_generated",
  "mark_failed",
  "cancel",
];

export function isQueueAction(value: unknown): value is QueueAction {
  return typeof value === "string" && (QUEUE_ACTIONS as readonly string[]).includes(value);
}

/**
 * Validate a status action against the current status and return the patch to persist.
 * `now` is injectable for deterministic tests.
 */
export function applyQueueAction(
  current: QueueStatus,
  input: QueueActionInput,
  now: string = new Date().toISOString(),
): ValidationResult<QueueActionPatch> {
  if (!isQueueAction(input.action)) {
    return { ok: false, errors: [`action must be one of: ${QUEUE_ACTIONS.join(", ")}.`] };
  }
  const action = input.action;
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(current)) {
    return {
      ok: false,
      errors: [`Cannot ${action} an entry in status "${current}".`],
    };
  }
  const errors: string[] = [];
  const portalReference = text(input.portal_reference);
  const ackNumber = text(input.ack_number) || null;
  const ackDateRaw = text(input.ack_date);
  const validUntilRaw = text(input.valid_until);
  const errorText = text(input.error);
  const reason = text(input.reason);
  const note = text(input.note) || null;

  if (action === "mark_generated") {
    if (portalReference.length < 4 || portalReference.length > 120) {
      errors.push("portal_reference (IRN or e-way bill number) is required for mark_generated.");
    }
  }
  if (action === "mark_failed" && !errorText) {
    errors.push("error is required for mark_failed.");
  }
  if (action === "cancel" && !reason) {
    errors.push("reason is required for cancel.");
  }
  let ackDate: string | null = null;
  if (ackDateRaw) {
    ackDate = validDate(ackDateRaw);
    if (!ackDate) errors.push("ack_date must be a valid YYYY-MM-DD date.");
  }
  let validUntil: string | null = null;
  if (validUntilRaw) {
    validUntil = validDate(validUntilRaw);
    if (!validUntil) errors.push("valid_until must be a valid YYYY-MM-DD date.");
  }
  if (errors.length) return { ok: false, errors };

  const generated = action === "mark_generated";
  const finalNote =
    action === "cancel" ? reason : note ?? (action === "mark_failed" ? errorText : null);
  return {
    ok: true,
    value: {
      status: rule.to,
      portalReference: generated ? portalReference : null,
      ackNumber,
      ackDate,
      validUntil,
      error: action === "mark_failed" ? errorText : null,
      note: finalNote,
      history: {
        action,
        from: current,
        to: rule.to,
        at: now,
        note: finalNote,
        portalReference: generated ? portalReference : null,
      },
    },
  };
}

function splitExclusiveTax(
  taxableMinor: number,
  ratePercent: number,
  interState: boolean,
): { cgstMinor: number; sgstMinor: number; igstMinor: number; taxMinor: number; grossMinor: number } {
  const taxMinor = Math.round((taxableMinor * ratePercent) / 100);
  if (interState) {
    return { cgstMinor: 0, sgstMinor: 0, igstMinor: taxMinor, taxMinor, grossMinor: taxableMinor + taxMinor };
  }
  const cgstMinor = Math.floor(taxMinor / 2);
  return {
    cgstMinor,
    sgstMinor: taxMinor - cgstMinor,
    igstMinor: 0,
    taxMinor,
    grossMinor: taxableMinor + taxMinor,
  };
}

export interface ManualInvoiceItemInput {
  description?: unknown;
  hsn?: unknown;
  uom?: unknown;
  quantity?: unknown;
  rate_percent?: unknown;
  taxable_minor?: unknown;
}

export interface ManualInvoiceInput {
  invoice_number?: unknown;
  invoice_date?: unknown;
  buyer_name?: unknown;
  buyer_gstin?: unknown;
  buyer_address?: unknown;
  buyer_city?: unknown;
  buyer_pincode?: unknown;
  buyer_state_code?: unknown;
  place_of_supply?: unknown;
  items?: unknown;
  freight_minor?: unknown;
}

/**
 * Build a GST outward-supply document for a manually entered B2B/B2C invoice (for invoices
 * raised outside the storefront order flow). Amounts on input items are taxable (ex-tax) values;
 * tax is added at `rate_percent` and split CGST/SGST or IGST by place of supply vs seller state.
 */
export function buildManualGstDocument(
  input: ManualInvoiceInput,
  sellerStateCode: string,
  options: { requireBuyerGstin?: boolean } = {},
): ValidationResult<GstDocument> {
  const errors: string[] = [];
  const sellerState = resolveStateCode(sellerStateCode) ?? "08";
  const invoiceNumber = text(input.invoice_number);
  if (!/^[A-Za-z0-9:._/-]{2,60}$/.test(invoiceNumber)) {
    errors.push("invoice_number is required (2-60 chars: letters, digits, : . _ / -).");
  }
  const invoiceDate = validDate(input.invoice_date);
  if (!invoiceDate) errors.push("invoice_date must be a valid YYYY-MM-DD date.");
  const parsedGstin = parseGstin(input.buyer_gstin);
  if (parsedGstin && !parsedGstin.valid) {
    errors.push("buyer_gstin is not a valid 15-character GSTIN.");
  }
  if (options.requireBuyerGstin && !parsedGstin?.valid) {
    errors.push("buyer_gstin is required for an e-invoice payload.");
  }
  const buyerPincode = text(input.buyer_pincode);
  if (!/^\d{6}$/.test(buyerPincode)) errors.push("buyer_pincode must be a 6-digit PIN code.");
  const buyerState = resolveStateCode(input.buyer_state_code);
  if (input.buyer_state_code !== undefined && input.buyer_state_code !== null && text(input.buyer_state_code) && !buyerState) {
    errors.push("buyer_state_code must be a GST state code or name.");
  }
  const posInput = resolveStateCode(input.place_of_supply);
  if (input.place_of_supply !== undefined && input.place_of_supply !== null && text(input.place_of_supply) && !posInput) {
    errors.push("place_of_supply must be a GST state code or name.");
  }
  const rawItems = Array.isArray(input.items) ? (input.items as ManualInvoiceItemInput[]) : [];
  if (!rawItems.length) errors.push("At least one item is required.");

  const gstin = parsedGstin?.valid ? parsedGstin.gstin : null;
  const posCode =
    posInput ??
    parsedGstin?.stateCode ??
    buyerState ??
    stateCodeFromPostcode(buyerPincode) ??
    sellerState;
  const interState = posCode !== sellerState;

  const lines: GstDocumentLine[] = [];
  rawItems.forEach((raw, index) => {
    const label = `Item ${index + 1}`;
    const title = text(raw.description);
    if (!title) errors.push(`${label}: description is required.`);
    const hsn = text(raw.hsn).toUpperCase();
    if (!/^[0-9A-Z]{4,8}$/.test(hsn)) errors.push(`${label}: hsn must be 4-8 alphanumeric characters.`);
    const quantity = Number(raw.quantity ?? 1);
    if (!Number.isFinite(quantity) || quantity <= 0) errors.push(`${label}: quantity must be positive.`);
    const rate = raw.rate_percent === undefined || raw.rate_percent === null ? 18 : Number(raw.rate_percent);
    if (!Number.isFinite(rate) || rate < 0 || rate > 28) errors.push(`${label}: rate_percent must be between 0 and 28.`);
    const taxable = Number(raw.taxable_minor);
    if (!Number.isInteger(taxable) || taxable <= 0) {
      errors.push(`${label}: taxable_minor must be a positive integer (paise).`);
    }
    if (errors.length) return;
    const split = splitExclusiveTax(taxable, rate, interState);
    lines.push({
      sku: `MANUAL-${index + 1}`,
      title,
      hsn,
      uom: normalizeUom(raw.uom ?? "PCS"),
      quantity,
      ratePercent: rate,
      interState,
      taxableMinor: taxable,
      cgstMinor: split.cgstMinor,
      sgstMinor: split.sgstMinor,
      igstMinor: split.igstMinor,
      cessMinor: 0,
      taxMinor: split.taxMinor,
      grossMinor: split.grossMinor,
    });
  });

  const freightRaw = Number(input.freight_minor ?? 0);
  if (!Number.isFinite(freightRaw) || freightRaw < 0 || !Number.isInteger(freightRaw)) {
    errors.push("freight_minor must be a non-negative integer (paise).");
  } else if (freightRaw > 0 && !errors.length) {
    const split = splitExclusiveTax(freightRaw, 18, interState);
    lines.push({
      sku: "FREIGHT",
      title: "Delivery charges",
      hsn: "996812",
      uom: "OTH",
      quantity: 1,
      ratePercent: 18,
      interState,
      taxableMinor: freightRaw,
      cgstMinor: split.cgstMinor,
      sgstMinor: split.sgstMinor,
      igstMinor: split.igstMinor,
      cessMinor: 0,
      taxMinor: split.taxMinor,
      grossMinor: split.grossMinor,
    });
  }
  if (errors.length) return { ok: false, errors };

  const totals = lines.reduce(
    (sum, line) => ({
      taxableMinor: sum.taxableMinor + line.taxableMinor,
      cgstMinor: sum.cgstMinor + line.cgstMinor,
      sgstMinor: sum.sgstMinor + line.sgstMinor,
      igstMinor: sum.igstMinor + line.igstMinor,
      cessMinor: 0,
      taxMinor: sum.taxMinor + line.taxMinor,
      grossMinor: sum.grossMinor + line.grossMinor,
    }),
    { taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, cessMinor: 0, taxMinor: 0, grossMinor: 0 },
  );
  const supplyType: GstSupplyType = gstin ? "B2B" : "B2C";
  return {
    ok: true,
    value: {
      orderRef: invoiceNumber,
      orderId: null,
      invoiceDate: invoiceDate!,
      supplyType,
      gstin,
      buyerName: text(input.buyer_name) || null,
      buyerAddress1: text(input.buyer_address) || null,
      buyerCity: text(input.buyer_city) || null,
      shippingPostcode: buyerPincode,
      shippingStateCode: posCode,
      placeOfSupplyCode: posCode,
      placeOfSupply: stateNameFromCode(posCode),
      interState,
      lines,
      ...totals,
    },
  };
}
