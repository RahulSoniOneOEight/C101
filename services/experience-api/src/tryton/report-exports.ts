import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import type { FinancialReports } from "./financial-reports.js";
import type { StockValuationReport } from "./stock-valuation.js";
import {
  gstHsnCsv,
  gstOutwardCsv,
  gstTaxSummaryCsv,
  type GstReturnsReport,
} from "../finance/gst-returns.js";

const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PDF_CONTENT_TYPE = "application/pdf";

export interface ReportExport {
  body: Uint8Array;
  contentType: string;
  filename: string;
}

function amount(minor: number): number {
  return Number((minor / 100).toFixed(2));
}

function inr(minor: number): string {
  return `INR ${(minor / 100).toFixed(2)}`;
}

function styleHeader(sheet: ExcelJS.Worksheet): void {
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE5E7EB" },
  };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function financialWorkbook(reports: FinancialReports): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "BazarBee finance";
  workbook.created = new Date();

  const trial = workbook.addWorksheet("Trial Balance");
  trial.columns = [
    { header: "Code", key: "code", width: 12 },
    { header: "Account", key: "name", width: 42 },
    { header: "Class", key: "class", width: 12 },
    { header: "Debit (INR)", key: "debit", width: 16 },
    { header: "Credit (INR)", key: "credit", width: 16 },
    { header: "Balance (INR)", key: "balance", width: 16 },
  ];
  trial.addRows(reports.trialBalance.rows.map(row => ({
    code: row.code,
    name: row.name,
    class: row.class,
    debit: amount(row.debitMinor),
    credit: amount(row.creditMinor),
    balance: amount(row.balanceMinor),
  })));
  trial.addRow({
    code: "",
    name: "Total",
    class: "",
    debit: amount(reports.trialBalance.totalDebitMinor),
    credit: amount(reports.trialBalance.totalCreditMinor),
    balance: amount(reports.trialBalance.differenceMinor),
  });
  trial.getRow(trial.rowCount).font = { bold: true };
  styleHeader(trial);

  const profitLoss = workbook.addWorksheet("Profit and Loss");
  profitLoss.columns = [
    { header: "Code", key: "code", width: 12 },
    { header: "Account", key: "name", width: 42 },
    { header: "Class", key: "class", width: 14 },
    { header: "Amount (INR)", key: "amount", width: 18 },
  ];
  for (const row of reports.profitLoss.incomeRows) {
    profitLoss.addRow({
      code: row.code,
      name: row.name,
      class: "income",
      amount: amount(row.creditMinor - row.debitMinor),
    });
  }
  for (const row of reports.profitLoss.expenseRows) {
    profitLoss.addRow({
      code: row.code,
      name: row.name,
      class: "expense",
      amount: amount(row.debitMinor - row.creditMinor),
    });
  }
  profitLoss.addRow({
    code: "",
    name: "Net profit",
    class: "",
    amount: amount(reports.profitLoss.netMinor),
  });
  profitLoss.getRow(profitLoss.rowCount).font = { bold: true };
  styleHeader(profitLoss);

  const balanceSheet = workbook.addWorksheet("Balance Sheet");
  balanceSheet.columns = [
    { header: "Group", key: "group", width: 16 },
    { header: "Code", key: "code", width: 12 },
    { header: "Account", key: "name", width: 42 },
    { header: "Balance (INR)", key: "balance", width: 18 },
  ];
  for (const row of reports.balanceSheet.assetRows) {
    balanceSheet.addRow({
      group: "Assets",
      code: row.code,
      name: row.name,
      balance: amount(row.balanceMinor),
    });
  }
  for (const row of reports.balanceSheet.liabilityRows) {
    balanceSheet.addRow({
      group: "Liabilities",
      code: row.code,
      name: row.name,
      balance: amount(row.balanceMinor),
    });
  }
  for (const row of reports.balanceSheet.equityRows) {
    balanceSheet.addRow({
      group: "Equity",
      code: row.code,
      name: row.name,
      balance: amount(row.balanceMinor),
    });
  }
  balanceSheet.addRow({
    group: "Equity",
    code: "",
    name: "Prior-period earnings",
    balance: amount(reports.balanceSheet.priorEarningsMinor),
  });
  balanceSheet.addRow({
    group: "Equity",
    code: "",
    name: "Profit for the period",
    balance: amount(reports.balanceSheet.periodProfitMinor),
  });
  balanceSheet.addRow({
    group: "Total",
    code: "",
    name: "Assets = Liabilities + Equity",
    balance: amount(reports.balanceSheet.differenceMinor),
  });
  balanceSheet.getRow(balanceSheet.rowCount).font = { bold: true };
  styleHeader(balanceSheet);

  const cashFlow = workbook.addWorksheet("Cash Flow");
  cashFlow.columns = [
    { header: "Activity", key: "category", width: 18 },
    { header: "Inflow (INR)", key: "inflow", width: 18 },
    { header: "Outflow (INR)", key: "outflow", width: 18 },
    { header: "Net (INR)", key: "net", width: 18 },
  ];
  cashFlow.addRows(reports.cashFlow.rows.map(row => ({
    category: row.category,
    inflow: amount(row.inflowMinor),
    outflow: amount(row.outflowMinor),
    net: amount(row.netMinor),
  })));
  cashFlow.addRow({
    category: "Opening cash",
    inflow: null,
    outflow: null,
    net: amount(reports.cashFlow.openingCashMinor),
  });
  cashFlow.addRow({
    category: "Net change",
    inflow: null,
    outflow: null,
    net: amount(reports.cashFlow.netChangeMinor),
  });
  cashFlow.addRow({
    category: "Closing cash",
    inflow: null,
    outflow: null,
    net: amount(reports.cashFlow.closingCashMinor),
  });
  cashFlow.getRow(cashFlow.rowCount).font = { bold: true };
  styleHeader(cashFlow);

  return workbook;
}

