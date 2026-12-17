import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface CodStatementPdfLine {
  order_group_id: string;
  invoice_ref: string | null;
  goods_minor: number;
  commission_minor: number;
  gst_on_commission_minor: number;
  tcs_minor: number;
  cod_fee_minor: number;
  adjustments_minor: number;
  amount_due_minor: number;
}

export interface CodStatementPdfReceipt {
  id?: string;
  amount_minor: number;
  reference: string;
  note?: string | null;
  received_at?: string | null;
}

export interface CodStatementPdfInput {
  statement_number: string;
  seller_id: string;
  period: string;
  currency: string;
  status: string;
  order_count: number;
  goods_minor: number;
  commission_minor: number;
  gst_on_commission_minor: number;
  tcs_minor: number;
  cod_fee_minor: number;
  adjustments_minor: number;
  amount_due_minor: number;
  carry_forward_minor: number;
  total_outstanding_minor: number;
  paid_minor: number;
  balance_minor: number;
  period_closed: boolean;
  tcs_default_rate_applied?: boolean;
  receipts: CodStatementPdfReceipt[];
  lines: CodStatementPdfLine[];
}

function money(minor: number, currency = "INR"): string {
  const value = (Number(minor) || 0) / 100;
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value).toFixed(2);
  const [whole, fraction] = absolute.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${currency} ${grouped}.${fraction}`;
}

function clean(value: unknown): string {
  return String(value ?? "").replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
}

function clip(value: unknown, max: number): string {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** Build a printable PDF statement of a seller's COD dues and receipts for one period. */
export async function buildCodStatementPdf(input: CodStatementPdfInput): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const dark = rgb(0.07, 0.09, 0.15);
  const muted = rgb(0.42, 0.45, 0.52);
  const lineColor = rgb(0.85, 0.87, 0.9);
  const width = 595.28;
  const height = 841.89;
  const margin = 40;
  const contentWidth = width - margin * 2;
  let page = document.addPage();
  page.setSize(width, height);
  let y = height - margin;

  const ensure = (needed: number) => {
    if (y - needed < 50) {
      page = document.addPage();
      page.setSize(width, height);
      y = height - margin;
    }
  };
  const text = (
    value: string,
    x: number,
    options: { size?: number; bold?: boolean; color?: typeof dark } = {},
  ) => {
    page.drawText(clean(value), {
      x,
      y,
      size: options.size ?? 9,
      font: options.bold ? bold : font,
      color: options.color ?? dark,
    });
  };
  const rule = () => {
    page.drawLine({
      start: { x: margin, y },
      end: { x: margin + contentWidth, y },
      thickness: 0.6,
      color: lineColor,
    });
  };

  text("BazarBee COD Dues Statement", margin, { size: 16, bold: true });
  y -= 16;
  text(`Statement ${input.statement_number} · Period ${input.period} · Currency ${input.currency}`, margin, {
    size: 9,
    color: muted,
  });
  y -= 13;
  text(
    `Seller ${input.seller_id} · Status ${input.status} · Period ${input.period_closed ? "closed" : "open"} · ${input.order_count} collected order(s)`,
    margin,
    { size: 9, color: muted },
  );
  y -= 18;

  // Summary block
  const summaryRows: Array<[string, number, boolean?]> = [
    ["Goods value (commission base)", input.goods_minor],
    ["Commission", input.commission_minor],
    ["GST on commission", input.gst_on_commission_minor],
    ["TCS", input.tcs_minor],
    ["COD fee", input.cod_fee_minor],
    ["Adjustments", input.adjustments_minor],
    ["Dues raised this period", input.amount_due_minor, true],
    ["Carry-forward from earlier periods", input.carry_forward_minor],
    ["Total outstanding before receipts", input.total_outstanding_minor, true],
    ["Receipts recorded", input.paid_minor],
    ["Balance outstanding", input.balance_minor, true],
  ];
  for (const [label, value, strong] of summaryRows) {
    ensure(14);
    text(label, margin, { size: 9, bold: strong });
    const printed = money(value, input.currency);
    const valueWidth = (strong ? bold : font).widthOfTextAtSize(clean(printed), 9);
    page.drawText(clean(printed), {
      x: margin + contentWidth - valueWidth,
      y,
      size: 9,
      font: strong ? bold : font,
      color: dark,
    });
    y -= 13;
  }
  if (input.tcs_default_rate_applied) {
    ensure(14);
    text("Note: TCS on at least one order uses the 18% default rate (product TCS rate not set).", margin, {
      size: 8,
      color: muted,
    });
    y -= 12;
  }
  y -= 6;

  // Dues lines
  ensure(24);
  text(`Dues lines (${input.lines.length})`, margin, { size: 11, bold: true });
  y -= 14;
  const lineColumns = [90, 65, 60, 50, 50, 50, 45, 35, 70];
  const lineHeaders = ["Order group", "Invoice", "Goods", "Comm", "GST", "TCS", "Fee", "Adj", "Due"];
  const drawHeaderRow = (headers: string[], columns: number[]) => {
    ensure(16);
    let x = margin;
    for (let index = 0; index < headers.length; index += 1) {
      const value = headers[index];
      const size = 7.5;
      const alignRight = index >= 2;
      const textWidth = bold.widthOfTextAtSize(clean(value), size);
      page.drawText(clean(value), {
        x: alignRight ? x + columns[index] - textWidth : x,
        y,
        size,
        font: bold,
        color: dark,
      });
      x += columns[index];
    }
    y -= 4;
    rule();
    y -= 10;
  };
  drawHeaderRow(lineHeaders, lineColumns);
  for (const line of input.lines) {
    ensure(13);
    const cells = [
      clip(line.order_group_id, 18),
      clip(line.invoice_ref ?? "-", 14),
      money(line.goods_minor),
      money(line.commission_minor),
      money(line.gst_on_commission_minor),
      money(line.tcs_minor),
      money(line.cod_fee_minor),
      money(line.adjustments_minor),
      money(line.amount_due_minor),
    ];
    let x = margin;
    for (let index = 0; index < cells.length; index += 1) {
      const size = 7.5;
      const value = clean(cells[index]);
      const textWidth = font.widthOfTextAtSize(value, size);
      page.drawText(value, {
        x: index >= 2 ? x + lineColumns[index] - textWidth - 2 : x,
        y,
        size,
        font,
        color: dark,
      });
      x += lineColumns[index];
    }
    y -= 11;
    rule();
    y -= 3;
  }
  y -= 9;

  // Receipts
  ensure(24);
  text(`Receipts recorded (${input.receipts.length})`, margin, { size: 11, bold: true });
  y -= 14;
  const receiptColumns = [95, 140, 75, 205];
  if (input.receipts.length === 0) {
    text("No receipts recorded for this period.", margin, { size: 8.5, color: muted });
    y -= 14;
  } else {
    drawHeaderRow(["Received at", "Reference", "Amount", "Note"], receiptColumns);
    for (const receipt of input.receipts) {
      ensure(13);
      const received = receipt.received_at ? clean(receipt.received_at).slice(0, 10) : "-";
      const cells = [
        received,
        clip(receipt.reference, 28),
        money(receipt.amount_minor),
        clip(receipt.note ?? "", 46),
      ];
      let x = margin;
      for (let index = 0; index < cells.length; index += 1) {
        const size = 8;
        const value = clean(cells[index]);
        const textWidth = font.widthOfTextAtSize(value, size);
        page.drawText(value, {
          x: index === 2 ? x + receiptColumns[index] - textWidth - 2 : x,
          y,
          size,
          font,
          color: dark,
        });
        x += receiptColumns[index];
      }
      y -= 11;
      rule();
      y -= 3;
    }
  }
  y -= 12;
  ensure(28);
  text(
    `Generated ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC from the BazarBee COD dues ledger. This is a statement explaining dues and receipts, not a payment instruction.`,
    margin,
    { size: 7.5, color: muted },
  );

  return document.save();
}
