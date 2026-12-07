import assert from "node:assert/strict";
import { opsStaffPage } from "../auth/ops-pages.js";
import type { OpsStaff } from "../auth/ops-staff.js";

/**
 * The staff page has to show the outcome of an action and a way back.
 *
 * A disable is one click in a long list, and a reset authenticator cannot be undone at all. Both
 * used to end as a one-line banner on a redirect, which told the operator what happened but not how
 * to correct a misclick. These assertions pin the three affordances that fix that: the reversal form
 * for a status change, "Invite another" after an invite, and the audit trail after a TOTP reset.
 */

const person: OpsStaff = {
  id: "staff_test_1",
  email: "someone@example.test",
  name: "Some One",
  roles: ["support_operator"],
  status: "active",
  totpEnrolled: true,
  totpConfirmedAt: "2026-12-01T00:00:00.000Z",
  recoveryCodesRemaining: 8,
  failedAttempts: 0,
  lockedUntil: null,
  createdBy: "owner@example.test",
  createdAt: "2026-11-22T00:00:00.000Z",
  lastLoginAt: null,
  disabledAt: null,
  disabledBy: null,
};

const base = {
  actorEmail: "owner@example.test",
  staff: [person],
  requests: [],
  csrf: "token-123",
};

const undoPage = opsStaffPage({
  ...base,
  message: "someone@example.test is now disabled and synced.",
  undo: { email: "someone@example.test", status: "active", csrf: "token-123" },
});
assert.match(undoPage, /Wrong person\?/, "the reversal is offered in plain words");
assert.match(undoPage, /name="action" value="status"/, "the reversal posts a status change");
assert.match(undoPage, /name="status" value="active"/, "the reversal restores the previous status");
assert.match(undoPage, /name="email" value="someone@example\.test"/, "the reversal targets that person");
assert.match(undoPage, /name="csrf" value="token-123"/, "the reversal carries the form token");
assert.match(undoPage, />Undo</, "there is a single Undo button");
console.log("PASS status change offers a one-click reversal");

const noUndo = opsStaffPage({ ...base, message: "Someone updated." });
assert.doesNotMatch(noUndo, /Wrong person\?/, "no reversal when nothing changed");
console.log("PASS no reversal is offered for an unrelated message");

const invitePage = opsStaffPage({ ...base, message: "Invited them.", inviteAnother: true });
assert.match(invitePage, /Invite another person/, "the next invite is one click away");
assert.match(invitePage, /href="#invite"/, "the invite form is the anchor target");
assert.match(invitePage, /id="invite"/, "the invite form can be linked to");
console.log("PASS a successful invite offers the next one");

const resetPage = opsStaffPage({
  ...base,
  message: "TOTP reset for someone@example.test; they must enrol again.",
  auditEmail: "someone@example.test",
});
assert.match(
  resetPage,
  /href="\/ops\/staff\/audit\?email=someone%40example\.test"/,
  "a reset links to that person's audit trail",
);
assert.doesNotMatch(resetPage, /Wrong person\?/, "a reset does not pretend to be reversible");
console.log("PASS a TOTP reset links to the audit trail instead of a false undo");

const escaped = opsStaffPage({
  ...base,
  undo: { email: 'a"onmouseover="x@example.test', status: "active", csrf: "t" },
});
assert.doesNotMatch(escaped, /a"onmouseover=/, "the reversal escapes the address it echoes");
console.log("PASS the reversal escapes the address it echoes");
