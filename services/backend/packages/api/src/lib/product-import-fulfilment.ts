import {
  parseFulfilmentModeCell,
  pickupPointMatchesAddress,
  validatePickupAddress,
  type PickupAddressInput,
  type ProductFulfilmentConfig,
  type ProductFulfilmentMode,
} from "./product-fulfilment";
import type { PickupPointRecord } from "./pickup-points";
import type { CoveredPickupAddress } from "./product-import-routing-context";
import type { StudioFulfilmentInput } from "./product-studio";

export type BulkFulfilmentRow = Record<string, string | undefined>;

export type ExistingFulfilmentSnapshot = {
  mode: ProductFulfilmentMode;
  pickup_point_by_seller: Record<string, string>;
  configuration_error: string | null;
};

export type FulfilmentRowPlan = {
  errors: string[];
  /** True when any fulfilment/pickup column carried a value. */
  provided: boolean;
  mode: ProductFulfilmentMode | null;
  /** Existing active seller pickup point matched by address (location identity). */
  matchedPointId: string | null;
  /** Validated address to create and pin when no existing point matched. */
  pendingAddress: boolean;
  /** Explicit delivery_only removed the product's pickup pin. */
  cleared: boolean;
  /** Product Studio fulfilment payload; null when nothing changes. */
  saveInput: StudioFulfilmentInput | null;
  effectiveMode: ProductFulfilmentMode;
  effectivePinId: string | null;
  informationalOnly: boolean;
  modeSignature: ProductFulfilmentMode | null;
  pickupSignature: string | null;
  /** Seller whose pickup assignment changes (for multi-row conflict checks). */
  assignmentSellerId: string | null;
  /** Pincode routing controls pickup for this row: serial must not pin a single point. */
  routingActive: boolean;
};

const clean = (value: unknown) => String(value ?? "").trim();

export function fulfilmentSnapshotFromMetadata(
  parsed:
    | { ok: true; config: ProductFulfilmentConfig }
    | { ok: false; error: string },
): ExistingFulfilmentSnapshot {
  if (parsed.ok) {
    return {
      mode: parsed.config.mode,
      pickup_point_by_seller: { ...parsed.config.pickup_point_by_seller },
      configuration_error: null,
    };
  }
  return {
    mode: "both",
    pickup_point_by_seller: {},
    configuration_error: parsed.error,
  };
}

function pickupCellsPresent(row: BulkFulfilmentRow): boolean {
  return Boolean(
    clean(row.pickup_point_name) ||
      clean(row.pickup_address_1) ||
      clean(row.pickup_address_2) ||
      clean(row.pickup_city) ||
      clean(row.pickup_state) ||
      clean(row.pickup_pincode) ||
      clean(row.pickup_phone) ||
      clean(row.pickup_hours),
  );
}

function rawAddress(row: BulkFulfilmentRow) {
  return {
    point_name: row.pickup_point_name,
    address_1: row.pickup_address_1,
    address_2: row.pickup_address_2,
    city: row.pickup_city,
    state: row.pickup_state,
    pincode: row.pickup_pincode,
    phone: row.pickup_phone,
    hours: row.pickup_hours,
  };
}

/**
 * Parse one CSV row's fulfilment columns.
 *
 * There is no action/code column. The row states the fulfilment mode and, for
 * both/pickup_only, the pickup address:
 * - both / pickup_only require pickup_point_name, pickup_address_1, pickup_city,
 *   pickup_state and pickup_pincode (address_2, phone and hours are optional).
 *   An active seller point with the same location is reused; otherwise a new
 *   seller-scoped point is created and pinned to the product.
 * - delivery_only ignores any pickup cells and clears the product's pin.
 * - blank cells on an update keep the current mode and pickup assignment.
 */
