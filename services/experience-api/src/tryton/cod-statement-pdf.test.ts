import { describe, expect, test } from "bun:test";
import { buildCodStatementPdf, type CodStatementPdfInput } from "./cod-statement-pdf.js";

const sample: CodStatementPdfInput = {
  statement_number: "COD-2026-12-SELLER01",
  seller_id: "sel_seller01",
  period: "2026-12",
  currency: "INR",
  status: "part-paid",
  order_count: 2,
  goods_minor: 500000,
  commission_minor: 15000,
  gst_on_commission_minor: 2700,
  tcs_minor: 2500,
  cod_fee_minor: 1000,
  adjustments_minor: 0,
  amount_due_minor: 21200,
  carry_forward_minor: 5000,
  total_outstanding_minor: 26200,
  paid_minor: 10000,
  balance_minor: 16200,
  period_closed: false,
  tcs_default_rate_applied: true,
  receipts: [
    { amount_minor: 10000, reference: "UPI-123456", note: "Partial receipt", received_at: "2026-12-18T10:00:00.000Z" },
  ],
  lines: [
    {
      order_group_id: "og_0001",
      invoice_ref: "INV-1001",
      goods_minor: 300000,
      commission_minor: 9000,
      gst_on_commission_minor: 1620,
      tcs_minor: 1500,
      cod_fee_minor: 500,
      adjustments_minor: 0,
      amount_due_minor: 12620,
    },
    {
      order_group_id: "og_0002",
      invoice_ref: null,
      goods_minor: 200000,
      commission_minor: 6000,
      gst_on_commission_minor: 1080,
      tcs_minor: 1000,
      cod_fee_minor: 500,
      adjustments_minor: 0,
      amount_due_minor: 8580,
    },
  ],
};

describe("COD statement PDF", () => {
  test("builds a valid PDF for a seller statement with lines and receipts", async () => {
    const pdf = await buildCodStatementPdf(sample);
    expect(pdf).toBeInstanceOf(Uint8Array);
    expect(pdf.length).toBeGreaterThan(800);
    const header = Buffer.from(pdf.slice(0, 5)).toString("ascii");
    expect(header).toBe("%PDF-");
    const tail = Buffer.from(pdf.slice(-20)).toString("ascii");
    expect(tail).toContain("%%EOF");
  });

  test("handles statements with no receipts and unicode characters safely", async () => {
    const pdf = await buildCodStatementPdf({
      ...sample,
      seller_id: "sel_ünicode",
      receipts: [],
      paid_minor: 0,
      balance_minor: 26200,
      lines: [{ ...sample.lines[0], order_group_id: "og_✓1" }],
    });
    expect(pdf.length).toBeGreaterThan(600);
    expect(Buffer.from(pdf.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });
});
