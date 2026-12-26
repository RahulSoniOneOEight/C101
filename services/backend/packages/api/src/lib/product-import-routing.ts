import {
  DEFAULT_PICKUP_HOURS,
  pickupAddressFingerprint,
  validatePickupAddress,
  type PickupAddressInput,
} from "./product-fulfilment";
import type {
  PickupCoverageRowRecord,
  PickupPointRecord,
} from "./pickup-points";

export const PICKUP_ROUTING_COLUMNS = [
  "seller",
  "variant_sku",
  "pickup_service_pincodes",
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
  "active",
] as const;

export const MAX_SERVICE_PINCODES_PER_ROW = 500;

export type RoutingImportRow = Record<string, string | undefined>;

export type RoutingRowIssue = { column: string; message: string };

export type RoutingParsedRow = {
  line: number;
  sellerRaw: string;
  sku: string | null;
  address: PickupAddressInput | null;
  addressFingerprint: string;
  defaultRoute: boolean;
  pincodes: string[];
  active: boolean;
  errors: RoutingRowIssue[];
};

export type RoutingSellerLookup = {
  id: string;
  name: string;
  handle?: string | null;
};

export type RoutingCatalogOffer = {
  sku: string | null;
  seller_id: string | null;
  product_id: string | null;
};

export type RoutingPlanRow = RoutingParsedRow & {
  sellerId: string | null;
  sellerName: string;
  sellerCode: string;
  skuValid: boolean;
};

export type RoutingPlanInput = {
  rows: RoutingImportRow[];
  sellers: RoutingSellerLookup[];
  offers: RoutingCatalogOffer[];
  /**
   * Pickup addresses supplied by product CSV rows, used only to detect conflicts
   * with explicit routing default rows. Never written as coverage.
   */
  productPickupAddresses?: Map<string, PickupAddressInput>;
  /** Optional CSV line number per row (header = line 1); defaults to index + 2. */
  lineNumbers?: number[];
};

export type RoutingPlanResult = {
  rows: RoutingPlanRow[];
  sellerIds: string[];
  routeRows: number;
  defaultRows: number;
  totalPincodes: number;
  errors: Array<{ row: number; column: string; message: string }>;
  warnings: string[];
};

const clean = (value: unknown) => String(value ?? "").trim();

export function parseServicePincodes(raw: unknown): {
  pincodes: string[];
  defaultRoute: boolean;
  errors: string[];
} {
  const text = clean(raw);
  const errors: string[] = [];
  if (!text) {
    return { pincodes: [], defaultRoute: true, errors: [] };
  }
  const tokens = text
    .split(/[,|]/)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return { pincodes: [], defaultRoute: true, errors: [] };
  }
  const seen = new Set<string>();
  for (const token of tokens) {
    const compact = token.replace(/\s+/g, "");
    const range = compact.match(/^(\d{6})-(\d{6})$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start > end) {
        errors.push(
          `pickup_service_pincodes range "${token}" must start at a lower pincode than it ends.`,
        );
        continue;
      }
      if (end - start + 1 > MAX_SERVICE_PINCODES_PER_ROW) {
        errors.push(
          `pickup_service_pincodes range "${token}" expands to more than ${MAX_SERVICE_PINCODES_PER_ROW} pincodes in one row.`,
        );
        continue;
      }
      for (let value = start; value <= end; value += 1) {
        seen.add(String(value).padStart(6, "0"));
        if (seen.size > MAX_SERVICE_PINCODES_PER_ROW) break;
      }
    } else if (/^\d{6}$/.test(compact)) {
      seen.add(compact);
    } else {
      errors.push(
        `pickup_service_pincodes "${token}" must be a six-digit pincode or a range like 302001-302020.`,
      );
    }
    if (seen.size > MAX_SERVICE_PINCODES_PER_ROW) {
      errors.push(
        `pickup_service_pincodes expands to more than ${MAX_SERVICE_PINCODES_PER_ROW} pincodes in one row.`,
      );
      break;
    }
  }
  return {
    pincodes: [...seen].sort(),
    defaultRoute: false,
    errors,
  };
}

export function parseRoutingActive(raw: unknown): {
  active: boolean;
  error: string | null;
} {
  const text = clean(raw).toLowerCase();
  if (!text || ["true", "1", "yes", "y", "active"].includes(text)) {
    return { active: true, error: null };
  }
  if (["false", "0", "no", "n", "inactive"].includes(text)) {
    return { active: false, error: null };
  }
  return {
    active: true,
    error: "active must be yes/no, true/false, 1/0 or active/inactive.",
  };
}

