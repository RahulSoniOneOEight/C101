import assert from "node:assert/strict";
import {
  isCodPending,
  isUnfulfilled,
  matchesView,
  parseOrderView,
} from "../api/admin/buildkart/order-channels/order-views";

/**
 * The two saved views are the ones the operations desk relies on to find work, so their edges matter
 * more than their happy path: a fulfilled order must never appear under "Unfulfilled", a cancelled
 * order must never appear under either, and an unknown view name must fall back to everything
 * instead of silently showing an empty list.
 */

const order = (overrides: Partial<Parameters<typeof isUnfulfilled>[0] & Parameters<typeof isCodPending>[0]> = {}) => ({
  status: "completed" as string | null,
  fulfillment_status: "not_fulfilled" as string | null,
  payment_status: "awaiting" as string | null,
  ...overrides,
});

assert.equal(isUnfulfilled(order()), true, "an unshipped order is unfulfilled");
assert.equal(isUnfulfilled(order({ fulfillment_status: "fulfilled" })), false, "a fulfilled order is not");
assert.equal(isUnfulfilled(order({ fulfillment_status: "delivered" })), false, "a delivered order is not");
assert.equal(
  isUnfulfilled(order({ fulfillment_status: "partially_delivered" })),
  false,
  "a partly delivered order is not waiting to be packed",
);
assert.equal(isUnfulfilled(order({ status: "canceled" })), false, "a cancelled order needs no packing");
assert.equal(isUnfulfilled(order({ fulfillment_status: "partially_fulfilled" })), true, "a half-packed order still needs work");
console.log("PASS unfulfilled view selects exactly the orders awaiting packing");

assert.equal(isCodPending(order()), true, "an uncaptured payment is pending");
assert.equal(isCodPending(order({ payment_status: "not_paid" })), true, "not paid is pending");
assert.equal(isCodPending(order({ payment_status: "captured" })), false, "captured cash is not pending");
assert.equal(isCodPending(order({ payment_status: "refunded" })), false, "refunded cash is not pending");
assert.equal(isCodPending(order({ status: "canceled" })), false, "a cancelled order collects nothing");
console.log("PASS COD pending view selects exactly the uncollected cash");

assert.equal(matchesView(order(), "all"), true, "everything matches the all view");
assert.equal(matchesView(order({ fulfillment_status: "delivered", payment_status: "captured" }), "unfulfilled"), false);
assert.equal(matchesView(order({ fulfillment_status: "delivered", payment_status: "captured" }), "cod-pending"), false);
console.log("PASS a finished order appears in neither work view");

assert.equal(parseOrderView("unfulfilled"), "unfulfilled");
assert.equal(parseOrderView("COD-PENDING"), "cod-pending", "the view name is case-insensitive");
assert.equal(parseOrderView(undefined), "all");
assert.equal(parseOrderView("nonsense"), "all", "an unknown view falls back to everything, not nothing");
console.log("PASS an unknown view name falls back to everything");
