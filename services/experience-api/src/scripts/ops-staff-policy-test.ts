import assert from "node:assert/strict";
import { needsSecondApproval, superadminChangeError } from "../auth/ops-staff-policy.js";
import type { OpsStaff } from "../auth/ops-staff.js";

/**
 * Approval policy: granting or removing super_admin needs a second active super_admin to
 * approve it. Every other staff action — ordinary role change, disable/enable, TOTP reset,
 * invite reissue — applies immediately and is recorded in the audit trail.
 *
 * Lockout protection is covered by `superadminChangeGuard` in `index.ts` and is not an approval:
 * the last active superadmin cannot be disabled or demoted, and nobody can do either to
 * themselves.
 */

const superadmin: OpsStaff = {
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
  lastLoginAt: "2026-12-02T00:00:00.000Z",
  disabledAt: null,
  disabledBy: null,
};

const operator: OpsStaff = {
  ...superadmin,
  id: "staff_test_operator",
  email: "ops@example.test",
  name: "Operator",
  roles: ["marketplace_operator"],
};

assert.equal(needsSecondApproval("create", null, ["super_admin"]), true);
assert.equal(needsSecondApproval("create", null, ["marketplace_operator"]), false);
assert.equal(needsSecondApproval("create", null, []), false);

assert.equal(needsSecondApproval("roles", superadmin, ["super_admin"]), true);
assert.equal(needsSecondApproval("roles", operator, ["super_admin"]), true);
assert.equal(needsSecondApproval("roles", superadmin, ["marketplace_operator"]), true);
assert.equal(needsSecondApproval("roles", operator, ["marketplace_operator"]), false);

assert.equal(needsSecondApproval("status", superadmin), false);
assert.equal(needsSecondApproval("reset_totp", superadmin), false);

// Super-admin grants and removals need a second approver; nothing else does.
for (const action of ["create", "roles", "status", "reset_totp"] as const) {
  assert.equal(
    needsSecondApproval(action, superadmin, ["super_admin"]),
    action === "create" || action === "roles",
    `${action} second-approval expectation`,
  );
}

console.log("PASS super_admin changes require a second approval; other staff actions stay immediate");

/*
 * Lockout rail. Approval was removed, so these two rules are now the only protection against
 * ending up with zero usable superadmins.
 */

const second: OpsStaff = {
  ...superadmin,
  id: "staff_test_super_two",
  email: "second@example.test",
  name: "Second",
};

const invitedSuperadmin: OpsStaff = {
  ...second,
  id: "staff_test_super_invited",
  email: "invited@example.test",
  name: "Invited",
  status: "invited",
  totpEnrolled: false,
  totpConfirmedAt: null,
  recoveryCodesRemaining: 0,
};

const unenrolledSuperadmin: OpsStaff = {
  ...second,
  id: "staff_test_super_unenrolled",
  email: "unenrolled@example.test",
  name: "Unenrolled",
  totpEnrolled: false,
  totpConfirmedAt: null,
  recoveryCodesRemaining: 0,
};

const actor = "actor@example.test";

assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: superadmin.email,
    targetEmail: superadmin.email,
    status: "disabled",
    staff: [superadmin, second],
  }),
  "You cannot disable yourself or remove your own super_admin role.",
  "self-disable is refused even when another superadmin exists",
);

assert.equal(
  superadminChangeError({
    action: "roles",
    actorEmail: superadmin.email,
    targetEmail: superadmin.email,
    roles: ["marketplace_operator"],
    staff: [superadmin],
  }),
  "You cannot disable yourself or remove your own super_admin role.",
  "self-demotion is refused",
);

assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: actor,
    targetEmail: superadmin.email,
    status: "disabled",
    staff: [superadmin],
  }),
  "The last active superadmin cannot be disabled or demoted.",
  "the last active superadmin cannot be disabled",
);

assert.equal(
  superadminChangeError({
    action: "roles",
    actorEmail: actor,
    targetEmail: superadmin.email,
    roles: ["marketplace_operator"],
    staff: [superadmin, operator],
  }),
  "The last active superadmin cannot be disabled or demoted.",
  "the last active superadmin cannot be demoted",
);

assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: superadmin.email,
    targetEmail: second.email,
    status: "disabled",
    staff: [superadmin, second],
  }),
  null,
  "disabling one of two active superadmins is allowed",
);

assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: actor,
    targetEmail: operator.email,
    status: "disabled",
    staff: [superadmin, operator],
  }),
  null,
  "disabling a non-superadmin is not a lockout",
);

assert.equal(
  superadminChangeError({
    action: "roles",
    actorEmail: actor,
    targetEmail: operator.email,
    roles: ["super_admin"],
    staff: [superadmin, operator],
  }),
  null,
  "promoting an operator to superadmin is allowed",
);

// Enrolment is self-service (/ops/enroll), so an active but unenrolled superadmin is still the
// person who can recover the directory and must be protected.
assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: actor,
    targetEmail: unenrolledSuperadmin.email,
    status: "disabled",
    staff: [unenrolledSuperadmin, operator],
  }),
  "The last active superadmin cannot be disabled or demoted.",
  "an active but unenrolled superadmin still counts as recoverable",
);

// A TOTP reset moves a row to `invited`; it no longer holds the directory open.
assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: superadmin.email,
    targetEmail: invitedSuperadmin.email,
    status: "disabled",
    staff: [superadmin, invitedSuperadmin],
  }),
  null,
  "an invited superadmin does not count as active",
);

assert.equal(
  superadminChangeError({
    action: "status",
    actorEmail: actor,
    targetEmail: "missing@example.test",
    status: "disabled",
    staff: [superadmin],
  }),
  "Staff user not found.",
  "unknown targets are reported",
);

console.log("PASS lockout rail: self-change and last-superadmin protection");
