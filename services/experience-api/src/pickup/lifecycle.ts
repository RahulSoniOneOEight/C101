import { createHash, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Pickup order lifecycle (Phase 3).
 *
 *   awaiting_pickup ──► ready_for_pickup ──► collected
 *         │                    │
 *         └──── cancelled ◄────┘
 *
 * The seller moves an order to `ready_for_pickup`, which issues a one-time 6-digit
 * collection code (stored hashed, emailed to the buyer). The seller enters the code at
 * hand-over together with the payment method; the order then becomes `collected`.
 */

export type PickupLifecycleStatus =
  | "awaiting_pickup"
  | "ready_for_pickup"
  | "collected"
  | "cancelled";

export const PICKUP_OTP_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours from "ready"
export const PICKUP_OTP_MAX_ATTEMPTS = 5;

export type PickupLifecycleState = {
  status: PickupLifecycleStatus;
  /** ISO timestamp the current code was issued, or null when no code is live. */
  otpExpiresAt?: string | null;
  otpAttempts?: number;
};

export type PickupAction = "ready" | "collect" | "cancel";

export type PickupActionProblem = {
  code:
    | "invalid-transition"
    | "otp-expired"
    | "otp-locked"
    | "otp-missing"
    | "payment-method-required";
  status: number;
  message: string;
};

/** A human-readable 6-digit collection code. Leading zeros are kept (000000–999999). */
export function generatePickupOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** The code is bound to the order group so a hash from one order cannot verify another. */
export function hashPickupOtp(orderGroupId: string, otp: string): string {
  return createHash("sha256").update(`${orderGroupId}:${otp}`).digest("hex");
}

export function verifyPickupOtp(orderGroupId: string, otp: string, expectedHash: string): boolean {
  if (!/^\d{6}$/.test(otp) || !/^[0-9a-f]{64}$/.test(expectedHash)) return false;
  const actual = Buffer.from(hashPickupOtp(orderGroupId, otp), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Decide whether `action` is allowed in the current state. Returns the problem to send when it is
 * not, or null when the transition may run. `now` is injectable for tests.
 */
export function pickupActionProblem(
  state: PickupLifecycleState,
  action: PickupAction,
  options: { now?: Date; paymentMethod?: "cash" | "upi" | null } = {},
): PickupActionProblem | null {
  const now = options.now ?? new Date();
  if (state.status === "collected") {
    return {
      code: "invalid-transition",
      status: 409,
      message: "This pickup order was already collected.",
    };
  }
  if (state.status === "cancelled") {
    return {
      code: "invalid-transition",
      status: 409,
      message: "This pickup order was cancelled.",
    };
  }
  if (action === "ready") {
    // Allowed from awaiting_pickup, and from ready_for_pickup as a re-send (new code).
    return null;
  }
  if (action === "collect") {
    if (state.status !== "ready_for_pickup") {
      return {
        code: "invalid-transition",
        status: 409,
        message: "Mark the order ready for pickup before collecting it.",
      };
    }
    if (state.otpExpiresAt && new Date(state.otpExpiresAt).getTime() <= now.getTime()) {
      return {
        code: "otp-expired",
        status: 409,
        message: "The collection code has expired. Send a new code from the pickup queue.",
      };
    }
    if ((state.otpAttempts ?? 0) >= PICKUP_OTP_MAX_ATTEMPTS) {
      return {
        code: "otp-locked",
        status: 423,
        message: "Too many wrong codes for this order. Send a new code to the buyer and try again.",
      };
    }
    if (!options.paymentMethod) {
      return {
        code: "payment-method-required",
        status: 400,
        message: "Record how the buyer paid: cash or upi.",
      };
    }
    return null;
  }
  // cancel
  return null;
}

/** Mask an email for display next to a pickup code (never reveal the full address). */
export function maskBuyerEmail(email: string | null | undefined): string | null {
  const value = (email ?? "").trim();
  const at = value.indexOf("@");
  if (at <= 0) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const head = local.slice(0, 1);
  return `${head}${"*".repeat(Math.max(2, Math.min(local.length - 1, 4)))}@${domain}`;
}
