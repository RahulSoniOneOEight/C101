import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultFulfilmentMethod,
  fulfilmentStatusMessage,
  normaliseFulfilmentModeStatus,
  pickupAvailabilityMessage,
  productFulfilmentSummary,
} from "../lib/fulfilment.ts";

test("product fulfilment normalises modes and fails closed", () => {
  const missing = productFulfilmentSummary(null);
  assert.equal(missing.mode, "both");
  assert.equal(missing.allows_delivery, true);
  assert.equal(missing.allows_pickup, true);

  const pickupOnly = productFulfilmentSummary({
    mode: "pickup_only",
    allows_delivery: false,
    allows_pickup: true,
    configuration_error: null,
  });
  assert.equal(pickupOnly.mode, "pickup_only");
  assert.equal(pickupOnly.allows_delivery, false);
  assert.equal(pickupOnly.allows_pickup, true);
  assert.equal(defaultFulfilmentMethod(pickupOnly), "pickup");

  const deliveryOnly = productFulfilmentSummary({
    mode: "delivery_only",
    allows_delivery: true,
    allows_pickup: false,
    configuration_error: null,
  });
  assert.equal(defaultFulfilmentMethod(deliveryOnly), "delivery");

  const broken = productFulfilmentSummary({
    mode: null,
    allows_delivery: false,
    allows_pickup: false,
    configuration_error: "bad mode",
  });
  assert.equal(broken.allows_delivery, false);
  assert.equal(broken.allows_pickup, false);
  assert.equal(broken.configuration_error, "bad mode");
});

test("structured mode status messages surface server reasons", () => {
  assert.equal(
    fulfilmentStatusMessage("delivery", {
      eligible: false,
      status: "ineligible",
      reasons: ["delivery_not_offered"],
      message: null,
      affectedLineIds: ["line_1"],
    }),
    "One or more items in this cart are pickup-only.",
  );
  assert.equal(
    fulfilmentStatusMessage("pickup", {
      eligible: false,
      status: "ineligible",
      reasons: ["pickup_multiple_sellers"],
      message: "Pickup is available only when every item in the cart is from one seller.",
      affectedLineIds: [],
    }),
    "Pickup is available only when every item in the cart is from one seller.",
  );
  assert.equal(
    fulfilmentStatusMessage("pickup", {
      eligible: true,
      status: "eligible",
      reasons: [],
      message: null,
      affectedLineIds: [],
    }),
    null,
  );
  assert.match(
    pickupAvailabilityMessage("no_coverage", "313001"),
    /313001/,
  );
  assert.equal(
    pickupAvailabilityMessage("pin_mismatch", "313001"),
    "This product's pickup point differs from the pickup point serving your pincode.",
  );
  assert.equal(
    pickupAvailabilityMessage("coverage_disabled"),
    "Pickup coverage is not enabled for this store.",
  );
});

test("structured status normalisation maps delivery/pickup eligibility", () => {
  const delivery = normaliseFulfilmentModeStatus({
    eligible: false,
    status: "ineligible",
    reasons: ["delivery_not_offered"],
    message: "One or more items in this cart are pickup-only.",
    affected_line_ids: ["line_1"],
  });
  assert.equal(delivery?.eligible, false);
  assert.equal(delivery?.status, "ineligible");
  assert.deepEqual(delivery?.reasons, ["delivery_not_offered"]);
  assert.deepEqual(delivery?.affectedLineIds, ["line_1"]);

  const pickup = normaliseFulfilmentModeStatus({
    eligible: false,
    status: "requires_pincode",
    reasons: ["pickup_pincode_missing"],
  });
  assert.equal(pickup?.status, "requires_pincode");
  assert.equal(pickup?.eligible, false);
  assert.equal(pickup?.message, null);

  assert.equal(normaliseFulfilmentModeStatus(null), null);
  assert.equal(normaliseFulfilmentModeStatus("bad"), null);
});
