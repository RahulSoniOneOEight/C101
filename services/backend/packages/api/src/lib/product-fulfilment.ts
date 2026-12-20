/**
 * Product-level fulfilment policy contract (Medusa side).
 *
 * The product policy lives in `metadata.buildkart_fulfilment`:
 *   { version: 1, mode: "both" | "delivery_only" | "pickup_only",
 *     pickup_point_by_seller: { [seller_id]: pickup_point_id } }
 *
 * Pickup addresses never live in Medusa metadata. They stay in the Experience API
 * pickup-point register (`pickup_point`), which is the single address authority.
 *
 * Keep the pure parsing/validation rules in sync with
 * `services/experience-api/src/catalogue/product-fulfilment.ts`.
 */

export const PRODUCT_FULFILMENT_METADATA_KEY = "buildkart_fulfilment";
export const PRODUCT_FULFILMENT_VERSION = 1 as const;
/** Marker sent to the Experience API readiness check for a pending replacement point. */
export const PENDING_PICKUP_POINT = "__pending_new__";

export type FulfilmentReadinessIssue = {
  code: string;
  message: string;
  seller_id?: string;
  sku?: string;
};

export type FulfilmentReadinessResult = {
  ok: boolean;
  blockers: FulfilmentReadinessIssue[];
  warnings: FulfilmentReadinessIssue[];
};

export const PRODUCT_FULFILMENT_MODES = [
  "both",
  "delivery_only",
  "pickup_only",
] as const;

export type ProductFulfilmentMode = (typeof PRODUCT_FULFILMENT_MODES)[number];

export type ProductFulfilmentConfig = {
  version: 1;
  mode: ProductFulfilmentMode;
  pickup_point_by_seller: Record<string, string>;
};

export type ProductFulfilmentParse =
  | { ok: true; explicit: boolean; config: ProductFulfilmentConfig }
  | { ok: false; error: string };

export const PICKUP_CSV_COLUMNS = [
  "fulfilment_mode",
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
] as const;

/** Columns removed from the bulk CSV; files still carrying them are rejected. */
export const REMOVED_PICKUP_CSV_COLUMNS = [
  "pickup_address_action",
  "pickup_point_code",
] as const;

export const PICKUP_ADDRESS_FIELDS = [
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
] as const;

export const DEFAULT_PICKUP_HOURS = "10:00-19:00";

/** Indian states and union territories (canonical spellings used by the pickup register). */
export const INDIAN_STATES_AND_UTS = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
] as const;

const STATE_LOOKUP = new Map(
  INDIAN_STATES_AND_UTS.map((state) => [state.trim().toLowerCase(), state]),
);

