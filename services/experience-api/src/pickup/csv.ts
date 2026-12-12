export type PickupCsvError = {
  line: number;
  column: string;
  value: string;
  message: string;
};

export type ParsedPickupPoint = {
  line: number;
  sellerCode: string;
  pointCode: string;
  name: string;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  pointPincode: string;
  phone: string | null;
  hours: string;
  active: boolean;
};

export type ParsedPickupCoverage = {
  line: number;
  sellerCode: string;
  /** null means the seller+pincode (or seller global) default. */
  sku: string | null;
  /** null means the seller global default. */
  customerPincode: string | null;
  pointCode: string;
  active: boolean;
};

export type PickupCsvParse<T> = {
  rows: T[];
  errors: PickupCsvError[];
};

type CsvRecord = { line: number; cells: string[] };

const POINT_HEADERS: Record<string, string[]> = {
  seller_code: ["seller_code", "seller_handle", "seller_id", "seller"],
  point_code: ["point_code", "pickup_point_code", "code"],
  point_name: ["point_name", "pickup_point_name", "name"],
  address_1: ["address_1", "address", "street"],
  address_2: ["address_2", "landmark"],
  city: ["city"],
  state: ["state", "province"],
  point_pincode: ["point_pincode", "pickup_pincode", "pincode", "postal_code"],
  phone: ["phone", "pickup_phone", "contact_phone"],
  hours: ["hours", "pickup_hours", "timings", "opening_hours"],
  active: ["active", "enabled"],
};

const COVERAGE_HEADERS: Record<string, string[]> = {
  seller_code: ["seller_code", "seller_handle", "seller_id", "seller"],
  sku: ["sku", "seller_sku", "variant_sku"],
  customer_pincode: [
    "customer_pincode",
    "buyer_pincode",
    "delivery_pincode",
    "pincode",
    "postal_code",
  ],
  point_code: ["point_code", "pickup_point_code", "pickup_code"],
  active: ["active", "enabled"],
};

function stripBom(value: string): string {
  return value.replace(/^\uFEFF/, "");
}

function normalizeHeader(value: string): string {
  return stripBom(value)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/**
 * Small RFC-4180-style parser. It supports quoted fields, escaped quotes and
 * newlines inside quoted cells, which is what spreadsheet exports produce.
 */
function parseCsvRecords(raw: string): {
  headers: string[];
  records: CsvRecord[];
  errors: PickupCsvError[];
} {
  const text = stripBom(raw);
  const errors: PickupCsvError[] = [];
  const rows: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;

  const pushCell = () => {
    cells.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    if (cells.some((value) => value.trim() !== "")) {
      rows.push({ line: rowLine, cells });
    }
    cells = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      pushCell();
      continue;
    }
    if (char === "\r") continue;
    if (char === "\n") {
      pushRow();
      line += 1;
      rowLine = line;
      continue;
    }
    cell += char;
  }
  pushRow();

  if (rows.length === 0) {
    return {
      headers: [],
      records: [],
      errors: [{ line: 1, column: "", value: "", message: "The CSV is empty." }],
    };
  }

  const headers = rows[0].cells.map(normalizeHeader);
  const seen = new Set<string>();
  for (const [index, header] of headers.entries()) {
    if (!header) {
      errors.push({
        line: rows[0].line,
        column: `column ${index + 1}`,
        value: rows[0].cells[index] ?? "",
        message: "Header names cannot be empty.",
      });
      continue;
    }
    if (seen.has(header)) {
      errors.push({
        line: rows[0].line,
        column: header,
        value: header,
        message: `Duplicate header '${header}'.`,
      });
    }
    seen.add(header);
  }

  return { headers, records: rows.slice(1), errors };
}

