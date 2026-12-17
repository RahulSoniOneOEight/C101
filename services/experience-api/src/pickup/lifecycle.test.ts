import { describe, expect, test } from "bun:test";
import {
  generatePickupOtp,
  hashPickupOtp,
  maskBuyerEmail,
  pickupActionProblem,
  PICKUP_OTP_MAX_ATTEMPTS,
  verifyPickupOtp,
} from "./lifecycle.js";

describe("pickup OTP", () => {
  test("generates a 6-digit code and verifies only the right order + code", () => {
    for (let i = 0; i < 20; i += 1) {
      const otp = generatePickupOtp();
      expect(/^\d{6}$/.test(otp)).toBe(true);
      const hash = hashPickupOtp("og_1", otp);
      expect(verifyPickupOtp("og_1", otp, hash)).toBe(true);
      expect(verifyPickupOtp("og_2", otp, hash)).toBe(false);
      const wrong = otp === "000000" ? "000001" : "000000";
      expect(verifyPickupOtp("og_1", wrong, hash)).toBe(false);
    }
  });

  test("rejects malformed codes and hashes", () => {
    expect(verifyPickupOtp("og_1", "12345", hashPickupOtp("og_1", "123456"))).toBe(false);
    expect(verifyPickupOtp("og_1", "123456", "not-a-hash")).toBe(false);
  });
});

describe("pickup transitions", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const future = new Date(now.getTime() + 60_000).toISOString();
  const past = new Date(now.getTime() - 60_000).toISOString();

  test("ready is allowed while awaiting or already ready (re-send), not after collection", () => {
    expect(pickupActionProblem({ status: "awaiting_pickup" }, "ready", { now })).toBeNull();
    expect(pickupActionProblem({ status: "ready_for_pickup", otpExpiresAt: future }, "ready", { now })).toBeNull();
    expect(pickupActionProblem({ status: "collected" }, "ready", { now })?.code).toBe("invalid-transition");
    expect(pickupActionProblem({ status: "cancelled" }, "ready", { now })?.code).toBe("invalid-transition");
  });

  test("collect requires ready state, payment method and a live code", () => {
    expect(
      pickupActionProblem({ status: "awaiting_pickup" }, "collect", { now, paymentMethod: "cash" })?.code,
    ).toBe("invalid-transition");
    expect(
      pickupActionProblem({ status: "ready_for_pickup", otpExpiresAt: future }, "collect", { now })?.code,
    ).toBe("payment-method-required");
    expect(
      pickupActionProblem(
        { status: "ready_for_pickup", otpExpiresAt: future },
        "collect",
        { now, paymentMethod: "cash" },
      ),
    ).toBeNull();
    expect(
      pickupActionProblem(
        { status: "ready_for_pickup", otpExpiresAt: past },
        "collect",
        { now, paymentMethod: "cash" },
      )?.code,
    ).toBe("otp-expired");
  });

  test("locks collection after the maximum number of wrong codes", () => {
    expect(
      pickupActionProblem(
        { status: "ready_for_pickup", otpExpiresAt: future, otpAttempts: PICKUP_OTP_MAX_ATTEMPTS },
        "collect",
        { now, paymentMethod: "cash" },
      )?.code,
    ).toBe("otp-locked");
    expect(
      pickupActionProblem(
        { status: "ready_for_pickup", otpExpiresAt: future, otpAttempts: PICKUP_OTP_MAX_ATTEMPTS - 1 },
        "collect",
        { now, paymentMethod: "cash" },
      ),
    ).toBeNull();
  });
});

describe("maskBuyerEmail", () => {
  test("keeps only the first letter and the domain", () => {
    expect(maskBuyerEmail("vagad.jain@gmail.com")).toBe("v****@gmail.com");
    expect(maskBuyerEmail("a@b.co")).toBe("a**@b.co");
    expect(maskBuyerEmail("")).toBeNull();
    expect(maskBuyerEmail(null)).toBeNull();
  });
});
