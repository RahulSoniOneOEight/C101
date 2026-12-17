import type { OpsStaff } from "./ops-staff.js";

/**
 * Staff management approval policy.
 *
 * Granting or removing `super_admin` is the one change a single operator must not make alone:
 * `create` and `roles` requests that touch `super_admin` need a second active super_admin to
 * approve them (`/ops/staff/approvals`, requester can never approve their own request).
 *
 * Everything else — ordinary role changes, disable/enable, TOTP reset, invite reissue — applies
 * immediately; the audit trail records actor and reason.
 *
 * Lockout safety is separate from approval and lives in `superadminChangeGuard`
 * (`index.ts`): nobody can disable or demote themselves, and the last active superadmin cannot be
 * disabled or demoted.
 */

export type OpsStaffAction = "create" | "roles" | "status" | "reset_totp";

export function needsSecondApproval(
  action: OpsStaffAction,
  target: OpsStaff | null,
  roles: readonly string[] = [],
): boolean {
  if (action === "create") return roles.includes("super_admin");
  if (action === "roles") {
    return roles.includes("super_admin") || Boolean(target?.roles.includes("super_admin"));
  }
  return false;
}

/**
 * Lockout rail for the one-superadmin policy.
 *
 * Returns a user-facing error when a role or status change must be refused, or null when it may
 * proceed. Two rules only:
 *
 * 1. Nobody disables or demotes themselves — that is the most common way to lose the last key.
 * 2. The last *active* superadmin cannot be disabled or demoted.
 *
 * "Active" deliberately means `status === 'active'`, not `totpConfirmedAt !== null`. Enrolment is
 * self-service: `/ops/enroll` is open to any staff row that is not disabled, so an active
 * superadmin who has not enrolled can always recover access on their own. Counting only enrolled
 * superadmins would refuse legitimate demotions whenever nobody has enrolled yet (which is the
 * state of a freshly bootstrapped directory) while making the rail no safer.
 *
 * `reset_totp` is intentionally not guarded. It is the recovery path for a lost authenticator, and
 * it only ever moves a row back to `invited`, from which the owner re-enrols through their own
 * Cloudflare identity. It cannot be used to impersonate them, and it cannot remove the last active
 * superadmin because the actor performing the reset is themselves an active superadmin.
 */

export interface SuperadminChangeInput {
  action: "roles" | "status";
  actorEmail: string;
  targetEmail: string;
  roles?: readonly string[];
  status?: string;
  staff: readonly OpsStaff[];
}

export function superadminChangeError(input: SuperadminChangeInput): string | null {
  const { action, actorEmail, targetEmail, roles, status, staff } = input;
  if (!staff.some((person) => person.email === targetEmail)) {
    return "Staff user not found.";
  }
  const removesSuperadmin =
    (action === "roles" && !roles?.includes("super_admin")) ||
    (action === "status" && status === "disabled");
  if (!removesSuperadmin) return null;
  if (targetEmail === actorEmail) {
    return "You cannot disable yourself or remove your own super_admin role.";
  }
  const active = staff.filter(
    (person) => person.status === "active" && person.roles.includes("super_admin"),
  );
  if (active.length <= 1 && active.some((person) => person.email === targetEmail)) {
    return "The last active superadmin cannot be disabled or demoted.";
  }
  return null;
}
