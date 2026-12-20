import type { PickupPoint, PickupResolution } from "../store/pickup-store.js";
import type { PickupCoverageSource } from "./coverage-precedence.js";

/**
 * Phase B rollout switch for pickup coverage.
 *
 * - `legacy`   — the live v1 behaviour: every single-seller B2C cart may collect
 *                at the hardcoded seller location. Coverage tables are ignored.
 * - `pilot`    — a resolved coverage point wins; an operator's explicit `false`
 *                row (inactive) or a mixed-point cart refuses pickup; an
 *                unconfigured pincode/seller falls back to the legacy location
 *                so pilot sellers keep working while coverage fills in.
 * - `enforced` — coverage is authoritative. No resolved point means no pickup.
 */
export type PickupCoverageMode = "legacy" | "pilot" | "enforced";

export const PICKUP_COVERAGE_MODES: readonly PickupCoverageMode[] = [
  "legacy",
  "pilot",
  "enforced",
];

export type PickupRefusalReason =
  | "no_coverage"
  | "inactive"
  | "mixed_points"
  | "seller_missing"
  | "pincode_missing";

export type PickupDecision =
  | {
      action: "point";
      point: PickupPoint;
      source: PickupCoverageSource;
      batchId: string | null;
    }
  | { action: "legacy" }
  | { action: "refuse"; reason: PickupRefusalReason; message: string };

/**
 * Reasons the operator configured on purpose. `pilot` must not fall back past
 * them: an inactive row means "no pickup here", not "not configured yet".
 */
const EXPLICIT_OFF_REASONS = new Set<PickupRefusalReason>([
  "inactive",
  "mixed_points",
]);

export function isPickupCoverageMode(value: string): value is PickupCoverageMode {
  return (PICKUP_COVERAGE_MODES as readonly string[]).includes(value);
}

/**
 * Turn the store's coverage resolution into a checkout decision.
 *
 * `resolution` is null when coverage was not consulted (legacy mode or a cart
 * with no buyer pincode yet).
 */
export function decidePickup(input: {
  mode: PickupCoverageMode;
  resolution: PickupResolution | null;
}): PickupDecision {
  if (input.mode === "legacy") return { action: "legacy" };

  const resolution = input.resolution;
  if (!resolution) {
    return input.mode === "enforced"
      ? {
          action: "refuse",
          reason: "no_coverage",
          message: "Pickup is not available for this address.",
        }
      : { action: "legacy" };
  }

  if (resolution.eligible) {
    return {
      action: "point",
      point: resolution.point,
      source: resolution.source,
      batchId: resolution.batch_id ?? null,
    };
  }

  if (input.mode === "pilot" && !EXPLICIT_OFF_REASONS.has(resolution.reason)) {
    return { action: "legacy" };
  }
  return {
    action: "refuse",
    reason: resolution.reason,
    message: resolution.message,
  };
}