export function planFulfilmentRow(input: {
  row: BulkFulfilmentRow;
  sellerId: string | null;
  current: ExistingFulfilmentSnapshot | null;
  points: PickupPointRecord[];
  /** True when pickup pincode routing rows cover this SKU/seller. */
  routingActive?: boolean;
  /** Seller whose pin must be cleared when routing is active. */
  routingSellerId?: string | null;
  /** Active pickup points already covered by the seller's routing (R2 match set). */
  coveredPoints?: CoveredPickupAddress[];
  /**
   * True when this row supplies its own pickup_service_pincodes routing row
   * (including pickup_routing_active=no). The row's routing address is validated
   * by the routing parser, so an inactive explicit route must not fail here as
   * an unmatched active covered point.
   */
  routingExplicit?: boolean;
}): FulfilmentRowPlan {
  const { row, sellerId, current, points } = input;
  const errors: string[] = [];
  const modeCell = parseFulfilmentModeCell(row.fulfilment_mode);
  if (modeCell.error) errors.push(modeCell.error);
  const cellsPresent = pickupCellsPresent(row);
  const provided = Boolean(clean(row.fulfilment_mode) || cellsPresent);
  const currentPin = sellerId
    ? current?.pickup_point_by_seller?.[sellerId] ?? null
    : null;
  const effectiveMode = (modeCell.value ?? current?.mode ?? "both") as ProductFulfilmentMode;
  const base: FulfilmentRowPlan = {
    errors,
    provided,
    mode: modeCell.value,
    matchedPointId: null,
    pendingAddress: false,
    cleared: false,
    saveInput: null,
    effectiveMode,
    effectivePinId: currentPin,
    informationalOnly: false,
    modeSignature: modeCell.value,
    pickupSignature: null,
    assignmentSellerId: null,
    routingActive: input.routingActive === true,
  };
  if (errors.length > 0) return base;
  // Existing rows with no fulfilment cells keep the current mode/pickup untouched.
  // New rows default to `both`, which requires a pickup address (use delivery_only to skip).
  if (!provided && current !== null) {
    base.informationalOnly = true;
    return base;
  }

  // Every row that states a fulfilment mode or address claims its effective mode
  // so sibling rows for the same product cannot request conflicting policies.
  base.modeSignature = effectiveMode;
  const needsPickup = effectiveMode === "both" || effectiveMode === "pickup_only";
  const saveInput: StudioFulfilmentInput = {};
  if (modeCell.value) saveInput.mode = modeCell.value;

  if (!needsPickup) {
    // delivery_only: pickup cells are ignored. Mode is product-wide, so changing
    // to delivery_only clears every seller pickup assignment on the product,
    // even for offerless rows or historical pins for sellers no longer attached.
    if (modeCell.value === "delivery_only") {
      const pinsToClear = new Set<string>();
      for (const [pinSeller, pinPointId] of Object.entries(
        current?.pickup_point_by_seller ?? {},
      )) {
        if (pinSeller && clean(pinPointId)) pinsToClear.add(pinSeller);
      }
      if (currentPin && sellerId) pinsToClear.add(sellerId);
      if (pinsToClear.size > 0) {
        const sortedSellers = [...pinsToClear].sort();
        saveInput.pickup_point_by_seller = Object.fromEntries(
          sortedSellers.map((pinSeller) => [pinSeller, null]),
        );
        base.cleared = true;
        base.effectivePinId = null;
        base.pickupSignature = JSON.stringify({
          action: "clear",
          sellerId,
          sellers: sortedSellers,
        });
        base.assignmentSellerId = sellerId ?? sortedSellers[0] ?? null;
      }
    }
    base.saveInput = Object.keys(saveInput).length > 0 ? saveInput : null;
    base.informationalOnly = base.saveInput === null;
    return base;
  }

  if (input.routingActive === true) {
    // Pincode routing controls pickup for this SKU/seller. The product row's
    // pickup address (if any) is only accepted when it matches an active pickup
    // point already covered by the seller's/planned routing (R2); anything else
    // needs pickup_service_pincodes on a product CSV row and fails fast here so
    // Validate and Apply agree (R3).
    if (pickupCellsPresent(row)) {
      const validated = validatePickupAddress(rawAddress(row));
      if (!validated.value) {
        for (const message of validated.errors) {
          if (!errors.includes(message)) errors.push(message);
        }
        return base;
      }
      const matchedCovered = (input.coveredPoints ?? []).some(
        (point) =>
          point.active === true &&
          point.seller_id === sellerId &&
          pickupPointMatchesAddress(point, validated.value!),
      );
      // Explicit routing rows (active or inactive) carry their own validated
      // pickup point and routing pincode list, so they are not required to
      // match an already active covered point here.
      if (!matchedCovered && input.routingExplicit !== true) {
        errors.push(
          "Pickup pincode routing is configured for this seller and the row's pickup address does not match an active covered pickup point. Add pickup_service_pincodes with the pickup address for this SKU in the product CSV, or match an active covered point instead of assigning a single pickup point.",
        );
        return base;
      }
    }
    const routingSellerId = clean(input.routingSellerId) || sellerId;
    if (routingSellerId) {
      const pinsToClear = new Set<string>();
      if (currentPin && sellerId) pinsToClear.add(sellerId);
      if (current?.pickup_point_by_seller?.[routingSellerId]) {
        pinsToClear.add(routingSellerId);
      }
      if (pinsToClear.size > 0) {
        saveInput.pickup_point_by_seller = Object.fromEntries(
          [...pinsToClear].map((pinSeller) => [pinSeller, null]),
        );
        base.cleared = Boolean(currentPin);
        base.assignmentSellerId = routingSellerId;
      }
    }
    base.matchedPointId = null;
    base.pendingAddress = false;
    base.effectivePinId = null;
    base.pickupSignature = null;
    base.saveInput = Object.keys(saveInput).length > 0 ? saveInput : null;
    base.informationalOnly = base.saveInput === null;
    return base;
  }

  if (!sellerId) {
    errors.push("seller is required when pickup address columns are used");
    return base;
  }

  const validated = validatePickupAddress(rawAddress(row));
  if (!validated.value) {
    errors.push(...validated.errors);
    return base;
  }
  const address: PickupAddressInput = validated.value;

  const match = points.find(
    (point) =>
      point.seller_id === sellerId &&
      point.active === true &&
      pickupPointMatchesAddress(point, address),
  );

  if (match) {
    // Reuse the seller's existing point. A no-op row (same pin and mode) stays
    // informational so exported masters round-trip without writes, while still
    // claiming its mode and pin for cross-row conflict detection.
    base.matchedPointId = match.id;
    base.effectivePinId = match.id;
    base.pickupSignature = JSON.stringify({ action: "link", sellerId, pointId: match.id });
    base.assignmentSellerId = sellerId;
    const sameMode = modeCell.value === null || modeCell.value === current?.mode;
    if (currentPin === match.id && sameMode) {
      base.modeSignature = effectiveMode;
      base.informationalOnly = true;
      base.saveInput = null;
      return base;
    }
    base.saveInput = {
      ...saveInput,
      pickup_point_by_seller: { [sellerId]: match.id },
    };
    return base;
  }

  base.pendingAddress = true;
  base.effectivePinId = null;
  base.saveInput = {
    ...saveInput,
    pickup_address: {
      seller_id: sellerId,
      ...address,
    },
  };
  base.pickupSignature = JSON.stringify({ action: "replace", sellerId, address });
  base.assignmentSellerId = sellerId;
  return base;
}

/** Conflict signature for repeated rows of the same product in one CSV file. */
export function fulfilmentConflictError(input: {
  rowModeSignature: ProductFulfilmentMode | null;
  rowPickupSignature: string | null;
  existingMode?: ProductFulfilmentMode | null;
  existingPickup?: string | null;
}): string | null {
  if (
    input.rowModeSignature &&
    input.existingMode &&
    input.rowModeSignature !== input.existingMode
  ) {
    return `fulfilment_mode "${input.rowModeSignature}" conflicts with "${input.existingMode}" on another row for this product - keep fulfilment columns identical for every row of the same product`;
  }
  if (input.rowPickupSignature && input.existingPickup && input.rowPickupSignature !== input.existingPickup) {
    return "Pickup point/address values conflict with another row for the same product and seller - keep one consistent pickup setting";
  }
  return null;
}

/** Returns the legacy pickup columns found on any row (empty array when clean). */
export function removedPickupColumnsInRows(rows: Array<Record<string, unknown>>): string[] {
  const found = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(row, "pickup_address_action")) {
      found.add("pickup_address_action");
    }
    if (Object.prototype.hasOwnProperty.call(row, "pickup_point_code")) {
      found.add("pickup_point_code");
    }
  }
  return [...found];
}