export function parseRoutingRow(row: RoutingImportRow, line: number): RoutingParsedRow {
  const errors: RoutingRowIssue[] = [];
  const sellerRaw = clean(
    row.seller ?? row.seller_code ?? row.seller_handle ?? row.seller_id,
  );
  const skuRaw = clean(row.variant_sku ?? row.sku);
  const sku = skuRaw ? skuRaw.toUpperCase() : null;
  const serviceRaw =
    row.pickup_service_pincodes ?? row.service_pincodes ?? "";
  const service = parseServicePincodes(serviceRaw);
  for (const message of service.errors) {
    errors.push({ column: "pickup_service_pincodes", message });
  }
  const active = parseRoutingActive(row.active);
  if (active.error) errors.push({ column: "active", message: active.error });
  if (!sellerRaw) {
    errors.push({ column: "seller", message: "seller is required." });
  }

  const validated = validatePickupAddress({
    point_name: row.pickup_point_name ?? row.point_name,
    address_1: row.pickup_address_1 ?? row.address_1,
    address_2: row.pickup_address_2 ?? row.address_2,
    city: row.pickup_city ?? row.city,
    state: row.pickup_state ?? row.state,
    pincode: row.pickup_pincode ?? row.point_pincode,
    phone: row.pickup_phone ?? row.phone,
    hours: row.pickup_hours ?? row.hours,
  });
  if (!validated.value) {
    for (const message of validated.errors) {
      errors.push({ column: "pickup_address", message });
    }
  }

  return {
    line,
    sellerRaw,
    sku,
    address: validated.value,
    addressFingerprint: validated.value
      ? pickupAddressFingerprint(validated.value)
      : "",
    defaultRoute: service.defaultRoute,
    pincodes: service.pincodes,
    active: active.active,
    errors,
  };
}

function resolveSeller(
  raw: string,
  sellers: RoutingSellerLookup[],
): RoutingSellerLookup | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return (
    sellers.find((seller) => seller.id.toLowerCase() === key) ??
    sellers.find(
      (seller) => (seller.handle ?? "").trim().toLowerCase() === key,
    ) ??
    sellers.find((seller) => seller.name.trim().toLowerCase() === key) ??
    null
  );
}

/**
 * Validate pickup pincode routing rows before any write.
 *
 * Rules:
 * - seller must exist (name, handle or id); variant_sku must belong to that seller.
 * - address fields use the same rules as the product CSV pickup address.
 * - pickup_service_pincodes: six-digit pincodes or ranges, comma/pipe separated,
 *   max 500 expanded pincodes per row. Blank = default fallback route.
 * - same seller + SKU + pincode mapped to two different addresses is rejected.
 * - more than one blank-service-pincodes default for the same seller + SKU with
 *   different addresses is rejected (ambiguous default).
 * - an explicit routing default for a seller + SKU and a product CSV pickup
 *   address for the same seller + SKU must match when both are present. The
 *   product address is only a conflict check and never becomes coverage.
 */