export function canonicalIndianState(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  return STATE_LOOKUP.get(text.toLowerCase()) ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function defaultProductFulfilment(): ProductFulfilmentConfig {
  return { version: PRODUCT_FULFILMENT_VERSION, mode: "both", pickup_point_by_seller: {} };
}

/**
 * Parse `metadata.buildkart_fulfilment`.
 *
 * Missing metadata means `both` (backwards compatible). A present but malformed or
 * unsupported record is an explicit configuration error and never silently becomes `both`.
 */
export function parseProductFulfilmentMetadata(metadata: unknown): ProductFulfilmentParse {
  if (!isPlainObject(metadata)) {
    return {
      ok: true,
      explicit: false,
      config: defaultProductFulfilment(),
    };
  }
  if (!(PRODUCT_FULFILMENT_METADATA_KEY in metadata)) {
    return {
      ok: true,
      explicit: false,
      config: defaultProductFulfilment(),
    };
  }
  const raw = metadata[PRODUCT_FULFILMENT_METADATA_KEY];
  if (raw === null || raw === undefined) {
    return {
      ok: true,
      explicit: false,
      config: defaultProductFulfilment(),
    };
  }
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: `${PRODUCT_FULFILMENT_METADATA_KEY} must be an object.`,
    };
  }
  if (raw.version !== undefined && raw.version !== PRODUCT_FULFILMENT_VERSION) {
    return {
      ok: false,
      error: `${PRODUCT_FULFILMENT_METADATA_KEY}.version ${String(raw.version)} is not supported.`,
    };
  }
  const mode = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "";
  if (!(PRODUCT_FULFILMENT_MODES as readonly string[]).includes(mode)) {
    return {
      ok: false,
      error: `${PRODUCT_FULFILMENT_METADATA_KEY}.mode must be both, delivery_only or pickup_only.`,
    };
  }
  const picks: Record<string, string> = {};
  const rawPicks = raw.pickup_point_by_seller;
  if (rawPicks !== undefined && rawPicks !== null) {
    if (!isPlainObject(rawPicks)) {
      return {
        ok: false,
        error: `${PRODUCT_FULFILMENT_METADATA_KEY}.pickup_point_by_seller must be an object.`,
      };
    }
    for (const [sellerId, pointId] of Object.entries(rawPicks)) {
      if (!sellerId.trim()) {
        return {
          ok: false,
          error: `${PRODUCT_FULFILMENT_METADATA_KEY}.pickup_point_by_seller contains an empty seller id.`,
        };
      }
      if (pointId === null || pointId === undefined || pointId === "") continue;
      if (typeof pointId !== "string" || !pointId.trim()) {
        return {
          ok: false,
          error: `${PRODUCT_FULFILMENT_METADATA_KEY}.pickup_point_by_seller.${sellerId} must be a pickup point id.`,
        };
      }
      picks[sellerId] = pointId.trim();
    }
  }
  return {
    ok: true,
    explicit: true,
    config: {
      version: PRODUCT_FULFILMENT_VERSION,
      mode: mode as ProductFulfilmentMode,
      pickup_point_by_seller: picks,
    },
  };
}

export function serializeProductFulfilmentConfig(
  config: ProductFulfilmentConfig,
): ProductFulfilmentConfig {
  const picks: Record<string, string> = {};
  for (const [sellerId, pointId] of Object.entries(config.pickup_point_by_seller ?? {})) {
    if (sellerId.trim() && typeof pointId === "string" && pointId.trim()) {
      picks[sellerId] = pointId.trim();
    }
  }
  return {
    version: PRODUCT_FULFILMENT_VERSION,
    mode: config.mode,
    pickup_point_by_seller: picks,
  };
}

/** Copy metadata without the internal fulfilment policy record for public responses. */
export function sanitizePublicProductMetadata(
  metadata: unknown,
): Record<string, unknown> | null {
  if (!isPlainObject(metadata)) return null;
  const copy: Record<string, unknown> = { ...metadata };
  delete copy[PRODUCT_FULFILMENT_METADATA_KEY];
  return Object.keys(copy).length > 0 ? copy : null;
}

export function fulfilmentAllowsDelivery(mode: ProductFulfilmentMode): boolean {
  return mode === "both" || mode === "delivery_only";
}

export function fulfilmentAllowsPickup(mode: ProductFulfilmentMode): boolean {
  return mode === "both" || mode === "pickup_only";
}

export type PublicProductFulfilment = {
  mode: ProductFulfilmentMode | null;
  allows_delivery: boolean;
  allows_pickup: boolean;
  configuration_error: string | null;
};

/**
 * Public projection of the product fulfilment policy. A malformed explicit record is
 * fail-closed: both methods are reported ineligible and the configuration error is visible.
 */
export function publicProductFulfilment(metadata: unknown): PublicProductFulfilment {
  const parsed = parseProductFulfilmentMetadata(metadata);
  if (!parsed.ok) {
    return {
      mode: null,
      allows_delivery: false,
      allows_pickup: false,
      configuration_error: parsed.error,
    };
  }
  return {
    mode: parsed.config.mode,
    allows_delivery: fulfilmentAllowsDelivery(parsed.config.mode),
    allows_pickup: fulfilmentAllowsPickup(parsed.config.mode),
    configuration_error: null,
  };
}

