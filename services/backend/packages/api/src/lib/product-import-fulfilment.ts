import {
  PICKUP_ACTION_VALUES,
  parseFulfilmentModeCell,
  parsePickupAddressActionCell,
  validatePickupAddress,
  type PickupAddressAction,
  type PickupAddressInput,
  type ProductFulfilmentMode,
} from "./product-fulfilment";
import type { PickupPointRecord } from "./pickup-points";
import type { StudioFulfilmentInput } from "./product-studio";

export type BulkFulfilmentRow = Record<string, string | undefined>;

export type ExistingFulfilmentSnapshot = {
  mode: ProductFulfilmentMode;
  pickup_point_by_seller: Record<string, string>;
  configuration_error: string | null;
};

export type FulfilmentRowPlan = {
  errors: string[];
  /** True when any fulfilment column carried a value. */
  provided: boolean;
  mode: ProductFulfilmentMode | null;
  assignment:
    | { action: "link"; sellerId: string; pointId: string; pointCode: string }
    | { action: "replace"; sellerId: string; address: PickupAddressInput }
    | { action: "clear"; sellerId: string }
    | null;
  /** Product Studio fulfilment payload; null when nothing changes. */
  saveInput: StudioFulfilmentInput | null;
  effectiveMode: ProductFulfilmentMode;
  effectivePinId: string | null;
  pendingAddress: boolean;
  informationalOnly: boolean;
  modeSignature: ProductFulfilmentMode | null;
  pickupSignature: string | null;
  /** Normalised seller id the row's pickup action belongs to (for conflict checks). */
  assignmentSellerId: string | null;
};

const clean = (value: unknown) => String(value ?? "").trim();

