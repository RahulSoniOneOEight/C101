import type { PickupPoint, PickupResolution } from "../store/pickup-store.js";
import type { PickupCoverageMode } from "./coverage-mode.js";
import type { PickupCoverageSource } from "./coverage-precedence.js";

/**
 * Pickup decision with an optional product-level pickup-point pin.
 *
 * The product assignment is a pin, never a coverage bypass:
 * - legacy: unassigned products keep the current fallback; pins and pickup-only
 *   products stay inactive until coverage is enabled.
 * - pilot: an active pin is accepted when coverage resolves to it, or when the
 *   pincode has no coverage rule (falling back to the pin). An explicit inactive
 *   rule, mixed coverage points, or a different resolved point blocks pickup.
 *   Without a pin the existing pilot rules (including legacy fallback) apply.
 * - enforced: coverage is authoritative; every line must resolve through active
 *   coverage and any pin must match the resolved point.
 */
export type PinnedPickupRefusalReason =
  | "no_coverage"
  | "inactive"
  | "mixed_points"
  | "seller_missing"
  | "pincode_missing"
  | "coverage_disabled"
  | "pin_inactive"
  | "pin_mismatch";

export type PinnedPickupDecision =
  | {
      action: "point";
      point: PickupPoint;
      source: "product" | PickupCoverageSource;
      batchId: string | null;
    }
  | { action: "legacy" }
  | { action: "refuse"; reason: PinnedPickupRefusalReason; message: string };

export function decidePinnedPickup(input: {
  coverageMode: PickupCoverageMode;
  sellerId: string;
  /** True when at least one line carries a product-assigned pickup point. */
  hasPin: boolean;
  /** The assigned pickup point record, or null when the id could not be loaded. */
  pinPoint: PickupPoint | null;
  /** True when any line is pickup_only and therefore needs a configured route. */
  requiresConfiguredRoute: boolean;
  /** Coverage resolution for the buyer pincode, or null when coverage was not consulted. */
  resolution: PickupResolution | null;
}): PinnedPickupDecision {
  const { coverageMode, sellerId, hasPin, pinPoint, requiresConfiguredRoute, resolution } =
    input;

  if (coverageMode === "legacy") {
    if (hasPin || requiresConfiguredRoute) {
      return {
        action: "refuse",
        reason: "coverage_disabled",
        message:
          "Pickup coverage must be enabled before this pickup-only product or assigned pickup point can be used.",
      };
    }
    return { action: "legacy" };
  }

  if (hasPin) {
    if (!pinPoint || pinPoint.seller_id !== sellerId || pinPoint.active !== true) {
      return {
        action: "refuse",
        reason: "pin_inactive",
        message:
          "The assigned pickup point is not active or no longer belongs to this seller.",
      };
    }
  }

  const mode = coverageMode;

  if (!resolution) {
    if (hasPin && pinPoint) {
      if (mode === "pilot") {
        return { action: "point", point: pinPoint, source: "product", batchId: null };
      }
      return {
        action: "refuse",
        reason: "no_coverage",
        message: "Pickup is not available for this address.",
      };
    }
    if (mode === "pilot" && !requiresConfiguredRoute) {
      return { action: "legacy" };
    }
    return {
      action: "refuse",
      reason: "no_coverage",
      message: "Pickup is not available for this address.",
    };
  }

  if (resolution.eligible) {
    if (hasPin && pinPoint && resolution.point.id !== pinPoint.id) {
      return {
        action: "refuse",
        reason: "pin_mismatch",
        message:
          "This product's pickup point differs from the pickup point serving your pincode.",
      };
    }
    return {
      action: "point",
      point: resolution.point,
      source: resolution.source,
      batchId: resolution.batch_id,
    };
  }

  if (hasPin && pinPoint && mode === "pilot") {
    if (resolution.reason === "no_coverage") {
      return { action: "point", point: pinPoint, source: "product", batchId: null };
    }
    return {
      action: "refuse",
      reason: resolution.reason,
      message: resolution.message,
    };
  }

  if (mode === "pilot" && !requiresConfiguredRoute) {
    return { action: "legacy" };
  }

  return {
    action: "refuse",
    reason: resolution.reason,
    message: resolution.message,
  };
}
