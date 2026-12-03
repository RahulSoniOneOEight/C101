import { decodeOpsEncryptionKey, OpsStaffStore } from "../auth/ops-staff.js";
import { CloudflareAccessGroupSync } from "../auth/ops-cloudflare-sync.js";
import { MedusaAdminInvites } from "../auth/medusa-invites.js";
import { OpsOffboard } from "../auth/ops-offboard.js";
import pg from "pg";

/**
 * End-to-end QC of access removal.
 *
 * Creates a disposable operator, gives them everything a real person accumulates (directory row,
 * Access group, Mercur invite), then runs the removal and checks each credential is actually gone —
 * not just that the action returned. A removal that reports success while a password or an invite
 * survives is the exact failure this test exists to catch.
 *
 *   bun run src/scripts/ops-offboard-qc.ts someone+qcoff@example.com
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!email) {
  console.error("usage: bun run src/scripts/ops-offboard-qc.ts <email>");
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

const existing = await staff.get(email);
if (existing) {
  console.log(JSON.stringify({ email, error: "staff row already exists; use a fresh address" }, null, 1));
  process.exit(1);
}

// Arrange: what a real invited operator would have.
const created = await staff.create({
  email,
  name: "QC Offboard",
  roles: ["support_operator"],
  actorEmail: "qc@ops.local",
  reason: "QC: offboard setup",
});
const synced = await sync.syncUser({ email, roles: created.roles, status: created.status });
const invite = await invites.createInvite(email);

const before = {
  directory: created.status,
  groupAdded: synced.ok && synced.changed.length > 0,
  inviteCreated: Boolean(invite.id),
};

// Act.
const steps = await offboard.run(email, "qc@ops.local", "QC: offboard");

// Assert: every credential is gone, read back from the databases rather than trusting the report.
const groupAfter = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${required("CLOUDFLARE_ACCOUNT_ID")}/access/groups/${required("CLOUDFLARE_ACCESS_STAFF_GROUP_ID")}`,
  { headers: { authorization: `Bearer ${required("CLOUDFLARE_ACCESS_API_TOKEN")}` } },
)
  .then((response) => response.json() as Promise<{ result?: { include?: { email?: { email?: string } }[] } }>)
  .then((body) => (body.result?.include ?? []).some((entry) => entry.email?.email === email))
  .catch(() => null);

const row = await staff.get(email);
const inviteRow = await commerce.query(
  "SELECT count(*)::int AS n FROM invite WHERE lower(email) = lower($1) AND accepted = false AND deleted_at IS NULL",
  [email],
);
const userRow = await commerce.query(
  'SELECT count(*)::int AS n FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL',
  [email],
);
const identityRow = await commerce.query(
  "SELECT count(*)::int AS n FROM provider_identity WHERE lower(entity_id) = lower($1) AND deleted_at IS NULL",
  [email],
);

const checks = {
  directoryDisabled: row?.status === "disabled",
  removedFromAccessGroup: groupAfter === false,
  noPendingInvites: (inviteRow.rows[0] as { n: number }).n === 0,
  mercurUserSoftDeleted: (userRow.rows[0] as { n: number }).n === 0,
  mercurIdentitySoftDeleted: (identityRow.rows[0] as { n: number }).n === 0,
  authenticatorCleared: row ? !row.totpEnrolled : false,
};

const allStepsOk = steps.every((step) => step.ok);
const allChecksOk = Object.values(checks).every(Boolean);
console.log(
  JSON.stringify({ email, before, steps, checks, pass: allStepsOk && allChecksOk }, null, 1),
);
await commerce.end();
process.exit(allStepsOk && allChecksOk ? 0 : 1);
