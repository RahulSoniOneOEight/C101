import assert from "node:assert/strict";
import { OpsOffboard } from "../auth/ops-offboard.js";
import type { OpsStaff } from "../auth/ops-staff.js";

/**
 * The removal guard must refuse before anything else happens.
 *
 * `run()` passes the guard into `setStatus`, which evaluates it inside the store's locked
 * transaction. When it refuses, `run()` returns one step and must not go on to groups, invites, the
 * Mercur account, the authenticator or sessions. The stub below emulates exactly that contract, and
 * counts any later step so an accidental continuation fails the test.
 */

const staff: OpsStaff = {
  id: "staff_test_super",
  email: "owner@example.test",
  name: "Owner",
  roles: ["super_admin"],
  status: "active",
  totpEnrolled: true,
  totpConfirmedAt: "2026-12-01T00:00:00.000Z",
  recoveryCodesRemaining: 8,
  failedAttempts: 0,
  lockedUntil: null,
  createdBy: "bootstrap",
  createdAt: "2026-11-22T00:00:00.000Z",
  lastLoginAt: null,
  disabledAt: null,
  disabledBy: null,
};

let resetCalls = 0;
let auditCalls = 0;

const store = {
  async list() {
    return [staff];
  },
  async get() {
    return staff;
  },
  async setStatus(
    _email: string,
    _status: string,
    _actor: string,
    _reason: string,
    guard?: (people: readonly OpsStaff[]) => string | null,
  ) {
    const refusal = guard ? guard([staff]) : null;
    if (refusal) return { ok: false, reason: "refused", message: refusal };
    throw new Error("test stub: an allowed run would continue into the database");
  },
  async resetEnrollment() {
    resetCalls += 1;
    return null;
  },
  async recordEvent() {
    auditCalls += 1;
  },
};

const offboard = new OpsOffboard({
  staff: store as never,
  groupSync: null,
  invites: null,
  commerceDatabaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
  redisUrl: "redis://127.0.0.1:1",
});

const refused = await offboard.run("owner@example.test", "owner@example.test", "test", () => {
  return "You cannot remove yourself.";
});

assert.equal(refused.length, 1, "a refusal is reported as a single step");
assert.equal(refused[0].label, "lockout guard");
assert.equal(refused[0].ok, false);
assert.equal(refused[0].detail, "You cannot remove yourself.");
assert.equal(resetCalls, 0, "no enrolment reset after a refusal");
assert.equal(auditCalls, 0, "no audit event after a refusal");

console.log("PASS removal guard refuses before any further step");

const lastSuperadmin = await offboard.run("owner@example.test", "actor@example.test", "test", () =>
  "The last active superadmin cannot be removed.",
);
assert.equal(lastSuperadmin.length, 1);
assert.equal(lastSuperadmin[0].label, "lockout guard");
assert.equal(resetCalls, 0);
assert.equal(auditCalls, 0);

console.log("PASS a second refusal reason is reported the same way");
