import type { StoreCart, StoreOffer, StoreProduct } from "../medusa/store-client.js";
import type {
  PickupCoverageMode,
} from "../pickup/coverage-mode.js";
import {
  decidePinnedPickup,
  type PinnedPickupDecision,
  type PinnedPickupRefusalReason,
} from "../pickup/pin-resolution.js";
import type {
  PickupPoint,
  PickupResolution,
} from "../store/pickup-store.js";
import {
  parseProductFulfilmentMetadata,
  type ProductFulfilmentMode,
} from "./product-fulfilment.js";

export type FulfilmentReason =
  | "delivery_not_offered"
  | "pickup_not_offered"
  | "fulfilment_misconfigured"
  | "pickup_multiple_sellers"
  | "pickup_seller_missing"
  | "pickup_mixed_points"
  | "pickup_no_coverage"
  | "pickup_inactive"
  | "pickup_pincode_missing"
  | "pickup_pin_mismatch"
  | "pickup_pin_inactive"
  | "pickup_coverage_disabled"
  | "pickup_option_unavailable";

export type FulfilmentModeStatus = {
  eligible: boolean;
  status: "eligible" | "ineligible" | "requires_pincode";
  reasons: FulfilmentReason[];
  message: string | null;
  affected_line_ids: string[];
};

export type EvaluatedCartLine = {
  line_id: string;
  product_id: string | null;
  variant_id: string | null;
  sku: string | null;
  offer_id: string | null;
  seller_id: string | null;
  mode: ProductFulfilmentMode | null;
  configuration_error: string | null;
  pin_id: string | null;
};

export interface PickupResolverLike {
  resolveForCart(input: {
    sellerId: string;
    customerPincode: string;
    lines: Array<{ sku: string | null }>;
  }): Promise<PickupResolution>;
  getPointById(id: string): Promise<PickupPoint | null>;
  /** SKUs (upper-case) with SKU-specific pincode routing rows; their pins are ignored. */
  routedSkusForSeller?(
    sellerId: string,
    skus: Array<string | null | undefined>,
  ): Promise<Set<string>>;
}

export type CartFulfilmentDeps = {
  loadProduct: (
    productId: string,
    channel: "b2c" | "b2b",
  ) => Promise<StoreProduct | null>;
  listOffers: (
    productIds: string[],
    channel: "b2c" | "b2b",
  ) => Promise<StoreOffer[]>;
  pickupStore: PickupResolverLike;
  coverageMode: PickupCoverageMode;
};

export type CartFulfilmentEvaluation = {
  delivery: FulfilmentModeStatus;
  pickup: FulfilmentModeStatus;
  lines: EvaluatedCartLine[];
  sellerIds: string[];
  pickupDecision: PinnedPickupDecision | null;
};

export const FULFILMENT_REASON_MESSAGES: Record<FulfilmentReason, string> = {
  delivery_not_offered: "One or more items in this cart are pickup-only.",
  pickup_not_offered: "One or more items in this cart are delivery-only.",
  fulfilment_misconfigured:
    "One or more items have an invalid fulfilment configuration. Remove them or contact support.",
  pickup_multiple_sellers:
    "Pickup is available only when every item in the cart is from one seller.",
  pickup_seller_missing: "Pickup is not available because the seller could not be identified.",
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
};

export function pinnedReasonToFulfilmentReason(
  reason: PinnedPickupRefusalReason,
): FulfilmentReason {
  switch (reason) {
    case "coverage_disabled":
      return "pickup_coverage_disabled";
    case "pin_inactive":
      return "pickup_pin_inactive";
    case "pin_mismatch":
      return "pickup_pin_mismatch";
    case "no_coverage":
      return "pickup_no_coverage";
    case "inactive":
      return "pickup_inactive";
    case "mixed_points":
      return "pickup_mixed_points";
    case "seller_missing":
      return "pickup_seller_missing";
    case "pincode_missing":
      return "pickup_pincode_missing";
  }
}

function statusFor(
  reasons: FulfilmentReason[],
  affected: string[],
  messageOverride?: string | null,
  requiresPincode = false,
): FulfilmentModeStatus {
  if (reasons.length === 0) {
    return {
      eligible: true,
      status: "eligible",
      reasons: [],
      message: null,
      affected_line_ids: [],
    };
  }
  return {
    eligible: false,
    status: requiresPincode ? "requires_pincode" : "ineligible",
    reasons,
    message:
      messageOverride ?? FULFILMENT_REASON_MESSAGES[reasons[0]] ?? "Fulfilment is not available.",
    affected_line_ids: [...new Set(affected)],
  };
}

