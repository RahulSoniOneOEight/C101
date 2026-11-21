export const SIMULATED_PAYMENT_PROVIDER_ID = "pp_simulated_simulated";
export const RAZORPAY_PAYMENT_PROVIDER_ID = "pp_razorpay_razorpay";
export const COD_PAYMENT_PROVIDER_ID = "pp_cod_cod";

export type PaymentAdapterMode = "simulated" | "provider" | "cod";

export interface PaymentRuntime {
  environment: string;
  mode: PaymentAdapterMode;
  simulatedProviderEnabled: boolean;
  providerEnabled: boolean;
  codOnlyEnabled: boolean;
}

/**
 * Resolve the backend payment mode and fail closed before Medusa registers providers.
 * The simulated provider is permitted only in non-production environments.
 */
export function resolvePaymentRuntime(
  env: Record<string, string | undefined>,
): PaymentRuntime {
  const environment = (
    env.BUILDKART_ENVIRONMENT ?? env.NODE_ENV ?? "development"
  ).trim();
  const mode = (env.PAYMENT_ADAPTER_MODE ?? "simulated").trim();

  if (mode !== "simulated" && mode !== "provider" && mode !== "cod") {
    throw new Error(`Unknown PAYMENT_ADAPTER_MODE: ${mode}`);
  }

  if (environment === "production" && mode === "simulated") {
    throw new Error(
      "Refusing to start Medusa: simulated payment provider is configured for production. " +
        "Simulated payment is development/staging only.",
    );
  }

  if (mode === "cod" && environment === "production" && env.ALLOW_COD_ONLY_PRODUCTION !== "true") {
    throw new Error(
      "COD-only production requires ALLOW_COD_ONLY_PRODUCTION=true. " +
        "Prepaid is disabled; confirm the scope reduction explicitly.",
    );
  }

  if (mode === "provider") {
    if (!env.RAZORPAY_KEY_ID?.trim() || !env.RAZORPAY_KEY_SECRET?.trim()) {
      throw new Error(
        "PAYMENT_ADAPTER_MODE=provider requires RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
      );
    }
    if (
      environment === "production" &&
      env.RAZORPAY_KEY_ID.trim().startsWith("rzp_test")
    ) {
      throw new Error(
        "Refusing to start Medusa: Razorpay test keys are not permitted in production. " +
          "Install live keys and rotate the webhook secret before launch.",
      );
    }
    if (
      environment !== "production" &&
      env.RAZORPAY_KEY_ID.trim().startsWith("rzp_live") &&
      env.ALLOW_LIVE_PAYMENTS_IN_STAGING !== "true"
    ) {
      throw new Error(
        "Refusing to start Medusa: live Razorpay keys are not permitted outside production. " +
          "Use test keys for staging. An authorized launch verification may set " +
          "ALLOW_LIVE_PAYMENTS_IN_STAGING=true explicitly.",
      );
    }
  }

  return {
    environment,
    mode,
    simulatedProviderEnabled: mode === "simulated",
    providerEnabled: mode === "provider",
    codOnlyEnabled: mode === "cod",
  };
}
