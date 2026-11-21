import assert from "node:assert/strict";
import { resolvePaymentRuntime } from "../config/payment-runtime";

assert.throws(
  () => resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "production",
    PAYMENT_ADAPTER_MODE: "simulated",
  }),
  /Refusing to start Medusa/,
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "staging",
    PAYMENT_ADAPTER_MODE: "simulated",
  }).simulatedProviderEnabled,
  true,
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "production",
    PAYMENT_ADAPTER_MODE: "provider",
    RAZORPAY_KEY_ID: "rzp_live_example",
    RAZORPAY_KEY_SECRET: "live-secret",
  }).simulatedProviderEnabled,
  false,
);

assert.throws(
  () =>
    resolvePaymentRuntime({
      BUILDKART_ENVIRONMENT: "production",
      PAYMENT_ADAPTER_MODE: "provider",
      RAZORPAY_KEY_ID: "rzp_test_example",
      RAZORPAY_KEY_SECRET: "test-secret",
    }),
  /test keys are not permitted in production/,
  "production must refuse Razorpay test keys",
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "staging",
    PAYMENT_ADAPTER_MODE: "provider",
    RAZORPAY_KEY_ID: "rzp_test_example",
    RAZORPAY_KEY_SECRET: "test-secret",
  }).providerEnabled,
  true,
  "staging may use Razorpay test keys",
);

assert.throws(
  () =>
    resolvePaymentRuntime({
      BUILDKART_ENVIRONMENT: "staging",
      PAYMENT_ADAPTER_MODE: "provider",
      RAZORPAY_KEY_ID: "rzp_live_example",
      RAZORPAY_KEY_SECRET: "live-secret",
    }),
  /live Razorpay keys are not permitted outside production/,
  "staging must refuse live Razorpay keys by default",
);

assert.throws(
  () =>
    resolvePaymentRuntime({
      BUILDKART_ENVIRONMENT: "production",
      PAYMENT_ADAPTER_MODE: "cod",
    }),
  /ALLOW_COD_ONLY_PRODUCTION/,
  "COD-only production must be explicitly acknowledged",
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "production",
    PAYMENT_ADAPTER_MODE: "cod",
    ALLOW_COD_ONLY_PRODUCTION: "true",
  }).codOnlyEnabled,
  true,
  "COD-only production enables the COD provider without Razorpay keys",
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "staging",
    PAYMENT_ADAPTER_MODE: "cod",
  }).codOnlyEnabled,
  true,
  "staging may run COD-only",
);

assert.equal(
  resolvePaymentRuntime({
    BUILDKART_ENVIRONMENT: "staging",
    PAYMENT_ADAPTER_MODE: "provider",
    RAZORPAY_KEY_ID: "rzp_live_example",
    RAZORPAY_KEY_SECRET: "live-secret",
    ALLOW_LIVE_PAYMENTS_IN_STAGING: "true",
  }).providerEnabled,
  true,
  "an explicit, authorized override may permit live verification",
);

assert.throws(
  () =>
    resolvePaymentRuntime({
      BUILDKART_ENVIRONMENT: "staging",
      PAYMENT_ADAPTER_MODE: "provider",
    }),
  /RAZORPAY_KEY_ID/,
);

console.log("PASS: Medusa payment configuration fails closed in production.");