export function fulfilmentSnapshotFromMetadata(
  parsed:
    | { ok: true; config: { mode: ProductFulfilmentMode; pickup_point_by_seller: Record<string, string> } }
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
    clean(row.pickup_point_code) ||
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

function sameCell(provided: string, expected: string): boolean {
  const left = provided.trim();
  const right = expected.trim();
  if (!left) return true; // blank keeps current
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * Parse one CSV row's fulfilment columns.
 *
 * Blank cells keep current values on update. An explicit `pickup_address_action`
 * (`link` / `replace` / `clear`) changes the seller-scoped assignment. Re-importing
 * exported address cells without an action is a no-op only when they still match
 * the current point; changed cells without an action are rejected.
 */
export function planFulfilmentRow(input: {
  row: BulkFulfilmentRow;
  sellerId: string | null;
  current: ExistingFulfilmentSnapshot | null;
  points: PickupPointRecord[];
}): FulfilmentRowPlan {
  const { row, sellerId, current, points } = input;
  const errors: string[] = [];
  const modeCell = parseFulfilmentModeCell(row.fulfilment_mode);
  if (modeCell.error) errors.push(modeCell.error);
  const actionCell = parsePickupAddressActionCell(row.pickup_address_action);
  if (actionCell.error) errors.push(actionCell.error);
  const action: PickupAddressAction | null = actionCell.value;
  const pointCode = clean(row.pickup_point_code);
  const cellsPresent = pickupCellsPresent(row);
  const provided = Boolean(
    clean(row.fulfilment_mode) ||
      clean(row.pickup_address_action) ||
      cellsPresent,
  );
  const currentPin = sellerId
    ? current?.pickup_point_by_seller?.[sellerId] ?? null
    : null;
  const currentPoint = currentPin
    ? points.find((point) => point.id === currentPin) ?? null
    : null;

  const base = {
    errors,
    provided,
    mode: modeCell.value,
    assignment: null as FulfilmentRowPlan["assignment"],
    saveInput: null as StudioFulfilmentInput | null,
    effectiveMode: (modeCell.value ?? current?.mode ?? "both") as ProductFulfilmentMode,
    effectivePinId: currentPin,
    pendingAddress: false,
    informationalOnly: false,
    modeSignature: modeCell.value,
    pickupSignature: null as string | null,
    assignmentSellerId: null as string | null,
  };
  if (!provided) return base;

  if ((action || cellsPresent) && !sellerId) {
    errors.push("seller is required when pickup point or address columns are used");
  }

  if (!action) {
    if (cellsPresent) {
      if (!current) {
        errors.push(
          "pickup_address_action is required when pickup point or address columns are provided on a new product",
        );
      } else if (sellerId) {
        const expected = {
          pickup_point_code: currentPoint?.code ?? "",
          pickup_point_name: currentPoint?.name ?? "",
          pickup_address_1: currentPoint?.address_1 ?? "",
          pickup_address_2: currentPoint?.address_2 ?? "",
          pickup_city: currentPoint?.city ?? "",
          pickup_state: currentPoint?.state ?? "",
          pickup_pincode: currentPoint?.pincode ?? "",
          pickup_phone: currentPoint?.phone ?? "",
          pickup_hours: currentPoint?.hours ?? "",
        };
        const changed = Object.keys(expected).some((key) => {
          const value = clean(row[key]);
          return value && !sameCell(value, expected[key as keyof typeof expected]);
        });
        if (changed) {
          errors.push(
            "pickup address/point cells changed without pickup_address_action - use link, replace or clear",
          );
        } else {
          base.informationalOnly = true;
        }
      }
    } else {
      // Mode-only row.
      base.informationalOnly = modeCell.value === null;
    }
  } else if (action === "link") {
    if (!pointCode) {
      errors.push("pickup_point_code is required for pickup_address_action link");
    }
    if (
      [
        "pickup_point_name",
        "pickup_address_1",
        "pickup_address_2",
        "pickup_city",
        "pickup_state",
        "pickup_pincode",
        "pickup_phone",
        "pickup_hours",
      ].some((key) => clean(row[key]))
    ) {
      errors.push("Address columns are not allowed with pickup_address_action link");
    }
    if (pointCode && sellerId) {
      const point = points.find(
        (entry) =>
          entry.code.trim().toLowerCase() === pointCode.toLowerCase() &&
          entry.seller_id === sellerId,
      );
      if (!point) {
        errors.push(`pickup point code "${pointCode}" was not found for this seller`);
      } else if (!point.active) {
        errors.push(`pickup point "${point.code}" is inactive`);
      } else {
        base.assignment = {
          action: "link",
          sellerId,
          pointId: point.id,
          pointCode: point.code,
        };
        base.effectivePinId = point.id;
        base.pickupSignature = JSON.stringify({
          action: "link",
          sellerId,
          pointId: point.id,
        });
        base.assignmentSellerId = sellerId;
      }
    }
  } else if (action === "replace") {
    if (pointCode) {
      errors.push("pickup_point_code is not allowed with pickup_address_action replace");
    }
    const validated = validatePickupAddress({
      point_name: row.pickup_point_name,
      address_1: row.pickup_address_1,
      address_2: row.pickup_address_2,
      city: row.pickup_city,
      state: row.pickup_state,
      pincode: row.pickup_pincode,
      phone: row.pickup_phone,
      hours: row.pickup_hours,
    });
    for (const message of validated.errors) errors.push(message);
    if (validated.value && sellerId) {
      base.assignment = {
        action: "replace",
        sellerId,
        address: validated.value,
      };
      base.effectivePinId = null;
      base.pendingAddress = true;
      base.pickupSignature = JSON.stringify({
        action: "replace",
        sellerId,
        address: validated.value,
      });
      base.assignmentSellerId = sellerId;
    }
  } else if (action === "clear") {
    if (pointCode || cellsPresent) {
      errors.push(
        "Remove pickup point/address columns when pickup_address_action is clear",
      );
    }
    if (!current) {
      errors.push("pickup_address_action clear requires an existing product pickup assignment");
    }
    if (sellerId) {
      base.assignment = { action: "clear", sellerId };
      base.effectivePinId = null;
      base.pickupSignature = JSON.stringify({ action: "clear", sellerId });
      base.assignmentSellerId = sellerId;
    }
  }

  if (errors.length > 0) return base;

  if (base.informationalOnly) {
    return base;
  }

  const saveInput: StudioFulfilmentInput = {};
  if (modeCell.value) saveInput.mode = modeCell.value;
  if (base.assignment) {
    if (base.assignment.action === "link") {
      saveInput.pickup_point_by_seller = {
        [base.assignment.sellerId]: base.assignment.pointId,
      };
    } else if (base.assignment.action === "clear") {
      saveInput.pickup_point_by_seller = {
        [base.assignment.sellerId]: null,
      };
    } else {
      const address = base.assignment.address;
      saveInput.pickup_address = {
        seller_id: base.assignment.sellerId,
        point_name: address.point_name,
        address_1: address.address_1,
        address_2: address.address_2,
        city: address.city,
        state: address.state,
        pincode: address.pincode,
        phone: address.phone,
        hours: address.hours,
      };
    }
  }
  base.saveInput =
    Object.keys(saveInput).length > 0 ? saveInput : null;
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
  if (
    input.rowPickupSignature &&
    input.existingPickup &&
    input.rowPickupSignature !== input.existingPickup
  ) {
    return "Pickup point/address values conflict with another row for the same product and seller - keep one consistent pickup setting";
  }
  return null;
}

export { PICKUP_ACTION_VALUES };
