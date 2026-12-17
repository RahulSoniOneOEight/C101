import { describe, expect, test } from "bun:test";
import {
  applyQueueAction,
  buildEinvoicePayload,
  buildEwayPayload,
  buildManualGstDocument,
  evaluateDocumentEligibility,
  goodsValueMinor,
  portalDate,
  sellerProfileFromEnv,
  validateSellerProfile,
  type SellerProfile,
} from "./e-invoice.js";
import { buildGstReturns, type GstOrderInput } from "./gst-returns.js";

const SELLER: SellerProfile = {
  gstin: "08AAACB1234F1Z5",
  legalName: "BazarBee Trading",
  tradeName: "BazarBee",
  address1: "1 Market Road",
  address2: null,
  city: "Banswara",
  pin: "327001",
  stateCode: "08",
};

const BUYER_RAJ = "08ABCDE1234F1Z5";
const BUYER_KAR = "29ABCDE1234F1Z6";

function manualDoc(overrides: Record<string, unknown> = {}) {
  const built = buildManualGstDocument(
    {
      invoice_number: "INV-2026-001",
      invoice_date: "2026-12-18",
      buyer_name: "Acme Traders",
      buyer_gstin: BUYER_RAJ,
      buyer_address: "12 MG Road",
      buyer_city: "Jaipur",
      buyer_pincode: "302001",
      items: [
        { description: "Motor Run Capacitor", hsn: "8532", uom: "piece", quantity: 2, rate_percent: 18, taxable_minor: 100000 },
      ],
      freight_minor: 5000,
      ...overrides,
    },
    "08",
  );
  if (!built.ok) throw new Error(`manual doc invalid: ${built.errors.join("; ")}`);
  return built.value;
}