function stockWorkbook(report: StockValuationReport): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "BazarBee finance";
  workbook.created = new Date();

  const valuation = workbook.addWorksheet("Stock Valuation");
  valuation.columns = [
    { header: "SKU", key: "sku", width: 24 },
    { header: "Product", key: "name", width: 38 },
    { header: "Location", key: "location", width: 30 },
    { header: "Quantity", key: "quantity", width: 14 },
    { header: "Value (INR)", key: "value", width: 18 },
    { header: "Average cost (INR)", key: "average", width: 20 },
  ];
  for (const product of report.products) {
    if (!product.locations.length) {
      valuation.addRow({
        sku: product.sku,
        name: product.name,
        location: "",
        quantity: product.quantity,
        value: amount(product.valueMinor),
        average: product.averageCostMinor == null
          ? null
          : amount(product.averageCostMinor),
      });
      continue;
    }
    for (const location of product.locations) {
      valuation.addRow({
        sku: product.sku,
        name: product.name,
        location: location.locationName,
        quantity: location.quantity,
        value: amount(location.valueMinor),
        average: product.averageCostMinor == null
          ? null
          : amount(product.averageCostMinor),
      });
    }
  }
  valuation.addRow({
    sku: "",
    name: "Total",
    location: "",
    quantity: report.totalQuantity,
    value: amount(report.totalValueMinor),
    average: null,
  });
  valuation.getRow(valuation.rowCount).font = { bold: true };
  styleHeader(valuation);

  const reconciliation = workbook.addWorksheet("Reconciliation");
  reconciliation.columns = [
    { header: "Check", key: "check", width: 42 },
    { header: "Amount (INR)", key: "amount", width: 20 },
  ];
  reconciliation.addRows([
    { check: "Stock valuation total", amount: amount(report.totalValueMinor) },
    { check: "GL inventory 1100", amount: amount(report.glInventoryMinor) },
    { check: "Unallocated GL", amount: amount(report.unallocatedGlMinor) },
    { check: "Difference", amount: amount(report.differenceMinor) },
    { check: "Move-cost diagnostic", amount: amount(report.costLayerValueMinor) },
    { check: "Move-cost vs GL", amount: amount(report.costLayerDifferenceMinor) },
  ]);
  styleHeader(reconciliation);

  return workbook;
}

