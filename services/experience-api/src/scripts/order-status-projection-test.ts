import assert from "node:assert/strict";
import type { CorrelationRecord } from "../store/correlation-store.js";
import type { ShipmentRecord } from "../logistics/shipment-store.js";
import type { ReturnCase } from "../store/return-store.js";
import {
  aggregateDelivery,
  aggregateFulfillment,
  aggregateReturnStatus,
  matchesOrderView,
  orderDisplayForRef,
  projectOrderStatus,
} from "../orders/order-status-projection.js";

const reference = {
  checkout_ref: "cart_test",
  owner_user_id: "cust_test",
  medusa_order_group_id: "og_test",
  medusa_order_group: {
    id: "og_test",
    customer_reference: "BK-261210-ABC123",
    shipping_address: {
      first_name: "Asha",
      last_name: "Rao",
      company: null,
      city: "Mumbai",
      province: "MH",
      country_code: "in",
      postal_code: "400001",
    },
    guest_checkout: true,
    guest_contact: { email: "asha@example.com" },
    lines: [
      { quantity: 2, seller_id: "seller_1" },
      { quantity: 1, seller_id: "seller_2" },
    ],
    seller_count: 2,
    currency_code: "inr",
    amounts: { subtotal: 100000, shipping: 0, discount: 0, total: 149900 },
    created_at: "2026-12-10T08:00:00.000Z",
  },
  payment_evidence: {
    payment_mode: "cod",
    cod_status: "pending",
    expected_minor: 149900,
    collected_minor: 0,
  },
  tryton_move_id: null,
  tryton_moves: null,
  created_at: "2026-12-10T08:00:00.000Z",
  updated_at: "2026-12-10T08:00:00.000Z",
} as CorrelationRecord;

const money = {
  order_number: "BK-261210-ABC123",
  total_minor: 149900,
  currency_code: "INR",
};

const shipment = (status: string, updatedAt: string) =>
  ({ status, updatedAt }) as ShipmentRecord;

const returnCase = (status: string, requestedAt: string, decidedAt: string | null = null) =>
  ({ status, requestedAt, decidedAt }) as ReturnCase;

const first = projectOrderStatus(
  reference,
  [shipment("booked", "2026-12-10T10:00:00.000Z")],
  [returnCase("requested", "2026-12-10T12:00:00.000Z")],
  money,
);
assert.equal(first.order_number, "BK-261210-ABC123");
assert.equal(first.customer.name, "Asha Rao");
assert.equal(first.customer.email, "a***@example.com");
assert.equal(first.destination?.city, "Mumbai");
assert.equal(first.total_minor, 149900);
assert.equal(first.currency_code, "INR");
assert.equal(first.item_count, 3);
assert.equal(first.seller_count, 2);
assert.equal(first.payment.mode, "cod");
assert.equal(first.payment.status, "pending");
assert.equal(first.fulfillment_status, "in_progress");
assert.equal(first.delivery_status, "in_transit");
assert.equal(first.return_status, "requested");
assert.equal(first.latest_update, "2026-12-10T12:00:00.000Z");

const laterShipment = projectOrderStatus(
  reference,
  [shipment("delivered", "2026-12-10T14:00:00.000Z")],
  [
    returnCase(
      "approved",
      "2026-12-10T12:00:00.000Z",
      "2026-12-10T13:00:00.000Z",
    ),
  ],
  money,
);
assert.equal(laterShipment.latest_update, "2026-12-10T14:00:00.000Z");
assert.equal(laterShipment.fulfillment_status, "fulfilled");
assert.equal(laterShipment.delivery_status, "delivered");
assert.equal(laterShipment.return_status, "in_progress");

assert.equal(aggregateFulfillment([]), "unfulfilled");
assert.equal(aggregateDelivery([]), "not_booked");
assert.equal(aggregateReturnStatus([]), "none");
assert.equal(aggregateFulfillment(["delivered", "delivery_failed"]), "exception");
assert.equal(aggregateDelivery(["delivered", "delivery_failed"]), "exception");
assert.equal(aggregateFulfillment(["delivered"]), "fulfilled");
assert.equal(aggregateDelivery(["delivered"]), "delivered");
assert.equal(aggregateFulfillment(["rto_delivered"]), "returned");
assert.equal(aggregateDelivery(["rto_delivered"]), "returned");
assert.equal(aggregateFulfillment(["booked"]), "in_progress");
assert.equal(aggregateDelivery(["booked"]), "in_transit");
assert.equal(aggregateReturnStatus(["requested", "approved"]), "requested");
assert.equal(aggregateReturnStatus(["approved", "closed"]), "in_progress");
assert.equal(aggregateReturnStatus(["closed"]), "closed");
assert.equal(aggregateReturnStatus(["rejected"]), "rejected");
assert.equal(aggregateReturnStatus(["cancelled"]), "cancelled");

assert.equal(matchesOrderView(first, "needs_action"), true);
assert.equal(matchesOrderView(first, "in_transit"), true);
assert.equal(matchesOrderView(first, "returns"), true);
assert.equal(matchesOrderView(first, "exceptions"), false);
assert.equal(matchesOrderView(first, "unlinked"), false);
assert.equal(matchesOrderView(first, "all"), true);

const unlinkedRef = {
  ...reference,
  medusa_order_group_id: null,
  medusa_order_group: null,
  owner_user_id: "cust_unlinked",
  payment_evidence: null,
} as CorrelationRecord;
const unlinked = projectOrderStatus(
  unlinkedRef,
  [],
  [],
  { order_number: null, total_minor: null, currency_code: "INR" },
  { name: "Legacy Buyer", email: "legacy@example.com" },
);
assert.equal(unlinked.order_number, "Unlinked checkout");
assert.equal(unlinked.customer.name, "Legacy Buyer");
assert.equal(unlinked.customer.email, "l***@example.com");
assert.equal(unlinked.total_minor, null);
assert.equal(unlinked.destination, null);
assert.equal(matchesOrderView(unlinked, "unlinked"), true);
assert.equal(matchesOrderView(unlinked, "needs_action"), false);

// pg returns timestamptz as Date; the projection must not leak a Date into
// latest_update, because the HTTP handler sorts it with localeCompare.
const pgDatedRef = {
  ...reference,
  medusa_order_group: null,
  created_at: new Date("2026-12-10T08:00:00.000Z"),
} as unknown as CorrelationRecord;
const pgDated = projectOrderStatus(
  pgDatedRef,
  [],
  [],
  { order_number: null, total_minor: null, currency_code: "INR" },
);
assert.equal(typeof pgDated.latest_update, "string");
assert.equal(typeof pgDated.created_at, "string");
assert.equal(pgDated.latest_update, "2026-12-10T08:00:00.000Z");
assert.equal(pgDated.created_at, "2026-12-10T08:00:00.000Z");

assert.deepEqual(orderDisplayForRef(null, null), {
  order_number: null,
  customer_name: null,
  destination_city: null,
});
assert.deepEqual(orderDisplayForRef(reference, money), {
  order_number: "BK-261210-ABC123",
  customer_name: "Asha Rao",
  destination_city: "Mumbai",
});

console.log("PASS order-status projection and aggregation tests");
