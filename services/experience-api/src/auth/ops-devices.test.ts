import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  OPS_DEVICE_TTL_SECONDS,
  hashOpsDeviceToken,
  rememberDeviceRequested,
  trustedDeviceBindingMatches,
} from "./ops-devices.js";

describe("ops trusted devices helpers", () => {
  test("hashes tokens with sha256 and keeps 30-day TTL", () => {
    expect(hashOpsDeviceToken("abc")).toBe(createHash("sha256").update("abc").digest("hex"));
    expect(hashOpsDeviceToken("abc")).not.toBe(hashOpsDeviceToken("abd"));
    expect(OPS_DEVICE_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
  });

  test("parses remember checkbox values", () => {
    for (const truthy of ["1", "on", "true", "yes", " ON ", true, 1]) {
      expect(rememberDeviceRequested(truthy)).toBe(true);
    }
    for (const falsy of ["", "0", "off", "false", "no", null, undefined, false, 0]) {
      expect(rememberDeviceRequested(falsy)).toBe(false);
    }
  });

  test("only matches devices bound to the current TOTP enrolment", () => {
    expect(trustedDeviceBindingMatches("2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z")).toBe(true);
    // TOTP reset + re-enrolment produces a new confirmed_at timestamp -> device invalid.
    expect(trustedDeviceBindingMatches("2026-12-01T10:00:00.000Z", "2026-12-18T09:00:00.000Z")).toBe(false);
    expect(trustedDeviceBindingMatches("2026-12-01T10:00:00.000Z", null)).toBe(false);
    expect(trustedDeviceBindingMatches(null, "2026-12-01T10:00:00.000Z")).toBe(false);
    expect(trustedDeviceBindingMatches("not-a-date", "2026-12-01T10:00:00.000Z")).toBe(false);
  });
});