function createPdfWriter(title: string, subtitle: string) {
  let document: PDFDocument;
  let page: ReturnType<PDFDocument["addPage"]>;
  let y = 0;
  let font: Awaited<ReturnType<PDFDocument["embedFont"]>>;
  let bold: Awaited<ReturnType<PDFDocument["embedFont"]>>;

  const addPage = () => {
    page = document.addPage([841.89, 595.28]);
    y = 555;
  };
  const ensure = (height: number) => {
    if (y - height < 40) addPage();
  };
  const text = (
    value: string,
    options: { x?: number; size?: number; bold?: boolean } = {},
  ) => {
    ensure((options.size ?? 9) + 4);
    page.drawText(value.replace(/[^\x20-\x7E]/g, " "), {
      x: options.x ?? 36,
      y,
      size: options.size ?? 9,
      font: options.bold ? bold : font,
      color: rgb(0.1, 0.1, 0.1),
    });
  };
  const line = (value: string, options: { size?: number; bold?: boolean } = {}) => {
    text(value, options);
    y -= (options.size ?? 9) + 4;
  };
  const gap = (height = 10) => {
    y -= height;
  };
  const table = (
    headers: string[],
    widths: number[],
    rows: string[][],
  ) => {
    ensure(18);
    let x = 36;
    headers.forEach((header, index) => {
      page.drawText(header, {
        x,
        y,
        size: 8,
        font: bold,
        color: rgb(0.15, 0.15, 0.15),
      });
      x += widths[index];
    });
    y -= 12;
    for (const row of rows) {
      ensure(12);
      x = 36;
      row.forEach((cell, index) => {
        page.drawText(cell.replace(/[^\x20-\x7E]/g, " ").slice(0, 60), {
          x,
          y,
          size: 8,
          font,
          color: rgb(0.1, 0.1, 0.1),
        });
        x += widths[index];
      });
      y -= 11;
    }
  };

  const init = async () => {
    document = await PDFDocument.create();
    font = await document.embedFont(StandardFonts.Helvetica);
    bold = await document.embedFont(StandardFonts.HelveticaBold);
    addPage();
    line(title, { size: 16, bold: true });
    line(subtitle, { size: 9 });
    gap(6);
  };

  return {
    init,
    line,
    gap,
    table,
    save: () => document.save(),
  };
}

async function financialPdf(reports: FinancialReports): Promise<Uint8Array> {
  const pdf = createPdfWriter(
    "Financial Reports",
    `${reports.trialBalance.companyName} - ${reports.trialBalance.period}`,
  );
  await pdf.init();

  pdf.line("Trial Balance", { size: 11, bold: true });
  pdf.table(
    ["Code", "Account", "Class", "Debit", "Credit", "Balance"],
    [55, 260, 75, 90, 90, 90],
    reports.trialBalance.rows.map(row => [
      row.code,
      row.name,
      row.class,
      inr(row.debitMinor),
      inr(row.creditMinor),
      inr(row.balanceMinor),
    ]),
  );
  pdf.line(
    `Total debit ${inr(reports.trialBalance.totalDebitMinor)}  credit ${inr(
      reports.trialBalance.totalCreditMinor,
    )}  difference ${inr(reports.trialBalance.differenceMinor)}`,
    { bold: true },
  );
  pdf.gap();

  pdf.line("Profit and Loss", { size: 11, bold: true });
  pdf.table(
    ["Code", "Account", "Class", "Amount"],
    [55, 350, 110, 120],
    [
      ...reports.profitLoss.incomeRows.map(row => [
        row.code,
        row.name,
        "income",
        inr(row.creditMinor - row.debitMinor),
      ]),
      ...reports.profitLoss.expenseRows.map(row => [
        row.code,
        row.name,
        "expense",
        inr(row.debitMinor - row.creditMinor),
      ]),
    ],
  );
  pdf.line(`Net profit ${inr(reports.profitLoss.netMinor)}`, { bold: true });
  pdf.gap();

  pdf.line("Balance Sheet", { size: 11, bold: true });
  pdf.table(
    ["Group", "Code", "Account", "Balance"],
    [80, 55, 350, 120],
    [
      ...reports.balanceSheet.assetRows.map(row => [
        "Assets",
        row.code,
        row.name,
        inr(row.balanceMinor),
      ]),
      ...reports.balanceSheet.liabilityRows.map(row => [
        "Liabilities",
        row.code,
        row.name,
        inr(row.balanceMinor),
      ]),
      ...reports.balanceSheet.equityRows.map(row => [
        "Equity",
        row.code,
        row.name,
        inr(row.balanceMinor),
      ]),
      ["Equity", "", "Prior-period earnings", inr(reports.balanceSheet.priorEarningsMinor)],
      ["Equity", "", "Profit for the period", inr(reports.balanceSheet.periodProfitMinor)],
    ],
  );
  pdf.line(
    `Assets ${inr(reports.balanceSheet.totalAssetsMinor)}  liabilities ${inr(
      reports.balanceSheet.totalLiabilitiesMinor,
    )}  equity ${inr(reports.balanceSheet.totalEquityMinor)}  difference ${inr(
      reports.balanceSheet.differenceMinor,
    )}`,
    { bold: true },
  );
  pdf.gap();

  pdf.line("Cash Flow (direct)", { size: 11, bold: true });
  pdf.table(
    ["Activity", "Inflow", "Outflow", "Net"],
    [140, 150, 150, 150],
    reports.cashFlow.rows.map(row => [
      row.category,
      inr(row.inflowMinor),
      inr(row.outflowMinor),
      inr(row.netMinor),
    ]),
  );
  pdf.line(
    `Opening ${inr(reports.cashFlow.openingCashMinor)}  net ${inr(
      reports.cashFlow.netChangeMinor,
    )}  closing ${inr(reports.cashFlow.closingCashMinor)}`,
    { bold: true },
  );

  return pdf.save();
}

