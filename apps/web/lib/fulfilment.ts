export type FulfilmentMethod = "delivery" | "pickup";
export type ProductFulfilmentMode = "both" | "delivery_only" | "pickup_only";

/** Public product-level fulfilment policy returned by the Experience API. */
export interface ProductFulfilmentSummary {
  mode: ProductFulfilmentMode | null;
  allows_delivery: boolean;
  allows_pickup: boolean;
  configuration_error: string | null;
}

export const DEFAULT_PRODUCT_FULFILMENT: ProductFulfilmentSummary = {
  mode: "both",
  allows_delivery: true,
  allows_pickup: true,
  configuration_error: null,
};

export type FulfilmentModeState = "eligible" | "ineligible" | "requires_pincode";

export interface FulfilmentModeStatus {
  eligible: boolean;
  status: FulfilmentModeState;
  reasons: string[];
  message: string | null;
  affectedLineIds: string[];
}

/** Normalise one structured fulfilment status from a cart response. */
export function normaliseFulfilmentModeStatus(
  raw: unknown,
): FulfilmentModeStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const reasons = Array.isArray(value.reasons)
    ? value.reasons.filter((reason): reason is string => typeof reason === "string")
    : [];
  const status: FulfilmentModeState =
    value.status === "eligible" ||
    value.status === "ineligible" ||
    value.status === "requires_pincode"
      ? value.status
      : value.eligible === true
        ? "eligible"
        : "ineligible";
  return {
    eligible: value.eligible === true,
    status,
    reasons,
    message: typeof value.message === "string" ? value.message : null,
    affectedLineIds: Array.isArray(value.affected_line_ids)
      ? value.affected_line_ids.filter((id): id is string => typeof id === "string")
      : [],
  };
}

/** Normalise a product fulfilment payload; absent payloads keep legacy `both` behaviour. */
export function productFulfilmentSummary(
  raw: Partial<ProductFulfilmentSummary> | null | undefined,
): ProductFulfilmentSummary {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PRODUCT_FULFILMENT };
  const mode =
    raw.mode === "both" || raw.mode === "delivery_only" || raw.mode === "pickup_only"
      ? raw.mode
      : null;
  const configurationError =
    typeof raw.configuration_error === "string" && raw.configuration_error.trim()
      ? raw.configuration_error.trim()
      : null;
  if (configurationError || (!raw.allows_delivery && !raw.allows_pickup)) {
    return {
      mode,
      allows_delivery: false,
      allows_pickup: false,
      configuration_error: configurationError ?? "Fulfilment is not configured for this product.",
    };
  }
  return {
    mode: mode ?? "both",
    allows_delivery: raw.allows_delivery !== false,
    allows_pickup: raw.allows_pickup !== false,
    configuration_error: null,
  };
}

/** Default mode for a product or cart: the sole permitted mode when only one is offered. */
export function defaultFulfilmentMethod(
  policy: ProductFulfilmentSummary,
): FulfilmentMethod {
  if (!policy.allows_delivery && policy.allows_pickup) return "pickup";
  return "delivery";
}

const PICKUP_REASON_MESSAGES: Record<string, string> = {
  pickup_not_offered: "One or more items in this cart are delivery-only.",
  pickup_multiple_sellers:
    "Pickup is available only when every item in the cart is from one seller.",
  pickup_mixed_points:
    "Items in this cart resolve to different pickup points. Choose delivery or split the order.",
  pickup_no_coverage: "Pickup is not available for this pincode.",
  pickup_inactive: "Pickup is not currently available for this item or pincode.",
  pickup_pincode_missing: "A six-digit pincode is required for pickup.",
  pickup_pin_mismatch:
    "This product's pickup point differs from the pickup point serving your pincode.",
  pickup_pin_inactive:
    "The assigned pickup point is not active or no longer belongs to this seller.",
  pickup_coverage_disabled:
    "Pickup coverage must be enabled before this pickup-only product or assigned pickup point can be used.",
  pickup_option_unavailable: "Pickup is not available for this seller.",
  pickup_seller_missing: "Pickup is not available because the seller could not be identified.",
  fulfilment_misconfigured:
    "One or more items have an invalid fulfilment configuration. Remove them or contact support.",
};

const DELIVERY_REASON_MESSAGES: Record<string, string> = {
  delivery_not_offered: "One or more items in this cart are pickup-only.",
  fulfilment_misconfigured:
    "One or more items have an invalid fulfilment configuration. Remove them or contact support.",
};

export function fulfilmentStatusMessage(
  method: FulfilmentMethod,
  status: FulfilmentModeStatus | null | undefined,
): string | null {
  if (!status || status.eligible) return null;
  if (status.message?.trim()) return status.message.trim();
  const table = method === "pickup" ? PICKUP_REASON_MESSAGES : DELIVERY_REASON_MESSAGES;
  for (const reason of status.reasons) {
    if (table[reason]) return table[reason];
  }
  return method === "pickup"
    ? "Pickup is not available for this cart."
    : "Delivery is not available for this cart.";
}

export function pickupAvailabilityMessage(
  reason: string | null | undefined,
  fallbackPincode?: string,
): string {
  if (reason && PICKUP_REASON_MESSAGES[reason]) return PICKUP_REASON_MESSAGES[reason];
  switch (reason) {
    case "coverage_disabled":
      return "Pickup coverage is not enabled for this store.";
    case "seller_ambiguous":
      return "Pickup availability could not be resolved for this product.";
    case "no_coverage":
      return `Pickup is not available for ${fallbackPincode || "this pincode"}. Choose delivery or change your pincode.`;
    case "inactive":
      return "Pickup is not currently available for this item or pincode.";
    case "pin_inactive":
      return "The assigned pickup point is not active or no longer belongs to this seller.";
    case "pin_mismatch":
      return "This product's pickup point differs from the pickup point serving your pincode.";
    default:
      return `Pickup is not available for ${fallbackPincode || "this pincode"}. Choose delivery or change your pincode.`;
  }
}