function columnIndex(
  headers: string[],
  aliases: string[],
): number {
  for (const alias of aliases) {
    const index = headers.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
}

function cellAt(record: CsvRecord, index: number): string {
  return index >= 0 ? (record.cells[index] ?? "").trim() : "";
}

function ensurePointHeaders(headers: string[]): string[] {
  const required: Array<[string, string[]]> = [
    ["seller_code", POINT_HEADERS.seller_code],
    ["point_code", POINT_HEADERS.point_code],
    ["point_name", POINT_HEADERS.point_name],
    ["address_1", POINT_HEADERS.address_1],
    ["city", POINT_HEADERS.city],
    ["state", POINT_HEADERS.state],
    ["point_pincode", POINT_HEADERS.point_pincode],
    ["hours", POINT_HEADERS.hours],
  ];
  return required
    .filter(([, aliases]) => columnIndex(headers, aliases) < 0)
    .map(([name]) => name);
}

function ensureCoverageHeaders(headers: string[]): string[] {
  const required: Array<[string, string[]]> = [
    ["seller_code", COVERAGE_HEADERS.seller_code],
    ["point_code", COVERAGE_HEADERS.point_code],
  ];
  return required
    .filter(([, aliases]) => columnIndex(headers, aliases) < 0)
    .map(([name]) => name);
}

function normalizePincode(value: string): string | null {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  return /^\d{6}$/.test(digits) ? digits : null;
}

function parseActive(
  value: string,
  line: number,
  errors: PickupCsvError[],
): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized || ["true", "1", "yes", "y", "active"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "n", "inactive"].includes(normalized)) {
    return false;
  }
  errors.push({
    line,
    column: "active",
    value,
    message: "active must be true/false, 1/0, yes/no or active/inactive.",
  });
  return false;
}

function normalizeSku(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "*") return null;
  return trimmed.toUpperCase();
}

function normalizeCustomerPincode(
  value: string,
  line: number,
  errors: PickupCsvError[],
): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "*") return null;
  const pincode = normalizePincode(trimmed);
  if (!pincode) {
    errors.push({
      line,
      column: "customer_pincode",
      value,
      message: "customer_pincode must be six digits or * for the seller default.",
    });
    return null;
  }
  return pincode;
}

export function parsePickupPointsCsv(raw: string): PickupCsvParse<ParsedPickupPoint> {
  const parsed = parseCsvRecords(raw);
  const errors = [...parsed.errors];
  const missing = ensurePointHeaders(parsed.headers);
  if (missing.length) {
    return {
      rows: [],
      errors: [
        ...errors,
        {
          line: 1,
          column: missing.join(", "),
          value: parsed.headers.join(","),
          message: `Missing required column(s): ${missing.join(", ")}.`,
        },
      ],
    };
  }

  const sellerIndex = columnIndex(parsed.headers, POINT_HEADERS.seller_code);
  const codeIndex = columnIndex(parsed.headers, POINT_HEADERS.point_code);
  const nameIndex = columnIndex(parsed.headers, POINT_HEADERS.point_name);
  const address1Index = columnIndex(parsed.headers, POINT_HEADERS.address_1);
  const address2Index = columnIndex(parsed.headers, POINT_HEADERS.address_2);
  const cityIndex = columnIndex(parsed.headers, POINT_HEADERS.city);
  const stateIndex = columnIndex(parsed.headers, POINT_HEADERS.state);
  const pincodeIndex = columnIndex(parsed.headers, POINT_HEADERS.point_pincode);
  const phoneIndex = columnIndex(parsed.headers, POINT_HEADERS.phone);
  const hoursIndex = columnIndex(parsed.headers, POINT_HEADERS.hours);
  const activeIndex = columnIndex(parsed.headers, POINT_HEADERS.active);

  const rows: ParsedPickupPoint[] = [];
  const seen = new Map<string, number>();
  for (const record of parsed.records) {
    const sellerCode = cellAt(record, sellerIndex);
    const pointCode = cellAt(record, codeIndex);
    const name = cellAt(record, nameIndex);
    const address1 = cellAt(record, address1Index);
    const address2 = cellAt(record, address2Index);
    const city = cellAt(record, cityIndex);
    const state = cellAt(record, stateIndex);
    const pointPincode = normalizePincode(cellAt(record, pincodeIndex));
    const phone = cellAt(record, phoneIndex);
    const hours = cellAt(record, hoursIndex);
    const active = parseActive(cellAt(record, activeIndex), record.line, errors);

    if (!sellerCode) {
      errors.push({
        line: record.line,
        column: "seller_code",
        value: sellerCode,
        message: "seller_code is required.",
      });
      continue;
    }
    if (!pointCode) {
      errors.push({
        line: record.line,
        column: "point_code",
        value: pointCode,
        message: "point_code is required.",
      });
      continue;
    }
    if (!name || !address1 || !city || !state || !hours) {
      errors.push({
        line: record.line,
        column: "point",
        value: "",
        message: "point_name, address_1, city, state and hours are required.",
      });
      continue;
    }
    if (!pointPincode) {
      errors.push({
        line: record.line,
        column: "point_pincode",
        value: cellAt(record, pincodeIndex),
        message: "point_pincode must be six digits.",
      });
      continue;
    }
    const key = `${sellerCode.toLowerCase()}|${pointCode.toLowerCase()}`;
    const previous = seen.get(key);
    if (previous !== undefined) {
      errors.push({
        line: record.line,
        column: "point_code",
        value: pointCode,
        message: `Duplicate pickup point; first defined on line ${previous}.`,
      });
      continue;
    }
    seen.set(key, record.line);
    rows.push({
      line: record.line,
      sellerCode,
      pointCode,
      name,
      address1,
      address2: address2 || null,
      city,
      state,
      pointPincode,
      phone: phone || null,
      hours,
      active,
    });
  }
  return { rows, errors };
}

