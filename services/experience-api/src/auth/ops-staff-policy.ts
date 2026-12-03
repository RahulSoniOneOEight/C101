import type { OpsStaff } from "./ops-staff.js";

/**
 * Staff management approval policy.
 *
 * The operator directory is maintained by a single active superadmin: invite, role change,
 * disable/enable and TOTP reset all apply immediately, including for `super_admin` targets and
 * when granting `super_admin`.
 *
 * Lockout safety is separate from approval and lives in `superadminChangeGuard`
 * (`index.ts`): nobody can disable or demote themselves, and the last active superadmin cannot be
 * disabled or demoted. That guard is what keeps a one-person policy safe.
 *
 * The second-approval machinery (`ops_staff_request`, `/ops/staff/approvals`) is retained so the
 * policy can be reinstated without a schema or route change. No requests are created while this
 * returns false.
 */

export type OpsStaffAction = "create" | "roles" | "status" | "reset_totp";

export function needsSecondApproval(
  _action: OpsStaffAction,
  _target: OpsStaff | null,
  _roles: readonly string[] = [],
): boolean {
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