async function stockPdf(report: StockValuationReport): Promise<Uint8Array> {
  const pdf = createPdfWriter(
    "Stock Valuation",
    `${report.companyName} - as of ${report.asOf}`,
  );
  await pdf.init();

  const rows: string[][] = [];
  for (const product of report.products) {
    if (!product.locations.length) {
      rows.push([
        product.sku,
        product.name,
        "",
        String(product.quantity),
        inr(product.valueMinor),
      ]);
      continue;
    }
    for (const location of product.locations) {
      rows.push([
        product.sku,
        product.name,
        location.locationName,
        String(location.quantity),
        inr(location.valueMinor),
      ]);
    }
  }
  pdf.table(
    ["SKU", "Product", "Location", "Qty", "Value"],
    [100, 220, 160, 55, 110],
    rows,
  );
  pdf.line(
    `Total quantity ${report.totalQuantity}  value ${inr(report.totalValueMinor)}`,
    { bold: true },
  );
  pdf.gap();
  pdf.line("Reconciliation", { size: 11, bold: true });
  pdf.table(
    ["Check", "Amount"],
    [360, 140],
    [
      ["Stock valuation total", inr(report.totalValueMinor)],
      ["GL inventory 1100", inr(report.glInventoryMinor)],
      ["Unallocated GL", inr(report.unallocatedGlMinor)],
      ["Difference", inr(report.differenceMinor)],
      ["Move-cost diagnostic", inr(report.costLayerValueMinor)],
      ["Move-cost vs GL", inr(report.costLayerDifferenceMinor)],
    ],
  );
  pdf.line(`Tied to GL: ${report.tied ? "yes" : "no"}`, { bold: true });

  return pdf.save();
}

export async function exportFinancialReports(
  reports: FinancialReports,
  format: "xlsx" | "pdf",
): Promise<ReportExport> {
  const base = `financial-reports-${reports.trialBalance.period}`;
  if (format === "pdf") {
    return {
      body: await financialPdf(reports),
      contentType: PDF_CONTENT_TYPE,
      filename: `${base}.pdf`,
    };
  }
  const workbook = financialWorkbook(reports);
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    body: new Uint8Array(buffer as ArrayBuffer),
    contentType: XLSX_CONTENT_TYPE,
    filename: `${base}.xlsx`,
  };
}

export async function exportStockValuation(
  report: StockValuationReport,
  format: "xlsx" | "pdf",
): Promise<ReportExport> {
  const base = `stock-valuation-${report.asOf}`;
  if (format === "pdf") {
    return {
      body: await stockPdf(report),
      contentType: PDF_CONTENT_TYPE,
      filename: `${base}.pdf`,
    };
  }
  const workbook = stockWorkbook(report);
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    body: new Uint8Array(buffer as ArrayBuffer),
    contentType: XLSX_CONTENT_TYPE,
    filename: `${base}.xlsx`,
  };
}

const CSV_CONTENT_TYPE = "text/csv; charset=utf-8";