export function validateRoutingRows(input: RoutingPlanInput): RoutingPlanResult {
  const sellers = input.sellers ?? [];
  const offerKeys = new Set(
    (input.offers ?? [])
      .filter((offer) => offer?.seller_id && offer?.sku)
      .map(
        (offer) =>
          `${String(offer.seller_id)}|${String(offer.sku).trim().toUpperCase()}`,
      ),
  );
  const rows: RoutingPlanRow[] = input.rows.map((raw, index) =>
    planSingleRoutingRow(
      raw,
      input.lineNumbers?.[index] ?? index + 2,
      sellers,
      offerKeys,
    ),
  );

  const errors: Array<{ row: number; column: string; message: string }> = [];
  const warnings: string[] = [];

  const pushError = (row: RoutingPlanRow, column: string, message: string) => {
    row.errors.push({ column, message });
  };

  // Cross-row validation per seller + SKU (or seller-level "*").
  type ScopeState = {
    defaults: Map<string, { line: number; row: RoutingPlanRow }>;
    pincodes: Map<string, { fingerprint: string; line: number }>;
  };
  const scopes = new Map<string, ScopeState>();
  const scopeFor = (row: RoutingPlanRow): ScopeState => {
    const key = `${row.sellerId ?? `raw:${row.sellerRaw.toLowerCase()}`}|${row.sku ?? "*"}`;
    const existing = scopes.get(key);
    if (existing) return existing;
    const created: ScopeState = { defaults: new Map(), pincodes: new Map() };
    scopes.set(key, created);
    return created;
  };

  for (const row of rows) {
    if (!row.sellerId || !row.address) continue;
    const state = scopeFor(row);
    if (row.defaultRoute) {
      state.defaults.set(row.addressFingerprint, {
        line: row.line,
        row,
      });
      if (state.defaults.size > 1) {
        pushError(
          row,
          "pickup_service_pincodes",
          "Ambiguous default: more than one row leaves pickup_service_pincodes blank for this seller/SKU with different addresses. Keep one default or make the addresses identical.",
        );
      }
    } else {
      for (const pincode of row.pincodes) {
        const previous = state.pincodes.get(pincode);
        if (previous && previous.fingerprint !== row.addressFingerprint) {
          pushError(
            row,
            "pickup_service_pincodes",
            `Pincode ${pincode} is mapped to a different pickup address on line ${previous.line}.`,
          );
        } else if (!previous) {
          state.pincodes.set(pincode, {
            fingerprint: row.addressFingerprint,
            line: row.line,
          });
        }
      }
    }
  }

  // Product CSV pickup address vs explicit SKU routing-default conflict.
  if (input.productPickupAddresses) {
    for (const [scopeKey, address] of input.productPickupAddresses) {
      const separator = scopeKey.indexOf("|");
      if (separator <= 0) continue;
      const sellerId = scopeKey.slice(0, separator);
      const sku = scopeKey.slice(separator + 1).toUpperCase();
      const state = scopes.get(`${sellerId}|${sku}`);
      if (!state || state.defaults.size === 0) continue;
      const productFingerprint = pickupAddressFingerprint(address);
      const conflicting = [...state.defaults.values()].find(
        (entry) => entry.row.addressFingerprint !== productFingerprint,
      );
      if (conflicting) {
        pushError(
          conflicting.row,
          "pickup_service_pincodes",
          `Pickup default conflicts with the product row pickup address for ${sku}. Use the same address in both files, or remove the routing default row if no SKU default is intended.`,
        );
      }
    }
  }

  const validRows = rows.filter(
    (row) => row.errors.length === 0 && row.sellerId && row.address,
  );
  const sellerIds = [
    ...new Set(
      validRows.map((row) => row.sellerId as string).filter(Boolean),
    ),
  ];
  for (const row of rows) {
    for (const issue of row.errors) {
      errors.push({ row: row.line, column: issue.column, message: issue.message });
    }
  }
  const routeRows = validRows.filter((row) => !row.defaultRoute).length;
  const defaultRows = validRows.filter((row) => row.defaultRoute).length;
  const totalPincodes = validRows.reduce(
    (sum, row) => sum + row.pincodes.length,
    0,
  );

  return {
    rows,
    sellerIds,
    routeRows,
    defaultRows,
    totalPincodes,
    errors,
    warnings,
  };
}

function planSingleRoutingRow(
  raw: RoutingImportRow,
  line: number,
  sellers: RoutingSellerLookup[],
  offerKeys: Set<string>,
): RoutingPlanRow {
  const parsed = parseRoutingRow(raw, line);
  const seller = resolveSeller(parsed.sellerRaw, sellers);
  const errors = [...parsed.errors];
  let skuValid = true;
  if (!seller && parsed.sellerRaw) {
    errors.push({
      column: "seller",
      message: `Seller "${parsed.sellerRaw}" was not found by name, handle or id.`,
    });
  }
  if (seller && parsed.sku) {
    if (!offerKeys.has(`${seller.id}|${parsed.sku}`)) {
      skuValid = false;
      errors.push({
        column: "variant_sku",
        message: `SKU "${parsed.sku}" was not found for seller "${seller.name}".`,
      });
    }
  }
  return {
    ...parsed,
    errors,
    sellerId: seller?.id ?? null,
    sellerName: seller?.name ?? parsed.sellerRaw,
    sellerCode: seller?.handle ?? seller?.id ?? parsed.sellerRaw,
    skuValid,
  };
}

/** Key used to match a product CSV pickup address to routing scopes. */
export function routingScopeKey(sellerId: string, sku: string): string {
  return `${sellerId}|${sku.trim().toUpperCase()}`;
}

/** Compress sorted pincodes into comma-separated runs, e.g. "302001-302020,327001". */
export function compressPincodeRanges(pincodes: string[]): string {
  const unique = [...new Set(pincodes.filter((p) => /^\d{6}$/.test(p)))].sort();
  if (unique.length === 0) return "";
  const parts: string[] = [];
  let start = unique[0];
  let previous = unique[0];
  const flush = () => {
    if (start === previous) parts.push(start);
    else parts.push(`${start}-${previous}`);
  };
  for (let index = 1; index < unique.length; index += 1) {
    const current = unique[index];
    if (Number(current) === Number(previous) + 1) {
      previous = current;
      continue;
    }
    flush();
    start = current;
    previous = current;
  }
  flush();
  return parts.join(",");
}

