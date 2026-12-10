import type { CorrelationRecord } from "../store/correlation-store.js";
import type { ShipmentRecord } from "../logistics/shipment-store.js";
import type { ReturnCase } from "../store/return-store.js";

/**
 * Pure order-level projection for the operator fulfillment queue.
 *
 * The HTTP handler owns fetching and pagination; this module owns the display
 * contract so the aggregation and latest-update rules can be tested without a
 * database or a running service.
 */

export type OrderMoneySummary = {
  order_number: string | null;
  total_minor: number | null;
  currency_code: string;
};

export type OrderCustomerIdentity = {
  name?: string | null;
  email?: string | null;
};

export type OrderStatusProjection = {
  order_id: string;
  order_number: string;
  medusa_order_group_id: string | null;
  owner_user_id: string | null;
  created_at: string;
  customer: { name: string | null; email: string | null; id: string | null };
  destination: {
    city: string | null;
    region: string | null;
    country_code: string | null;
    postal_code: string | null;
  } | null;
  total_minor: number | null;
  currency_code: string;
  item_count: number;
  seller_count: number;
  payment: {
    mode: string | null;
    status: string | null;
    expected_minor: number | null;
    collected_minor: number | null;
  };
  fulfillment_status: string;
  delivery_status: string;
  return_status: string;
  shipment_statuses: string[];
  shipment_count: number;
  latest_shipment_update: string | null;
  return_statuses: string[];
  return_count: number;
  latest_return_update: string | null;
  latest_update: string;
};

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function maskEmailForList(value: string | null): string | null {
  if (!value || !value.includes("@")) return null;
  const [local, domain] = value.split("@");
  if (!local || !domain) return null;
  return `${local.slice(0, 1)}***@${domain}`;
}

export function csvSet(value: string | null): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

const shipmentExceptionStatuses = new Set(["delivery_failed", "damaged", "lost"]);
const shipmentReturnedStatuses = new Set(["rto_delivered", "returned_to_seller"]);
const shipmentOutStatuses = new Set([
  "out_for_delivery",
  "delivery_attempted",
  "buyer_action_required",
]);
const shipmentInTransitStatuses = new Set([
  "booked",
  "ready_for_pickup",
  "picked_up",
  "in_transit",
  "delayed",
  "returning_to_seller",
  "rto_in_transit",
]);

export function aggregateFulfillment(statuses: string[]): string {
  if (statuses.length === 0) return "unfulfilled";
  if (statuses.some((status) => shipmentExceptionStatuses.has(status))) return "exception";
  if (statuses.every((status) => shipmentReturnedStatuses.has(status))) return "returned";
  if (statuses.every((status) => status === "delivered")) return "fulfilled";
  if (statuses.some((status) => ["delivered", "partially_delivered"].includes(status))) {
    return "partially_fulfilled";
  }
  return "in_progress";
}

export function aggregateDelivery(statuses: string[]): string {
  if (statuses.length === 0) return "not_booked";
  if (statuses.some((status) => shipmentExceptionStatuses.has(status))) return "exception";
  if (statuses.some((status) => shipmentOutStatuses.has(status))) return "out_for_delivery";
  if (statuses.some((status) => shipmentInTransitStatuses.has(status))) return "in_transit";
  if (statuses.every((status) => status === "delivered")) return "delivered";
  if (statuses.every((status) => shipmentReturnedStatuses.has(status))) return "returned";
  if (statuses.some((status) => ["delivered", "partially_delivered"].includes(status))) {
    return "partially_delivered";
  }
  if (statuses.every((status) => status === "cancelled")) return "cancelled";
  return "in_progress";
}

export function aggregateReturnStatus(statuses: string[]): string {
  if (statuses.length === 0) return "none";
  if (statuses.some((status) => ["requested", "under_review"].includes(status))) {
    return "requested";
  }
  if (
    statuses.some((status) =>
      [
        "approved",
        "pickup_scheduled",
        "pickup_attempted",
        "in_return_transit",
        "received",
        "inspection_pending",
        "inspection_complete",
      ].includes(status),
    )
  ) {
    return "in_progress";
  }
  if (statuses.every((status) => status === "closed")) return "closed";
  if (statuses.some((status) => status === "rejected")) return "rejected";
  if (statuses.some((status) => status === "cancelled")) return "cancelled";
  return "in_progress";
}

