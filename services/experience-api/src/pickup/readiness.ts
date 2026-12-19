import type {
  PickupCoverage,
  PickupPoint,
} from "../store/pickup-store.js";
import type { PickupCoverageMode } from "./coverage-mode.js";
import type { ProductFulfilmentMode } from "../catalogue/product-fulfilment.js";

/** Marker used when Product Studio/CSV will create a new seller-scoped point on save. */
export const PENDING_PICKUP_POINT = "__pending_new__";

export type FulfilmentCheckSeller = {
  seller_id: string;
  skus: Array<string | null | undefined>;
};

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

const normSku = (value: unknown) => String(value ?? "").trim().toUpperCase();

/**
 * Server-side publish/readiness check for product fulfilment configuration.
 *
 * - `pickup_only`: blockers for every active buyable seller/variant without a
 *   working non-legacy pickup route.
 * - `both`: the same gaps are warnings only (delivery remains available).
 * - `delivery_only`: no pickup readiness checks.
 */
export function checkPickupReadiness(input: {
  coverageMode: PickupCoverageMode;
  mode: ProductFulfilmentMode;
  pickupPointBySeller: Record<string, string>;
  sellers: FulfilmentCheckSeller[];
  points: PickupPoint[];
  coverage: PickupCoverage[];
}): FulfilmentReadinessResult {
  if (input.mode === "delivery_only") {
    return { ok: true, blockers: [], warnings: [] };
  }
  const strict = input.mode === "pickup_only";
  const blockers: FulfilmentReadinessIssue[] = [];
  const warnings: FulfilmentReadinessIssue[] = [];
  const add = (
    issue: FulfilmentReadinessIssue,
  ) => {
    if (strict) blockers.push(issue);
    else warnings.push(issue);
  };

  const pointById = new Map(input.points.map((point) => [point.id, point]));
  const sellerIds = new Set<string>();
  for (const seller of input.sellers) {
    if (seller?.seller_id) sellerIds.add(seller.seller_id);
  }
  for (const sellerId of Object.keys(input.pickupPointBySeller ?? {})) {
    if (sellerId) sellerIds.add(sellerId);
  }

  for (const sellerId of sellerIds) {
    const skus = [
      ...new Set(
        (input.sellers.find((seller) => seller.seller_id === sellerId)?.skus ?? [])
          .map(normSku)
          .filter(Boolean),
      ),
    ];
    const sellerCoverage = input.coverage.filter(
      (row) => row.seller_id === sellerId,
    );
    const sellerConfigured = sellerCoverage.length > 0;
    const pinId = input.pickupPointBySeller?.[sellerId] || null;

    const issueFor = (
      code: string,
      message: string,
      sku?: string,
    ): FulfilmentReadinessIssue => ({
      code,
      message,
      seller_id: sellerId,
      ...(sku ? { sku } : {}),
    });

    const activeCoverageCovers = (
      sku: string,
      pointId?: string | null,
    ): boolean =>
      sellerCoverage.some((row) => {
        if (row.active !== true) return false;
        const point = pointById.get(row.pickup_point_id);
        if (!point || point.active !== true || point.seller_id !== sellerId) {
          return false;
        }
        if (pointId && row.pickup_point_id !== pointId) return false;
        const rowSku = normSku(row.sku);
        return rowSku === "" || rowSku === sku;
      });

    if (pinId === PENDING_PICKUP_POINT) {
      if (input.coverageMode === "legacy") {
        add(
          issueFor(
            "pickup_coverage_disabled",
            "Pickup coverage is in legacy mode; enable coverage before using a pickup-only product or assigned pickup point.",
          ),
        );
      } else if (input.coverageMode === "enforced") {
        add(
          issueFor(
            "pickup_point_uncovered",
            "A new pickup address needs an active coverage row in the pickup coverage register before this product can use it in enforced coverage mode.",
          ),
        );
      } else if (sellerConfigured) {
        add(
          issueFor(
            "pickup_point_uncovered",
            "This seller already has pickup coverage rules; link an existing covered point or add coverage for the new pickup address before publishing pickup-only.",
          ),
        );
      }
      continue;
    }

    if (pinId) {
      const point = pointById.get(pinId);
      if (!point || point.seller_id !== sellerId || point.active !== true) {
        add(
          issueFor(
            "pickup_point_invalid",
            "The assigned pickup point is missing, inactive or does not belong to this seller.",
          ),
        );
        continue;
      }
      if (input.coverageMode === "legacy") {
        add(
          issueFor(
            "pickup_coverage_disabled",
            "Pickup coverage is in legacy mode; an assigned pickup point cannot be used until coverage is enabled.",
          ),
        );
        continue;
      }
      if (input.coverageMode === "enforced") {
        const targets = skus.length > 0 ? skus : [""];
        for (const sku of targets) {
          if (!activeCoverageCovers(sku, pinId)) {
            add(
              issueFor(
                "pickup_coverage_missing",
                sku
                  ? `Pickup coverage for SKU ${sku} does not route to the assigned pickup point in enforced mode.`
                  : "Pickup coverage does not route to the assigned pickup point in enforced mode.",
                sku || undefined,
              ),
            );
          }
        }
      }
      continue;
    }

    // No product-assigned pickup point: coverage must provide the route.
    if (input.coverageMode === "legacy") {
      add(
        issueFor(
          "pickup_coverage_disabled",
          "Pickup coverage is in legacy mode. Enable pilot/enforced coverage and configure a pickup point before publishing a pickup-only product.",
        ),
      );
      continue;
    }

    if (input.coverageMode === "pilot" && !sellerConfigured) {
      add(
        issueFor(
          "pickup_point_required",
          "Assign a pickup point to this product (or configure pickup coverage for the seller) before publishing a pickup-only product.",
        ),
      );
      continue;
    }

    const targets = skus.length > 0 ? skus : [""];
    for (const sku of targets) {
      if (!activeCoverageCovers(sku)) {
        add(
          issueFor(
            "pickup_coverage_missing",
            sku
              ? `Pickup coverage for SKU ${sku} has no active pickup point.`
              : "Pickup coverage has no active pickup point for this seller.",
            sku || undefined,
          ),
        );
      }
    }
  }

  return { ok: blockers.length === 0, blockers, warnings };
}