export function splitPincodesForRoutingRows(pincodes: string[]): string[][] {
  const unique = [...new Set(pincodes.filter((p) => /^\d{6}$/.test(p)))].sort();
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += MAX_SERVICE_PINCODES_PER_ROW) {
    chunks.push(unique.slice(index, index + MAX_SERVICE_PINCODES_PER_ROW));
  }
  return chunks;
}

export type RoutingExportRow = {
  seller: string;
  variant_sku: string;
  pickup_service_pincodes: string;
  pickup_point_name: string;
  pickup_address_1: string;
  pickup_address_2: string;
  pickup_city: string;
  pickup_state: string;
  pickup_pincode: string;
  pickup_phone: string;
  pickup_hours: string;
  active: string;
};

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Group pickup_coverage rows into companion routing CSV rows.
 * Default rows (customer_pincode NULL) export with blank pickup_service_pincodes.
 * Pincode routes are grouped per seller + SKU + point + active and compressed
 * into ranges; groups over the per-row cap are split across multiple rows.
 */
export function buildPickupRoutingExportRows(input: {
  coverage: PickupCoverageRowRecord[];
  sellerLabels: Map<string, string>;
}): RoutingExportRow[] {
  type Group = {
    sellerId: string;
    sku: string;
    point: PickupPointRecord;
    active: boolean;
    pincodes: Set<string>;
    hasDefault: boolean;
  };
  const groups = new Map<string, Group>();
  for (const row of input.coverage) {
    const point = row.point;
    if (!point) continue;
    const sku = row.sku ? row.sku.trim().toUpperCase() : "";
    const key = `${row.seller_id}|${sku}|${point.id}|${row.active ? "1" : "0"}`;
    const group =
      groups.get(key) ??
      ({
        sellerId: row.seller_id,
        sku,
        point,
        active: row.active === true,
        pincodes: new Set<string>(),
        hasDefault: false,
      } as Group);
    if (row.customer_pincode) {
      if (/^\d{6}$/.test(row.customer_pincode)) group.pincodes.add(row.customer_pincode);
    } else {
      group.hasDefault = true;
    }
    groups.set(key, group);
  }

  const out: RoutingExportRow[] = [];
  const sorted = [...groups.values()].sort((left, right) => {
    const sellerCompare = left.sellerId.localeCompare(right.sellerId);
    if (sellerCompare !== 0) return sellerCompare;
    const skuCompare = left.sku.localeCompare(right.sku);
    if (skuCompare !== 0) return skuCompare;
    return left.point.id.localeCompare(right.point.id);
  });
  const baseRow = (
    group: Group,
    servicePincodes: string,
  ): RoutingExportRow => ({
    seller: input.sellerLabels.get(group.sellerId) ?? group.sellerId,
    variant_sku: group.sku,
    pickup_service_pincodes: servicePincodes,
    pickup_point_name: group.point.name,
    pickup_address_1: group.point.address_1,
    pickup_address_2: group.point.address_2 ?? "",
    pickup_city: group.point.city,
    pickup_state: group.point.state,
    pickup_pincode: group.point.pincode,
    pickup_phone: group.point.phone ?? "",
    pickup_hours: group.point.hours || DEFAULT_PICKUP_HOURS,
    active: group.active ? "yes" : "no",
  });
  for (const group of sorted) {
    if (group.hasDefault) {
      out.push(baseRow(group, ""));
    }
    if (group.pincodes.size > 0) {
      for (const chunk of splitPincodesForRoutingRows([...group.pincodes])) {
        out.push(baseRow(group, compressPincodeRanges(chunk)));
      }
    }
  }
  return out;
}

export function pickupRoutingRowsToCsv(rows: RoutingExportRow[]): string {
  const lines = [PICKUP_ROUTING_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      PICKUP_ROUTING_COLUMNS.map((column) =>
        csvCell(String(row[column] ?? "")),
      ).join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function pickupRoutingCsvTemplate(withExample = false): string {
  const header = PICKUP_ROUTING_COLUMNS.join(",");
  if (!withExample) return `${header}\n`;
  return [
    header,
    'BuildMaster Supplies,ANKUR-CEMENT-SHEET-2-0MTR,"302001-302020",Jaipur Main,12 Industrial Area,,Jaipur,Rajasthan,302001,9876543210,10:00-19:00,yes',
    'BuildMaster Supplies,ANKUR-CEMENT-SHEET-2-0MTR,"327001,327002",Banswara Depot,Main Market,,Banswara,Rajasthan,303302,9460021729,10:00-19:00,yes',
    'BuildMaster Supplies,,"302001-302020",Jaipur Main,12 Industrial Area,,Jaipur,Rajasthan,302001,9876543210,10:00-19:00,yes',
  ].join("\n") + "\n";
}
