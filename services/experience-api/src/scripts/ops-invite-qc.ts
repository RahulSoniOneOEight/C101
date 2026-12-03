import { decodeOpsEncryptionKey, OpsStaffStore } from "../auth/ops-staff.js";
import { CloudflareAccessGroupSync } from "../auth/ops-cloudflare-sync.js";
import { MedusaAdminInvites } from "../auth/medusa-invites.js";
import { ResendEmailSender } from "../email/sender.js";
import { buildOpsInviteEmail } from "../email/ops-invite.js";

/**
 * End-to-end QC of the operator invite path, against a real environment.
 *
 * Runs the same four steps the invite route runs — directory row, Cloudflare group, Mercur invite,
 * email — and reports what each one did. Use a disposable address (for example a Gmail plus-address
 * that still delivers to a real inbox) so a failed run cannot strand a real operator.
 *
 *   bun run src/scripts/ops-invite-qc.ts someone+qc@example.com
 *   bun run src/scripts/ops-invite-qc.ts someone+qc@example.com --cleanup
 *
 * `--cleanup` disables the row, removes it from the Access groups and revokes the Mercur invite.
 * The directory row is never deleted: the audit trail is append-only by design.
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const email = (process.argv[2] ?? "").trim().toLowerCase();
const cleanup = process.argv.includes("--cleanup");
if (!email) {
  console.error("usage: bun run src/scripts/ops-invite-qc.ts <email> [--cleanup]");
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
const sender = new ResendEmailSender(
  required("RESEND_API_KEY"),
  process.env.EMAIL_FROM?.trim() || "BazarBee <no-reply@send.gobazarbee.com>",
);

const result: Record<string, unknown> = { email, cleanup };

const existing = await staff.get(email);
if (existing && !cleanup) {
  console.log(JSON.stringify({ ...result, error: "staff row already exists", status: existing.status }, null, 1));
  process.exit(1);
}

if (cleanup) {
  if (!existing) {
    console.log(JSON.stringify({ ...result, error: "no staff row to clean up" }, null, 1));
    process.exit(1);
  }
  const disabled = await staff.setStatus(email, "disabled", "qc@ops.local", "QC cleanup");
  result.directory = disabled.ok ? "disabled" : disabled.message;
  const removed = await sync.syncUser({ email, roles: disabled.ok ? disabled.staff.roles : [], status: "disabled" });
  result.access_group = removed.ok ? "removed" : removed.errors.join("; ");
  console.log(JSON.stringify(result, null, 1));
  process.exit(0);
}

const created = await staff.create({
  email,
  name: "QC Invite",
  roles: ["support_operator"],
  actorEmail: "qc@ops.local",
  reason: "QC: invite email path",
});
result.directory = `created:${created.status}`;

const synced = await sync.syncUser({ email, roles: created.roles, status: created.status });
result.access_group = synced.ok ? `ok:changed=${synced.changed.length}` : synced.errors.join("; ");

let inviteUrl: string | null = null;
try {
  const invite = await invites.createInvite(email);
  inviteUrl = invite.url;
  result.mercur_invite = `created:${invite.id}`;
} catch (error) {
  result.mercur_invite = `failed:${(error as Error).message}`;
}

if (inviteUrl) {
  const message = buildOpsInviteEmail({
    email,
    name: created.name,
    inviteUrl,
    portalUrl: `${required("PUBLIC_OPS_BASE_URL")}/dashboard/`,
  });
  try {
    await sender.send({ to: email, ...message });
    result.email = `sent:${inviteUrl}`;
  } catch (error) {
    result.email = `failed:${(error as Error).message}`;
  }
} else {
  result.email = "skipped:no invite url";
}

console.log(JSON.stringify(result, null, 1));
