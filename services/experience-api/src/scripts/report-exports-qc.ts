import ExcelJS from "exceljs";

const base = (process.env.EXPERIENCE_API_URL ?? "http://127.0.0.1:9020").replace(/\/$/, "");
const secret = process.env.BUILDKART_ADMIN_SERVICE_SECRET ?? "";
if (!secret) throw new Error("BUILDKART_ADMIN_SERVICE_SECRET is required");

async function download(path: string): Promise<{
  status: number;
  contentType: string;
  disposition: string | null;
  buffer: Buffer;
}> {
  const response = await fetch(`${base}${path}`, {
    headers: {
      "x-buildkart-admin-service-secret": secret,
      "x-operator-user-id": "qc.export",
    },
  });
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    disposition: response.headers.get("content-disposition"),
    buffer: Buffer.from(await response.arrayBuffer()),
  };
}

async function checkWorkbook(path: string): Promise<{
  status: number;
  contentType: string;
  disposition: string | null;
  bytes: number;
  sheets: Array<{ name: string; rows: number }>;
}> {
  const file = await download(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
  return {
    status: file.status,
    contentType: file.contentType,
    disposition: file.disposition,
    bytes: file.buffer.length,
    sheets: workbook.worksheets.map(sheet => ({
      name: sheet.name,
      rows: sheet.rowCount,
    })),
  };
}

async function checkPdf(path: string): Promise<{
  status: number;
  contentType: string;
  disposition: string | null;
  bytes: number;
  magic: string;
}> {
  const file = await download(path);
  return {
    status: file.status,
    contentType: file.contentType,
    disposition: file.disposition,
    bytes: file.buffer.length,
    magic: file.buffer.subarray(0, 4).toString("latin1"),
  };
}

const run = async () => {
  const financialXlsx = await checkWorkbook(
    "/v1/admin/finance/reports/financials/export?period=2026-12&company=BazarBee%20India&format=xlsx",
  );
  const financialPdf = await checkPdf(
    "/v1/admin/finance/reports/financials/export?period=2026-12&company=BazarBee%20India&format=pdf",
  );
  const stockXlsx = await checkWorkbook(
    "/v1/admin/finance/reports/stock-valuation/export?company=BazarBee%20Trading&as_of=2026-12-31&format=xlsx",
  );
  const stockPdf = await checkPdf(
    "/v1/admin/finance/reports/stock-valuation/export?company=BazarBee%20Trading&as_of=2026-12-31&format=pdf",
  );

  const result = { financialXlsx, financialPdf, stockXlsx, stockPdf };
  console.log(JSON.stringify(result, null, 2));

  const problems: string[] = [];
  for (const [label, file] of [
    ["financial xlsx", financialXlsx],
    ["stock xlsx", stockXlsx],
  ] as const) {
    if (file.status !== 200) problems.push(`${label} status ${file.status}`);
    if (!file.contentType.includes("spreadsheetml")) {
      problems.push(`${label} content-type ${file.contentType}`);
    }
    if (!file.disposition?.includes(".xlsx")) problems.push(`${label} filename`);
    if (!file.sheets.length) problems.push(`${label} has no sheets`);
  }
  for (const [label, file] of [
    ["financial pdf", financialPdf],
    ["stock pdf", stockPdf],
  ] as const) {
    if (file.status !== 200) problems.push(`${label} status ${file.status}`);
    if (file.contentType !== "application/pdf") {
      problems.push(`${label} content-type ${file.contentType}`);
    }
    if (file.magic !== "%PDF") problems.push(`${label} magic ${file.magic}`);
    if (file.bytes < 1000) problems.push(`${label} too small (${file.bytes})`);
  }
  const financialSheets = financialXlsx.sheets.map(sheet => sheet.name);
  if (!financialSheets.includes("Trial Balance")) {
    problems.push("financial xlsx missing Trial Balance");
  }
  const stockSheets = stockXlsx.sheets.map(sheet => sheet.name);
  if (!stockSheets.includes("Reconciliation")) {
    problems.push("stock xlsx missing Reconciliation");
  }
  console.log("RESULT", JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
