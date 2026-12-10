import { titleCaseLabel } from "./format";

export type BadgeColor =
  | "green"
  | "red"
  | "blue"
  | "orange"
  | "grey"
  | "purple";

export type StatusPresentation = {
  label: string;
  color: BadgeColor;
};

const GREY: StatusPresentation = { label: "Unknown", color: "grey" };

function present(
  value: string | null | undefined,
  labels: Record<string, string>,
  colors: Record<string, BadgeColor>,
): StatusPresentation {
  if (!value) return GREY;
  return {
    label: labels[value] ?? titleCaseLabel(value),
    color: colors[value] ?? "grey",
  };
}

const FULFILLMENT_LABELS: Record<string, string> = {
  unfulfilled: "Unfulfilled",
  in_progress: "In progress",
  partially_fulfilled: "Partially fulfilled",
  fulfilled: "Fulfilled",
  exception: "Exception",
  returned: "Returned",
};

const FULFILLMENT_COLORS: Record<string, BadgeColor> = {
  unfulfilled: "orange",
  in_progress: "blue",
  partially_fulfilled: "orange",
  fulfilled: "green",
  exception: "red",
  returned: "purple",
};

const DELIVERY_LABELS: Record<string, string> = {
  not_booked: "Not booked",
  booked: "Booked",
  ready_for_pickup: "Ready for pickup",
  picked_up: "Picked up",
  in_transit: "In transit",
  delayed: "Delayed",
  delivery_failed: "Delivery failed",
  out_for_delivery: "Out for delivery",
  delivery_attempted: "Delivery attempted",
  buyer_action_required: "Buyer action required",
  partially_delivered: "Partially delivered",
  damaged: "Damaged",
  lost: "Lost",
  delivered: "Delivered",
  returning_to_seller: "Returning to seller",
  returned_to_seller: "Returned to seller",
  rto_in_transit: "RTO in transit",
  rto_delivered: "RTO delivered",
  cancelled: "Cancelled",
  exception: "Exception",
  returned: "Returned",
};

const DELIVERY_COLORS: Record<string, BadgeColor> = {
  not_booked: "grey",
  booked: "blue",
  ready_for_pickup: "blue",
  picked_up: "blue",
  in_transit: "blue",
  delayed: "orange",
  delivery_failed: "red",
  out_for_delivery: "blue",
  delivery_attempted: "orange",
  buyer_action_required: "orange",
  partially_delivered: "orange",
  damaged: "red",
  lost: "red",
  delivered: "green",
  returning_to_seller: "purple",
  returned_to_seller: "purple",
  rto_in_transit: "purple",
  rto_delivered: "purple",
  cancelled: "grey",
  exception: "red",
  returned: "purple",
};

const RETURN_LABELS: Record<string, string> = {
  none: "No return",
  requested: "Requested",
  under_review: "Under review",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  pickup_scheduled: "Pickup scheduled",
  pickup_attempted: "Pickup attempted",
  in_return_transit: "In return transit",
  received: "Received",
  inspection_pending: "Inspection pending",
  inspection_complete: "Inspection complete",
  in_progress: "In progress",
  closed: "Closed",
};

const RETURN_COLORS: Record<string, BadgeColor> = {
  none: "grey",
  requested: "orange",
  under_review: "blue",
  approved: "green",
  rejected: "red",
  cancelled: "grey",
  pickup_scheduled: "blue",
  pickup_attempted: "orange",
  in_return_transit: "blue",
  received: "blue",
  inspection_pending: "orange",
  inspection_complete: "green",
  in_progress: "blue",
  closed: "green",
};

const PAYMENT_LABELS: Record<string, string> = {
  cod: "COD",
  prepaid: "Prepaid",
  pending: "COD pending",
  authorized: "Authorized",
  captured: "Paid",
  paid: "Paid",
  refunded: "Refunded",
  failed: "Failed",
  canceled: "Cancelled",
  cancelled: "Cancelled",
};

const PAYMENT_COLORS: Record<string, BadgeColor> = {
  cod: "orange",
  prepaid: "blue",
  pending: "orange",
  authorized: "blue",
  captured: "green",
  paid: "green",
  refunded: "orange",
  failed: "red",
  canceled: "grey",
  cancelled: "grey",
};

export const fulfillmentStatus = (value: string | null | undefined) =>
  present(value, FULFILLMENT_LABELS, FULFILLMENT_COLORS);

export const deliveryStatus = (value: string | null | undefined) =>
  present(value, DELIVERY_LABELS, DELIVERY_COLORS);

export const returnStatus = (value: string | null | undefined) =>
  present(value, RETURN_LABELS, RETURN_COLORS);

export const paymentStatus = (value: string | null | undefined) =>
  present(value, PAYMENT_LABELS, PAYMENT_COLORS);

export const shipmentStatus = (value: string | null | undefined) =>
  present(value, DELIVERY_LABELS, DELIVERY_COLORS);

export const returnCaseStatus = (value: string | null | undefined) =>
  present(value, RETURN_LABELS, RETURN_COLORS);
