import { randomBytes } from "node:crypto";
import pg from "pg";
import { decodeOpsEncryptionKey, OpsStaffStore } from "../auth/ops-staff.js";
import { CloudflareAccessGroupSync } from "../auth/ops-cloudflare-sync.js";
import { MedusaAdminInvites } from "../auth/medusa-invites.js";
import { OpsOffboard } from "../auth/ops-offboard.js";
import { ResendEmailSender } from "../email/sender.js";
import { buildOpsInviteEmail } from "../email/ops-invite.js";

/**
 * Full lifecycle QC: onboard a person, prove every credential exists, remove access, prove every
 * credential is gone.
 *
 * Unlike the invite-only check this accepts the Mercur invite, so the account actually exists and
 * the offboard soft-delete branch is exercised rather than skipped.
 */

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!email) {
  console.error("usage: bun /tmp/lifecycle-qc.ts <email>");
  process.exit(2);
}
const password = `Qc!${randomBytes(8).toString("hex")}`;
const env = process.env as Record<string, string>;

const staff = new OpsStaffStore(env.EXPERIENCE_DATABASE_URL, decodeOpsEncryptionKey(env.OPS_TOTP_ENCRYPTION_KEY));
const sync = new CloudflareAccessGroupSync({
  accountId: env.CLOUDFLARE_ACCOUNT_ID,
  apiToken: env.CLOUDFLARE_ACCESS_API_TOKEN,
  staffGroupId: env.CLOUDFLARE_ACCESS_STAFF_GROUP_ID,
  erpGroupId: env.CLOUDFLARE_ACCESS_ERP_GROUP_ID,
});
const invites = new MedusaAdminInvites({
  baseUrl: env.MEDUSA_BASE_URL,
  email: env.MEDUSA_ADMIN_EMAIL,
  password: env.MEDUSA_ADMIN_PASSWORD,
  adminBaseUrl: env.PUBLIC_OPS_BASE_URL,
});
const offboard = new OpsOffboard({
  staff,
  groupSync: sync,
  invites,
  commerceDatabaseUrl: env.COMMERCE_DATABASE_URL,
  redisUrl: env.REDIS_URL,
});
const sender = new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM || "BazarBee <no-reply@send.gobazarbee.com>");
const commerce = new pg.Pool({ connectionString: env.COMMERCE_DATABASE_URL });

const groupEmails = async (groupId: string): Promise<string[]> => {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/access/groups/${groupId}`,
    { headers: { authorization: `Bearer ${env.CLOUDFLARE_ACCESS_API_TOKEN}` } },
  );
  const body = (await response.json()) as { result?: { include?: { email?: { email?: string } }[] } };
  return (body.result?.include ?? []).map((entry) => entry.email?.email ?? "").filter(Boolean);
};

const onboarding: Record<string, unknown> = {};
const removal: Record<string, unknown> = {};
const checks: Record<string, boolean> = {};

// ---------- onboard ----------
if (await staff.get(email)) {
  console.log(JSON.stringify({ email, error: "row already exists; use a fresh address" }, null, 1));
  process.exit(1);
}

const created = await staff.create({
  email,
  name: "QC Lifecycle",
  roles: ["support_operator", "finance_operator"],
  actorEmail: "qc@ops.local",
  reason: "QC: lifecycle onboarding",
});
onboarding.staff = created.status;

const synced = await sync.syncUser({ email, roles: created.roles, status: created.status });
onboarding.groupSync = synced.ok ? `ok:${synced.changed.length}` : synced.errors.join("; ");
checks.onboardGroupMembership =
  (await groupEmails(env.CLOUDFLARE_ACCESS_STAFF_GROUP_ID)).includes(email) &&
  (await groupEmails(env.CLOUDFLARE_ACCESS_ERP_GROUP_ID)).includes(email);

const invite = await invites.createInvite(email);
onboarding.invite = invite.id;

try {
  await sender.send({
    to: email,
    ...buildOpsInviteEmail({
      email,
      name: created.name,
      inviteUrl: invite.url,
      portalUrl: `${env.PUBLIC_OPS_BASE_URL}/dashboard/`,
    }),
  });
  onboarding.email = "sent";
  checks.onboardEmailSent = true;
} catch (error) {
  onboarding.email = (error as Error).message;
  checks.onboardEmailSent = false;
}

// Accept the invite so a real Mercur account exists for the removal half. Medusa splits this in two:
// register the password against the invite token, then attach the actor with the identity token.
const register = await fetch(`${env.MEDUSA_BASE_URL}/auth/user/emailpass/register`, {
  method: "POST",
  headers: { authorization: `Bearer ${invite.token}`, "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const registerBody = (await register.json().catch(() => ({}))) as { token?: string };
onboarding.registerStatus = register.status;
checks.onboardPasswordRegistered = register.ok && Boolean(registerBody.token);

let acceptStatus = 0;
if (registerBody.token) {
  const accept = await fetch(
    `${env.MEDUSA_BASE_URL}/admin/invites/accept?token=${encodeURIComponent(invite.token)}`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${registerBody.token}`, "content-type": "application/json" },
      body: JSON.stringify({ email, first_name: "QC", last_name: "Lifecycle" }),
    },
  );
  acceptStatus = accept.status;
}
onboarding.inviteAcceptStatus = acceptStatus;
const userRow = await commerce.query(
  'SELECT id FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL',
  [email],
);
checks.onboardMercurAccountCreated = (userRow.rowCount ?? 0) === 1;

// ---------- remove ----------
const steps = await offboard.run(email, "qc@ops.local", "QC: lifecycle removal");
removal.steps = steps;
checks.removalAllStepsOk = steps.every((step) => step.ok);

const afterRow = await staff.get(email);
const invitesLeft = await commerce.query(
  "SELECT count(*)::int AS n FROM invite WHERE lower(email) = lower($1) AND accepted = false AND deleted_at IS NULL",
  [email],
);
const activeUser = await commerce.query(
  'SELECT count(*)::int AS n FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL',
  [email],
);
const activeIdentity = await commerce.query(
  "SELECT count(*)::int AS n FROM provider_identity WHERE lower(entity_id) = lower($1) AND deleted_at IS NULL",
  [email],
);

checks.removedDirectoryDisabled = afterRow?.status === "disabled";
checks.removedFromStaffGroup = !(await groupEmails(env.CLOUDFLARE_ACCESS_STAFF_GROUP_ID)).includes(email);
checks.removedFromErpGroup = !(await groupEmails(env.CLOUDFLARE_ACCESS_ERP_GROUP_ID)).includes(email);
checks.removedNoPendingInvites = (invitesLeft.rows[0] as { n: number }).n === 0;
checks.removedMercurAccount = (activeUser.rows[0] as { n: number }).n === 0;
checks.removedMercurIdentity = (activeIdentity.rows[0] as { n: number }).n === 0;
checks.removedAuthenticator = afterRow ? !afterRow.totpEnrolled : false;

const pass = Object.values(checks).every(Boolean);
console.log(JSON.stringify({ email, onboarding, removal, checks, pass }, null, 1));
await commerce.end();
process.exit(pass ? 0 : 1);
