import { decodeOpsEncryptionKey, OpsStaffStore } from "../auth/ops-staff.js";
import { CloudflareAccessGroupSync } from "../auth/ops-cloudflare-sync.js";
import { MedusaAdminInvites } from "../auth/medusa-invites.js";
import { OpsOffboard } from "../auth/ops-offboard.js";
import pg from "pg";

/**
 * End-to-end QC of the re-hire path.
 *
 * Runs against a person the offboard QC has just removed: a disabled directory row, no Access group
 * membership, a revoked invite and a soft-deleted Mercur account. Reinstating must put all of that
 * back and leave one audit record of each decision.
 *
 *   bun run src/scripts/ops-reinstate-qc.ts someone+qcoff@example.com
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!email) {
  console.error("usage: bun run src/scripts/ops-reinstate-qc.ts <email>");
  process.exit(2);
}

const staff = new OpsStaffStore(
  required("EXPERIENCE_DATABASE_URL"),
  decodeOpsEncryptionKey(required("OPS_TOTP_ENCRYPTION_KEY")),
);
const sync = new CloudflareAccessGroupSync({
  accountId: required("CLOUDFLARE_ACCOUNT_ID"),
  apiToken: required("CLOUDFLARE_ACCESS_API_TOKEN"),
  staffGroupId: required("CLOUDFLARE_ACCESS_STAFF_GROUP_ID"),
  erpGroupId: required("CLOUDFLARE_ACCESS_ERP_GROUP_ID"),
});
const invites = new MedusaAdminInvites({
  baseUrl: process.env.MEDUSA_BASE_URL ?? "http://medusa-api:9010",
  email: required("MEDUSA_ADMIN_EMAIL"),
  password: required("MEDUSA_ADMIN_PASSWORD"),
  adminBaseUrl: required("PUBLIC_OPS_BASE_URL"),
});
const offboard = new OpsOffboard({
  staff,
  groupSync: sync,
  invites,
  commerceDatabaseUrl: required("COMMERCE_DATABASE_URL"),
  redisUrl: required("REDIS_URL"),
});
const commerce = new pg.Pool({ connectionString: required("COMMERCE_DATABASE_URL") });

const before = await staff.get(email);
if (!before) {
  console.log(JSON.stringify({ email, error: "no staff row; run ops-offboard-qc first" }, null, 1));
  process.exit(1);
}

// The removal must be the state we start from, otherwise this proves nothing.
const startsRemoved =
  before.status === "disabled" && !before.totpEnrolled;

/**
 * Mirror what the console does for "Restore access" (POST /ops/staff, action=reinstate):
 * re-enable the directory row, sync the Access group, then restore or re-invite the Mercur account.
 * The service call alone only covers the last of those three, which is how the first run of this
 * script caught itself testing less than the button does.
 */
const enabled = await staff.setStatus(email, "active", "qc@ops.local", "QC: reinstate");
if (!enabled.ok) {
  console.log(JSON.stringify({ email, error: enabled.message }, null, 1));
  process.exit(1);
}
const synced = await sync.syncUser({
  email,
  roles: enabled.staff.roles,
  status: enabled.staff.status,
});
const restored = await offboard.reinstate(email, "qc@ops.local", "QC: reinstate");
const restoredSteps = [
  { label: "directory", ok: true, detail: enabled.staff.status },
  { label: "cloudflare groups", ok: synced.ok, detail: synced.ok ? "synced" : synced.errors.join("; ") },
  ...restored.steps,
];

const after = await staff.get(email);
const groupAfter = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${required("CLOUDFLARE_ACCOUNT_ID")}/access/groups/${required("CLOUDFLARE_ACCESS_STAFF_GROUP_ID")}`,
  { headers: { authorization: `Bearer ${required("CLOUDFLARE_ACCESS_API_TOKEN")}` } },
)
  .then((response) => response.json() as Promise<{ result?: { include?: { email?: { email?: string } }[] } }>)
  .then((body) => (body.result?.include ?? []).some((entry) => entry.email?.email === email))
  .catch(() => null);

const userRow = await commerce.query(
  'SELECT count(*)::int AS n FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL',
  [email],
);
const pendingInvite = await commerce.query(
  "SELECT count(*)::int AS n FROM invite WHERE lower(email) = lower($1) AND accepted = false AND deleted_at IS NULL",
  [email],
);
const audit = await staff.auditTrail(email, 50);
const events = audit.map((row) => String((row as { action?: unknown }).action ?? ""));
const offboarded = events.filter((action) => action === "staff.offboarded").length;
const reinstated = events.filter((action) => action === "staff.reinstated").length;

const checks = {
  startedFromRemovedState: startsRemoved,
  directoryActive: after?.status === "active",
  backInAccessGroup: groupAfter === true,
  // Someone who never accepted the first invite has no account yet; a live pending invite is the
  // end state in that case, and a restored account is the end state for everyone else.
  mercurAccessRestored:
    (userRow.rows[0] as { n: number }).n === 1 || (pendingInvite.rows[0] as { n: number }).n === 1,
  accessStepsOk: restoredSteps.every((step) => step.ok),
  oneOffboardRecord: offboarded === 1,
  oneReinstateRecord: reinstated === 1,
};

const pass = Object.values(checks).every(Boolean);
console.log(
  JSON.stringify(
    { email, before: { status: before.status, totp: before.totpEnrolled }, steps: restoredSteps, inviteUrl: Boolean(restored.inviteUrl), checks, auditActions: events, pass },
    null,
    1,
  ),
);
await commerce.end();
process.exit(pass ? 0 : 1);