/**
 * Single fulfilment evaluator shared by product availability, cart view, guest/auth
 * quotes, mode switches and every order-placement path.
 *
 * Seller identity comes from the authoritative offer behind each line (never from a
 * product-level seller shortcut), and product policy comes from the Medusa product
 * metadata fetched server-side.
 */
export async function evaluateCartFulfilment(
  deps: CartFulfilmentDeps,
  input: {
    cart: StoreCart;
    channel: "b2c" | "b2b";
    pincode: string | null;
    /** null = not checked; false = no usable zero-fee pickup shipping option for the seller. */
    pickupOptionAvailable?: boolean | null;
  },
): Promise<CartFulfilmentEvaluation> {
  const items = input.cart.items ?? [];
  const productIds = [
    ...new Set(
      items
        .map((item) => item.product_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const [products, offers] = await Promise.all([
    Promise.all(
      productIds.map(async (productId) => {
        try {
          const product = await deps.loadProduct(productId, input.channel);
          return [productId, product] as const;
        } catch {
          return [productId, null] as const;
        }
      }),
    ),
    productIds.length > 0
      ? deps.listOffers(productIds, input.channel).catch(() => [] as StoreOffer[])
      : Promise.resolve([] as StoreOffer[]),
  ]);
  const productById = new Map(
    products.filter(
      (entry): entry is readonly [string, StoreProduct] => Boolean(entry[1]),
    ),
  );
  const offerById = new Map(offers.map((offer) => [offer.id, offer]));

  const lines: EvaluatedCartLine[] = items.map((item) => {
    const offerId =
      typeof item.metadata?.offer_id === "string" ? item.metadata.offer_id : null;
    const offer = offerId ? offerById.get(offerId) ?? null : null;
    const sellerId =
      (typeof offer?.seller_id === "string" && offer.seller_id) ||
      (typeof item.seller_id === "string" && item.seller_id) ||
      null;
    const sku = item.sku ?? offer?.sku ?? null;
    const product = item.product_id ? productById.get(item.product_id) ?? null : null;
    if (!product) {
      return {
        line_id: item.id,
        product_id: item.product_id ?? null,
        variant_id: item.variant_id ?? offer?.variant_id ?? null,
        sku,
        offer_id: offerId,
        seller_id: sellerId,
        mode: null,
        configuration_error: "Product record is unavailable.",
        pin_id: null,
      };
    }
    const parsed = parseProductFulfilmentMetadata(product.metadata);
    if (!parsed.ok) {
      return {
        line_id: item.id,
        product_id: item.product_id ?? null,
        variant_id: item.variant_id ?? offer?.variant_id ?? null,
        sku,
        offer_id: offerId,
        seller_id: sellerId,
        mode: null,
        configuration_error: parsed.error,
        pin_id: null,
      };
    }
    const pinId = sellerId
      ? parsed.config.pickup_point_by_seller[sellerId] ?? null
      : null;
    return {
      line_id: item.id,
      product_id: item.product_id ?? null,
      variant_id: item.variant_id ?? offer?.variant_id ?? null,
      sku,
      offer_id: offerId,
      seller_id: sellerId,
      mode: parsed.config.mode,
      configuration_error: null,
      pin_id: pinId,
    };
  });

  const allLineIds = lines.map((line) => line.line_id);
  const misconfigured = lines.filter((line) => line.configuration_error !== null);
  const pickupOnly = lines.filter((line) => line.mode === "pickup_only");
  const deliveryOnly = lines.filter((line) => line.mode === "delivery_only");

  // ---- Delivery ----
  const deliveryReasons: FulfilmentReason[] = [];
  const deliveryAffected: string[] = [];
  if (misconfigured.length > 0) {
    deliveryReasons.push("fulfilment_misconfigured");
    deliveryAffected.push(...misconfigured.map((line) => line.line_id));
  }
  if (pickupOnly.length > 0) {
    deliveryReasons.push("delivery_not_offered");
    deliveryAffected.push(...pickupOnly.map((line) => line.line_id));
  }
  const delivery = statusFor(deliveryReasons, deliveryAffected);

  // ---- Pickup ----
  const pickupReasons: FulfilmentReason[] = [];
  const pickupAffected: string[] = [];
  let pickupMessage: string | null = null;
  if (misconfigured.length > 0) {
    pickupReasons.push("fulfilment_misconfigured");
    pickupAffected.push(...misconfigured.map((line) => line.line_id));
  }
  if (deliveryOnly.length > 0) {
    pickupReasons.push("pickup_not_offered");
    pickupAffected.push(...deliveryOnly.map((line) => line.line_id));
  }

  const sellerIds = [
    ...new Set(
      lines
        .map((line) => line.seller_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const linesMissingSeller = lines.filter((line) => !line.seller_id);
  // Product pins only apply to SKUs without SKU-specific pincode routing rows.
  // When routing exists for a SKU, coverage precedence (explicit route, seller
  // pincode default, SKU default, seller default) decides the pickup point.
  let routedSkus = new Set<string>();
  if (
    sellerIds.length === 1 &&
    lines.some((line) => Boolean(line.pin_id)) &&
    deps.pickupStore.routedSkusForSeller
  ) {
    try {
      routedSkus = await deps.pickupStore.routedSkusForSeller(
        sellerIds[0],
        lines.map((line) => line.sku),
      );
    } catch {
      routedSkus = new Set<string>();
    }
  }
  const pinnedLines = lines.filter(
    (line) =>
      Boolean(line.pin_id) &&
      !routedSkus.has((line.sku ?? "").trim().toUpperCase()),
  );
  const hasPin = pinnedLines.length > 0;
  const distinctPins = [
    ...new Set(
      pinnedLines
        .map((line) => line.pin_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const requiresConfiguredRoute = pickupOnly.length > 0;

  if (pickupReasons.length === 0) {
    if (lines.length === 0) {
      pickupReasons.push("pickup_seller_missing");
    } else if (sellerIds.length > 1) {
      pickupReasons.push("pickup_multiple_sellers");
      pickupAffected.push(...allLineIds);
    } else if (linesMissingSeller.length > 0 || sellerIds.length !== 1) {
      pickupReasons.push("pickup_seller_missing");
      pickupAffected.push(
        ...(linesMissingSeller.length > 0
          ? linesMissingSeller.map((line) => line.line_id)
          : allLineIds),
      );
    } else if (distinctPins.length > 1) {
      pickupReasons.push("pickup_mixed_points");
      pickupAffected.push(...pinnedLines.map((line) => line.line_id));
    }
  }

  let pickupDecision: PinnedPickupDecision | null = null;

  if (pickupReasons.length === 0) {
    const sellerId = sellerIds[0];
    if (deps.coverageMode === "legacy" && (hasPin || requiresConfiguredRoute)) {
      pickupReasons.push("pickup_coverage_disabled");
      pickupAffected.push(...allLineIds);
    } else if (!/^\d{6}$/.test(input.pincode ?? "")) {
      if (deps.coverageMode === "legacy") {
        // Legacy unpinned products keep the historical Banswara fallback.
        pickupDecision = { action: "legacy" };
      } else {
        pickupReasons.push("pickup_pincode_missing");
        pickupAffected.push(...allLineIds);
      }
    } else {
      const resolution = await deps.pickupStore.resolveForCart({
        sellerId,
        customerPincode: input.pincode as string,
        lines: lines.map((line) => ({ sku: line.sku })),
      });
      const pinId = distinctPins[0] ?? null;
      const pinPoint = pinId
        ? await deps.pickupStore.getPointById(pinId)
        : null;
      pickupDecision = decidePinnedPickup({
        coverageMode: deps.coverageMode,
        sellerId,
        hasPin,
        pinPoint,
        requiresConfiguredRoute,
        resolution,
      });
      if (pickupDecision.action === "refuse") {
        pickupReasons.push(
          pinnedReasonToFulfilmentReason(pickupDecision.reason),
        );
        pickupMessage = pickupDecision.message;
        pickupAffected.push(...allLineIds);
      }
    }
  }

  if (
    pickupReasons.length === 0 &&
    input.pickupOptionAvailable === false
  ) {
    pickupReasons.push("pickup_option_unavailable");
    pickupAffected.push(...allLineIds);
    pickupDecision = null;
  }

  const pickup = statusFor(
    pickupReasons,
    pickupAffected,
    pickupMessage,
    pickupReasons.length === 1 && pickupReasons[0] === "pickup_pincode_missing",
  );

  return {
    delivery,
    pickup,
    lines,
    sellerIds,
    pickupDecision: pickup.eligible || pickupReasons.length === 0 ? pickupDecision : null,
  };
}