export function projectOrderStatus(
  ref: CorrelationRecord,
  shipments: ShipmentRecord[],
  orderReturns: ReturnCase[],
  money: OrderMoneySummary,
  identity?: OrderCustomerIdentity | null,
): OrderStatusProjection {
  const group = (ref.medusa_order_group ?? {}) as Record<string, unknown>;
  const address = (group.shipping_address ?? null) as Record<string, unknown> | null;
  const guestContact = (group.guest_contact ?? null) as Record<string, unknown> | null;
  const lines = Array.isArray(group.lines)
    ? (group.lines as Array<Record<string, unknown>>)
    : [];
  // pg returns timestamptz columns as Date objects even though the store's
  // TypeScript row type says string. Normalize before any localeCompare/sort.
  const rawCreatedAt = ref.created_at as unknown;
  const createdAt =
    rawCreatedAt instanceof Date
      ? rawCreatedAt.toISOString()
      : String(rawCreatedAt);
  const shipmentStatuses = [...new Set(shipments.map((shipment) => shipment.status))];
  const returnStatuses = [...new Set(orderReturns.map((record) => record.status))];
  const latestShipmentUpdate =
    shipments.map((shipment) => shipment.updatedAt).sort().at(-1) ?? null;
  const latestReturnUpdate =
    orderReturns
      .map((record) => record.decidedAt ?? record.requestedAt)
      .sort()
      .at(-1) ?? null;
  const latestUpdate =
    [latestShipmentUpdate, latestReturnUpdate, createdAt]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? createdAt;
  const customerName =
    [stringOrNull(address?.first_name), stringOrNull(address?.last_name)]
      .filter(Boolean)
      .join(" ") ||
    stringOrNull(address?.company) ||
    stringOrNull(identity?.name) ||
    null;
  const sellerCount =
    numberOrNull(group.seller_count) ??
    new Set(
      lines
        .map((line) => stringOrNull(line.seller_id))
        .filter((value): value is string => Boolean(value)),
    ).size;
  const destination = address
    ? {
        city: stringOrNull(address.city),
        region: stringOrNull(address.province),
        country_code: stringOrNull(address.country_code),
        postal_code: stringOrNull(address.postal_code),
      }
    : null;
  const paymentEvidence = (ref.payment_evidence ?? {}) as Record<string, unknown>;

  return {
    order_id: ref.checkout_ref,
    order_number: money.order_number ?? "Unlinked checkout",
    medusa_order_group_id: ref.medusa_order_group_id,
    owner_user_id: ref.owner_user_id,
    created_at: createdAt,
    customer: {
      name: customerName,
      email: maskEmailForList(
        stringOrNull(guestContact?.email) ?? stringOrNull(identity?.email),
      ),
      id: ref.owner_user_id,
    },
    destination:
      destination && Object.values(destination).some((value) => value !== null)
        ? destination
        : null,
    total_minor: money.total_minor,
    currency_code: money.currency_code,
    item_count: lines.reduce(
      (total, line) => total + (numberOrNull(line.quantity) ?? 0),
      0,
    ),
    seller_count: sellerCount,
    payment: {
      mode: stringOrNull(paymentEvidence.payment_mode),
      status:
        stringOrNull(paymentEvidence.cod_status) ??
        stringOrNull(paymentEvidence.provider_status),
      expected_minor: numberOrNull(paymentEvidence.expected_minor),
      collected_minor: numberOrNull(paymentEvidence.collected_minor),
    },
    fulfillment_status: aggregateFulfillment(shipmentStatuses),
    delivery_status: aggregateDelivery(shipmentStatuses),
    return_status: aggregateReturnStatus(returnStatuses),
    shipment_statuses: shipmentStatuses,
    shipment_count: shipments.length,
    latest_shipment_update: latestShipmentUpdate,
    return_statuses: returnStatuses,
    return_count: orderReturns.length,
    latest_return_update: latestReturnUpdate,
    latest_update: latestUpdate,
  };
}

export function orderDisplayForRef(
  ref: CorrelationRecord | null | undefined,
  money: OrderMoneySummary | null,
): {
  order_number: string | null;
  customer_name: string | null;
  destination_city: string | null;
} {
  if (!ref) {
    return { order_number: null, customer_name: null, destination_city: null };
  }
  const group = (ref.medusa_order_group ?? {}) as Record<string, unknown>;
  const address = (group.shipping_address ?? null) as Record<string, unknown> | null;
  const name =
    [stringOrNull(address?.first_name), stringOrNull(address?.last_name)]
      .filter(Boolean)
      .join(" ") ||
    stringOrNull(address?.company) ||
    null;
  return {
    order_number: money?.order_number ?? null,
    customer_name: name,
    destination_city: stringOrNull(address?.city),
  };
}

export function matchesOrderView(row: OrderStatusProjection, view: string): boolean {
  if (view === "needs_action") {
    return Boolean(row.medusa_order_group_id) &&
      ["unfulfilled", "in_progress", "partially_fulfilled", "exception"].includes(
        row.fulfillment_status,
      );
  }
  if (view === "unlinked") return !row.medusa_order_group_id;
  if (view === "in_transit") {
    return ["in_transit", "out_for_delivery", "partially_delivered"].includes(
      row.delivery_status,
    );
  }
  if (view === "delivered") return row.delivery_status === "delivered";
  if (view === "returns") return row.return_status !== "none";
  if (view === "exceptions") {
    return (
      row.fulfillment_status === "exception" || row.delivery_status === "exception"
    );
  }
  return true;
}