/** Accept canonical modes plus the documented CSV aliases; blank -> null (keep current). */
export function parseFulfilmentModeCell(raw: unknown): {
  value: ProductFulfilmentMode | null;
  error: string | null;
} {
  const text = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!text) return { value: null, error: null };
  if (text === "both") return { value: "both", error: null };
  if (text === "delivery_only" || text === "delivery") {
    return { value: "delivery_only", error: null };
  }
  if (text === "pickup_only" || text === "pickup") {
    return { value: "pickup_only", error: null };
  }
  return {
    value: null,
    error: `fulfilment_mode "${String(raw ?? "").trim()}" must be both, delivery_only or pickup_only`,
  };
}

export type PickupAddressInput = {
  point_name: string;
  address_1: string;
  address_2: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string | null;
  hours: string;
};

export function normalizeIndianPincode(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  return /^[0-9]{6}$/.test(digits) ? digits : null;
}

export function normalizePickupPhone(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return text;
}

/**
 * Stable identity for matching a seller pickup point by location (not display name).
 * Two rows with the same seller and address resolve to the same point.
 */
export function pickupAddressFingerprint(input: {
  address_1?: unknown;
  address_2?: unknown;
  city?: unknown;
  state?: unknown;
  pincode?: unknown;
}): string {
  const norm = (value: unknown) =>
    String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const state = canonicalIndianState(input.state) ?? norm(input.state);
  const pincode = normalizeIndianPincode(input.pincode) ?? norm(input.pincode);
  return JSON.stringify([
    norm(input.address_1),
    norm(input.address_2),
    norm(input.city),
    state.toLowerCase(),
    pincode,
  ]);
}

export function pickupPointMatchesAddress(
  point: {
    address_1?: unknown;
    address_2?: unknown;
    city?: unknown;
    state?: unknown;
    pincode?: unknown;
  },
  address: {
    address_1?: unknown;
    address_2?: unknown;
    city?: unknown;
    state?: unknown;
    pincode?: unknown;
  },
): boolean {
  return pickupAddressFingerprint(point) === pickupAddressFingerprint(address);
}

export function validatePickupAddress(raw: {
  point_name?: unknown;
  address_1?: unknown;
  address_2?: unknown;
  city?: unknown;
  state?: unknown;
  pincode?: unknown;
  phone?: unknown;
  hours?: unknown;
}): { errors: string[]; value: PickupAddressInput | null } {
  const errors: string[] = [];
  const pointName = String(raw.point_name ?? "").trim().slice(0, 120);
  const address1 = String(raw.address_1 ?? "").trim().slice(0, 240);
  const address2Raw = String(raw.address_2 ?? "").trim().slice(0, 240);
  const city = String(raw.city ?? "").trim().slice(0, 120);
  const state = canonicalIndianState(raw.state);
  const pincode = normalizeIndianPincode(raw.pincode);
  const phone = normalizePickupPhone(raw.phone);
  const hoursRaw = String(raw.hours ?? "").trim().slice(0, 120);
  if (!pointName) errors.push("pickup_point_name is required.");
  if (!address1) errors.push("pickup_address_1 is required.");
  if (!city) errors.push("pickup_city is required.");
  if (!state) errors.push("pickup_state must be a valid Indian state or union territory.");
  if (!pincode) errors.push("pickup_pincode must be a six-digit pincode.");
  if (String(raw.phone ?? "").trim() && !phone) {
    errors.push("pickup_phone must contain 10 to 15 digits.");
  }
  if (errors.length > 0) return { errors, value: null };
  return {
    errors: [],
    value: {
      point_name: pointName,
      address_1: address1,
      address_2: address2Raw || null,
      city,
      state: state as string,
      pincode: pincode as string,
      phone,
      hours: hoursRaw || DEFAULT_PICKUP_HOURS,
    },
  };
}
