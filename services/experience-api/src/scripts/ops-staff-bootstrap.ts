import { loadConfig } from "../config.js";
import { decodeOpsEncryptionKey, OpsStaffStore, type OpsStaffRole } from "../auth/ops-staff.js";

/**
 * Seed the first superadmin before the `/ops/staff` UI exists.
 *
 *   docker exec <experience-api> \
 *     bun run src/scripts/ops-staff-bootstrap.ts <email> "<Name>" super_admin
 *
 * Refuses once any active super_admin exists: after the first one, every grant goes through the
 * console invite (directory + Cloudflare group + Mercur invite + setup email, attributed to the
 * operator who sent it). Overriding that with `--force` requires an explicit `--reason`, which is
 * written to the audit row alongside the `bootstrap` actor:
 *
 *   bun run src/scripts/ops-staff-bootstrap.ts <email> "<Name>" super_admin \
 *     --force --reason "approved by owner in session"
 *
 * The user still has to enrol TOTP at /ops/enroll (the stable entry is /ops/start).
 * No secret is printed.
 */

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const value = args[index + 1];
  args.splice(index, value && !value.startsWith("--") ? 2 : 1);
  return value && !value.startsWith("--") ? value : "";
};
const force = args.includes("--force");
if (force) args.splice(args.indexOf("--force"), 1);
const reasonArg = flag("--reason");
const actorArg = flag("--actor");

const email = args[0]?.trim().toLowerCase();
const name = args[1]?.trim();
const rolesArg = args[2]?.trim() || "super_admin";

if (!email) {
  console.error(
    "usage: bun run src/scripts/ops-staff-bootstrap.ts <email> [name] [roles] [--force --reason <why>] [--actor <email>]",
  );
  process.exit(2);
}
if (force && !reasonArg) {
  console.error("--force requires --reason <why>; the text is stored in the audit row.");
  process.exit(2);
}

const config = loadConfig(process.env);
if (config.opsTotpGate === "off" || !config.opsTotpEncryptionKey) {
  console.error("OPS_TOTP_GATE and OPS_TOTP_ENCRYPTION_KEY must be configured.");
  process.exit(2);
}

const roles = rolesArg
  .split(",")
  .map((role) => role.trim())
  .filter(Boolean) as OpsStaffRole[];

const store = new OpsStaffStore(
  config.experienceDatabaseUrl,
  decodeOpsEncryptionKey(config.opsTotpEncryptionKey),
);

try {
  const existing = await store.get(email);
  if (existing) {
    console.log(
      `exists id=${existing.id} email=${existing.email} status=${existing.status} roles=${existing.roles.join(",")}`,
    );
  } else {
    const activeSuperAdmins = (await store.list()).filter(
      (person) => person.status === "active" && person.roles.includes("super_admin"),
    );
    if (activeSuperAdmins.length > 0 && !force) {
      console.error(
        `REFUSE: ${activeSuperAdmins.length} active super_admin already exist. Invite through the ops console (/v1/ops/staff), which also syncs the Cloudflare group, creates the Mercur invite and sends the setup email. Use --force --reason "<why>" only for an approved break-glass grant.`,
      );
      process.exit(3);
    }
    if (activeSuperAdmins.length > 0 && force && !roles.includes("super_admin")) {
      console.error("Note: --force without super_admin is allowed but unusual.");
    }
    const created = await store.create({
      email,
      name: name || email.split("@")[0] || "Staff",
      roles,
      actorEmail: actorArg?.trim() || "bootstrap",
      reason: reasonArg?.trim() || "first ops staff bootstrap",
    });
    console.log(
      `created id=${created.id} email=${created.email} status=${created.status} roles=${created.roles.join(",")}`,
    );
  }
} finally {
  await store.close();
}