describe("seller profile", () => {
  test("defaults from environment and validates a stored profile", () => {
    const defaults = sellerProfileFromEnv({});
    expect(defaults.legalName).toBe("BazarBee Trading");
    expect(defaults.city).toBe("Banswara");
    expect(defaults.stateCode).toBe("08");
    expect(defaults.gstin).toBe("");

    const valid = validateSellerProfile({
      gstin: SELLER.gstin,
      legal_name: "BazarBee Trading",
      trade_name: "BazarBee",
      address1: "1 Market Road",
      city: "Banswara",
      pin: "327001",
      state_code: "Rajasthan",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value).toMatchObject({ gstin: SELLER.gstin, stateCode: "08", pin: "327001" });
    }

    const mismatch = validateSellerProfile({
      gstin: BUYER_KAR,
      legal_name: "X",
      address1: "Y",
      city: "Z",
      pin: "560001",
      state_code: "08",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.errors.join(" ")).toContain("does not match");

    const bad = validateSellerProfile({ gstin: "BAD", pin: "12" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe("e-invoice / e-way eligibility", () => {
  test("B2B invoice with HSN and PIN is e-invoice eligible; e-way depends on value", () => {
    const small = manualDoc();
    const smallEligibility = evaluateDocumentEligibility(small);
    expect(smallEligibility.einvoice).toEqual({
      applicable: true,
      reason: "Eligible: B2B supply with recipient GSTIN.",
    });
    expect(smallEligibility.eway.applicable).toBe(false);
    expect(smallEligibility.eway.reason).toContain("below the ₹50000.00 e-way threshold");
    expect(smallEligibility.eway.goodsValueMinor).toBe(118000);

    const large = manualDoc({
      invoice_number: "INV-2026-002",
      items: [
        { description: "Wire Bundle", hsn: "8544", quantity: 1, rate_percent: 18, taxable_minor: 5_000_000 },
      ],
      freight_minor: 0,
    });
    const largeEligibility = evaluateDocumentEligibility(large);
    expect(largeEligibility.einvoice.applicable).toBe(true);
    expect(largeEligibility.eway.applicable).toBe(true);
    expect(largeEligibility.eway.goodsValueMinor).toBe(5_900_000);
    expect(goodsValueMinor(manualDoc())).toBe(118000);
  });

  test("B2C supplies are not e-invoice eligible; missing HSN or PIN blocks both", () => {
    const b2c = manualDoc({ buyer_gstin: null, buyer_pincode: "560001" });
    expect(b2c.supplyType).toBe("B2C");
    expect(b2c.placeOfSupplyCode).toBe("29");
    expect(evaluateDocumentEligibility(b2c).einvoice).toEqual({
      applicable: false,
      reason: "B2C supply — recipient GSTIN not available.",
    });

    // A storefront order with no HSN and no province gets flagged as ineligible for both.
    const orders: GstOrderInput[] = [
      {
        orderRef: "ORD-1",
        date: "2026-12-10T00:00:00.000Z",
        buyerName: "No HSN",
        gstin: BUYER_RAJ,
        shippingPostcode: "302001",
        lines: [
          { sku: "SKU-X", title: "Mystery", hsn: null, uom: "PCS", quantity: 1, grossMinor: 6_000_000, ratePercent: 18 },
        ],
      },
    ];
    const report = buildGstReturns(orders, { period: "2026-12", sellerStateCode: "08" });
    expect(report.documents[0].supplyType).toBe("B2B");
    const eligibility = evaluateDocumentEligibility(report.documents[0]);
    expect(eligibility.einvoice.applicable).toBe(false);
    expect(eligibility.einvoice.reason).toContain("HSN/SAC missing");
    expect(eligibility.eway.applicable).toBe(false);
    expect(eligibility.eway.reason).toContain("HSN/SAC missing");

    // High-value B2C with valid HSN and PIN is e-way eligible.
    const courier = manualDoc({
      invoice_number: "INV-B2C-BIG",
      buyer_gstin: null,
      buyer_pincode: "560001",
      items: [{ description: "Cement Bags", hsn: "2523", quantity: 10, rate_percent: 28, taxable_minor: 5_000_000 }],
      freight_minor: 0,
    });
    const courierEligibility = evaluateDocumentEligibility(courier);
    expect(courierEligibility.einvoice.applicable).toBe(false);
    expect(courierEligibility.eway.applicable).toBe(true);
  });
});

describe("IRP e-invoice payload", () => {
  test("builds the v1.1 payload for an intra-state B2B invoice", () => {
    const doc = manualDoc();
    const payload = buildEinvoicePayload(doc, SELLER) as Record<string, any>;
    expect(payload.Version).toBe("1.1");
    expect(payload.TranDtls).toEqual({ TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" });
    expect(payload.DocDtls).toEqual({ Typ: "INV", No: "INV-2026-001", Dt: "18/12/2026" });
    expect(payload.SellerDtls).toMatchObject({
      Gstin: SELLER.gstin,
      LglNm: "BazarBee Trading",
      TrdNm: "BazarBee",
      Addr1: "1 Market Road",
      Loc: "Banswara",
      Pin: 327001,
      Stcd: "08",
    });
    expect(payload.BuyerDtls).toEqual({
      Gstin: BUYER_RAJ,
      LglNm: "Acme Traders",
      Pos: "08",
      Addr1: "12 MG Road",
      Loc: "Jaipur",
      Pin: 302001,
      Stcd: "08",
    });
    expect(payload.ItemList).toHaveLength(2);
    expect(payload.ItemList[0]).toMatchObject({
      SlNo: "1",
      PrdDesc: "Motor Run Capacitor",
      IsServc: "N",
      HsnCd: "8532",
      Qty: 2,
      Unit: "PCS",
      UnitPrice: 500,
      TotAmt: 1180,
      TaxableVal: 1000,
      GstRate: 18,
      CgstAmt: 90,
      SgstAmt: 90,
      IgstAmt: 0,
    });
    expect(payload.ItemList[1]).toMatchObject({
      IsServc: "Y",
      HsnCd: "996812",
      TaxableVal: 50,
      CgstAmt: 4.5,
      SgstAmt: 4.5,
    });
    expect(payload.ValDtls).toEqual({
      AssVal: 1050,
      CgstVal: 94.5,
      SgstVal: 94.5,
      IgstVal: 0,
      CessVal: 0,
      Discount: 0,
      TotInvVal: 1239,
    });
  });

  test("inter-state B2B invoice carries IGST only and rejects invalid inputs", () => {
    const doc = manualDoc({
      buyer_gstin: BUYER_KAR,
      buyer_pincode: "560001",
      place_of_supply: "29",
      freight_minor: 0,
    });
    const payload = buildEinvoicePayload(doc, SELLER) as Record<string, any>;
    expect(payload.BuyerDtls.Pos).toBe("29");
    expect(payload.BuyerDtls.Stcd).toBe("29");
    expect(payload.BuyerDtls.Pin).toBe(560001);
    expect(payload.ItemList[0]).toMatchObject({ CgstAmt: 0, SgstAmt: 0, IgstAmt: 180 });
    expect(payload.ValDtls).toMatchObject({ IgstVal: 180, TotInvVal: 1180, CgstVal: 0, SgstVal: 0 });

    const b2c = manualDoc({ buyer_gstin: null });
    expect(() => buildEinvoicePayload(b2c, SELLER)).toThrow("B2B supply");
    expect(() =>
      buildEinvoicePayload(doc, { ...SELLER, gstin: "INVALID" }),
    ).toThrow("Seller GSTIN");
  });
});

describe("e-way bill payload", () => {
  test("builds a URP consignment payload for high-value B2C", () => {
    const doc = manualDoc({
      invoice_number: "INV-B2C-BIG",
      buyer_name: "Ravi Kumar",
      buyer_gstin: null,
      buyer_pincode: "560001",
      items: [{ description: "Cement Bags", hsn: "2523", quantity: 10, rate_percent: 28, taxable_minor: 5_000_000 }],
      freight_minor: 0,
    });
    const payload = buildEwayPayload(doc, SELLER) as Record<string, any>;
    expect(payload.version).toBe("1.0.0621");
    expect(payload.supplyType).toBe("O");
    expect(payload.subSupplyType).toBe("1");
    expect(payload.docType).toBe("INV");
    expect(payload.docNo).toBe("INV-B2C-BIG");
    expect(payload.docDate).toBe("18/12/2026");
    expect(payload.fromGstin).toBe(SELLER.gstin);
    expect(payload.fromStateCode).toBe(8);
    expect(payload.fromPincode).toBe(327001);
    expect(payload.toGstin).toBe("URP");
    expect(payload.toTrdName).toBe("Ravi Kumar");
    expect(payload.toPincode).toBe(560001);
    expect(payload.toStateCode).toBe(29);
    expect(payload.totalValue).toBe(50000);
    expect(payload.igstValue).toBe(14000);
    expect(payload.totInvValue).toBe(64000);
    expect(payload.itemList).toEqual([
      {
        itemNo: 1,
        productName: "Cement Bags",
        productDesc: "Cement Bags",
        hsnCode: 2523,
        quantity: 10,
        qtyUnit: "PCS",
        taxableAmount: 50000,
        gstRate: 28,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 28,
        cessRate: 0,
      },
    ]);
  });
});

describe("manual GST document builder", () => {
  test("validates invoice fields, items, HSN and GSTIN", () => {
    const bad = buildManualGstDocument(
      {
        invoice_number: "x",
        invoice_date: "2026-02-31",
        buyer_gstin: "BAD",
        buyer_pincode: "12",
        items: [
          { description: "", hsn: "12", quantity: 0, rate_percent: 40, taxable_minor: 10.5 },
        ],
      },
      "08",
      { requireBuyerGstin: true },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.errors.join(" | ");
      expect(text).toContain("invoice_number");
      expect(text).toContain("invoice_date");
      expect(text).toContain("buyer_gstin");
      expect(text).toContain("buyer_pincode");
      expect(text).toContain("Item 1: description");
      expect(text).toContain("Item 1: hsn");
      expect(text).toContain("Item 1: quantity");
      expect(text).toContain("Item 1: rate_percent");
      expect(text).toContain("Item 1: taxable_minor");
    }
    const noItems = buildManualGstDocument(
      { invoice_number: "INV-1", invoice_date: "2026-12-18", buyer_pincode: "302001", items: [] },
      "08",
    );
    expect(noItems.ok).toBe(false);
    const requireGstin = buildManualGstDocument(
      {
        invoice_number: "INV-2",
        invoice_date: "2026-12-18",
        buyer_pincode: "302001",
        items: [{ description: "Item", hsn: "8532", quantity: 1, rate_percent: 18, taxable_minor: 1000 }],
      },
      "08",
      { requireBuyerGstin: true },
    );
    expect(requireGstin.ok).toBe(false);
  });
});

describe("queue status state machine", () => {
  const now = "2026-12-18T10:00:00.000Z";
  test("walks queued -> exported -> uploaded -> generated", () => {
    const exported = applyQueueAction("queued", { action: "mark_exported", note: "downloaded" }, now);
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error("expected ok");
    expect(exported.value.status).toBe("exported");
    expect(exported.value.error).toBeNull();
    expect(exported.value.history).toMatchObject({
      action: "mark_exported",
      from: "queued",
      to: "exported",
      at: now,
      note: "downloaded",
    });

    const uploaded = applyQueueAction("exported", { action: "mark_uploaded" }, now);
    expect(uploaded.ok && uploaded.value.status).toBe("uploaded");

    const missingRef = applyQueueAction("uploaded", { action: "mark_generated" }, now);
    expect(missingRef.ok).toBe(false);
    if (!missingRef.ok) expect(missingRef.errors.join(" ")).toContain("portal_reference");

    const generated = applyQueueAction(
      "uploaded",
      {
        action: "mark_generated",
        portal_reference: "IRN-1234567890",
        ack_number: "112233445566",
        ack_date: "2026-12-18",
        valid_until: "2026-12-19",
      },
      now,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("expected ok");
    expect(generated.value.status).toBe("generated");
    expect(generated.value).toMatchObject({
      portalReference: "IRN-1234567890",
      ackNumber: "112233445566",
      ackDate: "2026-12-18",
      validUntil: "2026-12-19",
    });
  });

  test("handles failure, retry and cancellation rules", () => {
    const failed = applyQueueAction("uploaded", { action: "mark_failed", error: "IRP rejected: invalid HSN" }, now);
    expect(failed.ok).toBe(true);
    if (failed.ok) {
      expect(failed.value.status).toBe("failed");
      expect(failed.value.error).toBe("IRP rejected: invalid HSN");
      expect(failed.value.note).toBe("IRP rejected: invalid HSN");
    }
    const noError = applyQueueAction("uploaded", { action: "mark_failed" }, now);
    expect(noError.ok).toBe(false);
    // Retry path: failed can be exported or uploaded again.
    expect(applyQueueAction("failed", { action: "mark_exported" }, now).ok).toBe(true);
    expect(applyQueueAction("failed", { action: "mark_uploaded" }, now).ok).toBe(true);
    // Invalid transition.
    const skip = applyQueueAction("queued", { action: "mark_generated", portal_reference: "IRN-1" }, now);
    expect(skip.ok).toBe(false);
    if (!skip.ok) expect(skip.errors.join(" ")).toContain("Cannot mark_generated");
    // Cancel requires a reason and is allowed from most states.
    expect(applyQueueAction("uploaded", { action: "cancel" }, now).ok).toBe(false);
    const cancelled = applyQueueAction("generated", { action: "cancel", reason: "buyer cancelled" }, now);
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) {
      expect(cancelled.value.status).toBe("cancelled");
      expect(cancelled.value.note).toBe("buyer cancelled");
    }
    expect(applyQueueAction("cancelled", { action: "cancel", reason: "again" }, now).ok).toBe(false);
    // Bad dates and unknown action.
    expect(
      applyQueueAction("uploaded", { action: "mark_generated", portal_reference: "IRN-1", ack_date: "18-12-2026" }, now).ok,
    ).toBe(false);
    expect(applyQueueAction("queued", { action: "nope" }, now).ok).toBe(false);
  });

  test("formats portal dates", () => {
    expect(portalDate("2026-12-08")).toBe("08/12/2026");
    expect(portalDate("2026-12-08T10:00:00.000Z")).toBe("08/12/2026");
  });
});