export function parsePickupCoverageCsv(
  raw: string,
): PickupCsvParse<ParsedPickupCoverage> {
  const parsed = parseCsvRecords(raw);
  const errors = [...parsed.errors];
  const missing = ensureCoverageHeaders(parsed.headers);
  if (missing.length) {
    return {
      rows: [],
      errors: [
        ...errors,
        {
          line: 1,
          column: missing.join(", "),
          value: parsed.headers.join(","),
          message: `Missing required column(s): ${missing.join(", ")}.`,
        },
      ],
    };
  }

  const sellerIndex = columnIndex(parsed.headers, COVERAGE_HEADERS.seller_code);
  const skuIndex = columnIndex(parsed.headers, COVERAGE_HEADERS.sku);
  const pincodeIndex = columnIndex(
    parsed.headers,
    COVERAGE_HEADERS.customer_pincode,
  );
  const pointIndex = columnIndex(parsed.headers, COVERAGE_HEADERS.point_code);
  const activeIndex = columnIndex(parsed.headers, COVERAGE_HEADERS.active);

  const rows: ParsedPickupCoverage[] = [];
  const seen = new Map<string, number>();
  for (const record of parsed.records) {
    const sellerCode = cellAt(record, sellerIndex);
    const sku = normalizeSku(cellAt(record, skuIndex));
    const rawCustomerPincode = cellAt(record, pincodeIndex);
    const customerPincode = normalizeCustomerPincode(
      rawCustomerPincode,
      record.line,
      errors,
    );
    const pointCode = cellAt(record, pointIndex);
    const active = parseActive(cellAt(record, activeIndex), record.line, errors);

    if (!sellerCode) {
      errors.push({
        line: record.line,
        column: "seller_code",
        value: sellerCode,
        message: "seller_code is required.",
      });
      continue;
    }
    if (!pointCode) {
      errors.push({
        line: record.line,
        column: "point_code",
        value: pointCode,
        message: "point_code is required.",
      });
      continue;
    }
    if (
      rawCustomerPincode &&
      rawCustomerPincode !== "*" &&
      customerPincode === null
    ) {
      continue;
    }
    const key = `${sellerCode.toLowerCase()}|${sku ?? "*"}|${customerPincode ?? "*"}`;
    const previous = seen.get(key);
    if (previous !== undefined) {
      errors.push({
        line: record.line,
        column: "seller_code,sku,customer_pincode",
        value: `${sellerCode},${sku ?? "*"},${customerPincode ?? "*"}`,
        message: `Duplicate coverage key; first defined on line ${previous}.`,
      });
      continue;
    }
    seen.set(key, record.line);
    rows.push({
      line: record.line,
      sellerCode,
      sku,
      customerPincode,
      pointCode,
      active,
    });
  }
  return { rows, errors };
}

export function pickupPointsCsvTemplate(): string {
  return [
    "seller_code,point_code,point_name,address_1,address_2,city,state,point_pincode,phone,hours,active",
    "buildmaster-supplies,banswara-main,BuildMaster Banswara,12 Industrial Area,,Banswara,Rajasthan,327001,9876543210,10:00-19:00,true",
  ].join("\n");
}

export function pickupCoverageCsvTemplate(): string {
  return [
    "seller_code,sku,customer_pincode,point_code,active",
    "buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main,true",
    "buildmaster-supplies,*,327001,banswara-main,true",
    "buildmaster-supplies,*,*,banswara-main,true",
  ].join("\n");
}
