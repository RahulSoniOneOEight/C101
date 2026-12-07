/**
 * Saved-view rules for the order workbench.
 *
 * Kept in their own module with no imports so they can be unit-tested without Medusa, a database or
 * a network — the same shape as the payment guard test. Everything here answers one question: does
 * this order belong in the view?
 */

export type OrderView = "all" | "unfulfilled" | "cod-pending";

export const ORDER_VIEWS: OrderView[] = ["all", "unfulfilled", "cod-pending"];

export interface ViewableOrder {
  status: string | null;
  fulfillment_status: string | null;
  payment_status: string | null;
}

export function parseOrderView(value: unknown): OrderView {
  const candidate = String(value ?? "all").toLowerCase();
  return ORDER_VIEWS.includes(candidate as OrderView) ? (candidate as OrderView) : "all";
}

/** Nothing has left the warehouse yet. A cancelled order needs no packing. */
export function isUnfulfilled(order: Pick<ViewableOrder, "status" | "fulfillment_status">): boolean {
  if (order.status === "canceled") return false;
  return (
    order.fulfillment_status !== "fulfilled" &&
    order.fulfillment_status !== "delivered" &&
    order.fulfillment_status !== "partially_delivered"
  );
}

/**
 * Cash on delivery has not been collected yet.
 *
 * Production is COD-only, so "not captured" is the same set as "COD pending". The payment status is
 * used rather than the provider, so adding a prepaid method later does not change the meaning: a
 * captured payment drops out, and a cancelled or refunded order never enters.
 */
export function isCodPending(order: Pick<ViewableOrder, "status" | "payment_status">): boolean {
  if (order.status === "canceled") return false;
  return order.payment_status !== "captured" && order.payment_status !== "refunded";
}

export function matchesView(order: ViewableOrder, view: OrderView): boolean {
  if (view === "unfulfilled") return isUnfulfilled(order);
  if (view === "cod-pending") return isCodPending(order);
  return true;
}