function gstWorkbook(report: GstReturnsReport): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "BazarBee finance";
  workbook.created = new Date();

  const register = workbook.addWorksheet("Outward Supplies");
  register.columns = [
    { header: "GSTIN", key: "gstin", width: 18 },
    { header: "Buyer", key: "buyer", width: 26 },
    { header: "Invoice No", key: "invoice", width: 20 },
    { header: "Invoice Date", key: "date", width: 13 },
    { header: "Type", key: "type", width: 8 },
    { header: "POS", key: "pos", width: 8 },
    { header: "Inter-state", key: "inter", width: 11 },
    { header: "SKU", key: "sku", width: 26 },
    { header: "Description", key: "desc", width: 32 },
    { header: "HSN/SAC", key: "hsn", width: 12 },
    { header: "UOM", key: "uom", width: 8 },
    { header: "Qty", key: "qty", width: 8 },
    { header: "Rate %", key: "rate", width: 8 },
    { header: "Invoice Value (INR)", key: "gross", width: 16 },
    { header: "Taxable (INR)", key: "taxable", width: 14 },
    { header: "CGST (INR)", key: "cgst", width: 12 },
    { header: "SGST (INR)", key: "sgst", width: 12 },
    { header: "IGST (INR)", key: "igst", width: 12 },
    { header: "Cess (INR)", key: "cess", width: 10 },
    { header: "Total Tax (INR)", key: "tax", width: 14 },
  ];
  for (const doc of report.documents) {
    for (const line of doc.lines) {
      register.addRow({
        gstin: doc.gstin ?? "",
        buyer: doc.buyerName ?? "",
        invoice: doc.orderRef,
        date: doc.invoiceDate,
        type: doc.supplyType,
        pos: doc.placeOfSupplyCode,
        inter: doc.interState ? "Y" : "N",
        sku: line.sku,
        desc: line.title,
        hsn: line.hsn,
        uom: line.uom,
        qty: line.quantity,
        rate: line.ratePercent,
        gross: amount(line.grossMinor),
        taxable: amount(line.taxableMinor),
        cgst: amount(line.cgstMinor),
        sgst: amount(line.sgstMinor),
        igst: amount(line.igstMinor),
        cess: amount(line.cessMinor),
        tax: amount(line.taxMinor),
      });
    }
  }
  register.addRow({
    invoice: "Total",
    gross: amount(report.totals.grossMinor),
    taxable: amount(report.totals.taxableMinor),
    cgst: amount(report.totals.cgstMinor),
    sgst: amount(report.totals.sgstMinor),
    igst: amount(report.totals.igstMinor),
    cess: amount(report.totals.cessMinor),
    tax: amount(report.totals.taxMinor),
  });
  register.getRow(register.rowCount).font = { bold: true };
  for (const col of ["gross", "taxable", "cgst", "sgst", "igst", "cess", "tax"]) {
    register.getColumn(col).numFmt = "#,##0.00";
  }
  styleHeader(register);

  const hsn = workbook.addWorksheet("HSN Summary");
  hsn.columns = [
    { header: "HSN/SAC", key: "hsn", width: 14 },
    { header: "UOM", key: "uom", width: 8 },
    { header: "Rate %", key: "rate", width: 8 },
    { header: "Quantity", key: "qty", width: 12 },
    { header: "Lines", key: "lines", width: 8 },
    { header: "Taxable (INR)", key: "taxable", width: 16 },
    { header: "CGST (INR)", key: "cgst", width: 12 },
    { header: "SGST (INR)", key: "sgst", width: 12 },
    { header: "IGST (INR)", key: "igst", width: 12 },
    { header: "Cess (INR)", key: "cess", width: 10 },
    { header: "Total Tax (INR)", key: "tax", width: 14 },
    { header: "Gross Value (INR)", key: "gross", width: 16 },
  ];
  for (const row of report.hsnSummary) {
    hsn.addRow({
      hsn: row.hsn,
      uom: row.uom,
      rate: row.ratePercent,
      qty: row.quantity,
      lines: row.lineCount,
      taxable: amount(row.taxableMinor),
      cgst: amount(row.cgstMinor),
      sgst: amount(row.sgstMinor),
      igst: amount(row.igstMinor),
      cess: amount(row.cessMinor),
      tax: amount(row.taxMinor),
      gross: amount(row.grossMinor),
    });
  }
  const hsnTotals = report.hsnSummary.reduce(
    (sum, row) => {
      sum.taxable += row.taxableMinor;
      sum.cgst += row.cgstMinor;
      sum.sgst += row.sgstMinor;
      sum.igst += row.igstMinor;
      sum.cess += row.cessMinor;
      sum.tax += row.taxMinor;
      sum.gross += row.grossMinor;
      return sum;
    },
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, tax: 0, gross: 0 },
  );
  hsn.addRow({
    hsn: "Total",
    taxable: amount(hsnTotals.taxable),
    cgst: amount(hsnTotals.cgst),
    sgst: amount(hsnTotals.sgst),
    igst: amount(hsnTotals.igst),
    cess: amount(hsnTotals.cess),
    tax: amount(hsnTotals.tax),
    gross: amount(hsnTotals.gross),
  });
  hsn.getRow(hsn.rowCount).font = { bold: true };
  for (const col of ["taxable", "cgst", "sgst", "igst", "cess", "tax", "gross"]) {
    hsn.getColumn(col).numFmt = "#,##0.00";
  }
  styleHeader(hsn);

  const tax = workbook.addWorksheet("Tax Summary (3B)");
  tax.columns = [
    { header: "Section", key: "section", width: 46 },
    { header: "Rate %", key: "rate", width: 8 },
    { header: "Lines", key: "lines", width: 8 },
    { header: "Taxable (INR)", key: "taxable", width: 16 },
    { header: "CGST (INR)", key: "cgst", width: 12 },
    { header: "SGST (INR)", key: "sgst", width: 12 },
    { header: "IGST (INR)", key: "igst", width: 12 },
    { header: "Cess (INR)", key: "cess", width: 10 },
    { header: "Total Tax (INR)", key: "tax", width: 14 },
    { header: "Gross Value (INR)", key: "gross", width: 16 },
  ];
  for (const row of report.taxSummary.byRate) {
    tax.addRow({
      section: report.taxSummary.section,
      rate: row.ratePercent,
      lines: row.lineCount,
      taxable: amount(row.taxableMinor),
      cgst: amount(row.cgstMinor),
      sgst: amount(row.sgstMinor),
      igst: amount(row.igstMinor),
      cess: amount(row.cessMinor),
      tax: amount(row.taxMinor),
      gross: amount(row.grossMinor),
    });
  }
  const taxTotals = report.taxSummary.totals;
  tax.addRow({
    section: "Total",
    lines: report.totals.lineCount,
    taxable: amount(taxTotals.taxableMinor),
    cgst: amount(taxTotals.cgstMinor),
    sgst: amount(taxTotals.sgstMinor),
    igst: amount(taxTotals.igstMinor),
    cess: amount(taxTotals.cessMinor),
    tax: amount(taxTotals.taxMinor),
    gross: amount(taxTotals.grossMinor),
  });
  tax.getRow(tax.rowCount).font = { bold: true };
  for (const col of ["taxable", "cgst", "sgst", "igst", "cess", "tax", "gross"]) {
    tax.getColumn(col).numFmt = "#,##0.00";
  }
  styleHeader(tax);

  return workbook;
}

export async function exportGstReturns(
  report: GstReturnsReport,
  format: "xlsx" | "csv" | "hsn-csv" | "tax-csv",
): Promise<ReportExport> {
  if (format === "csv") {
    return {
      body: new TextEncoder().encode(gstOutwardCsv(report)),
      contentType: CSV_CONTENT_TYPE,
      filename: `gstr1-outward-supplies-${report.period}.csv`,
    };
  }
  if (format === "hsn-csv") {
    return {
      body: new TextEncoder().encode(gstHsnCsv(report)),
      contentType: CSV_CONTENT_TYPE,
      filename: `gstr1-hsn-summary-${report.period}.csv`,
    };
  }
  if (format === "tax-csv") {
    return {
      body: new TextEncoder().encode(gstTaxSummaryCsv(report)),
      contentType: CSV_CONTENT_TYPE,
      filename: `gstr3b-outward-tax-${report.period}.csv`,
    };
  }
  const workbook = gstWorkbook(report);
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    body: new Uint8Array(buffer as ArrayBuffer),
    contentType: XLSX_CONTENT_TYPE,
    filename: `gst-returns-${report.period}.xlsx`,
  };
}
