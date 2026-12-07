import pg from "pg";

/**
 * Removes every trace of a QC identity created by ops-offboard-qc / ops-reinstate-qc.
 *
 * These tests create a real person: a directory row, audit records, Access group membership and
 * Mercur invites. Leaving them behind is how a test account becomes a support ticket six months
 * later. Called with the address the QC used.
 *
 *   bun run src/scripts/ops-qc-cleanup.ts someone+qcoff@example.com
 */

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!email) {
  console.error("usage: bun run src/scripts/ops-qc-cleanup.ts <email>");
  process.exit(2);
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const accountId = required("CLOUDFLARE_ACCOUNT_ID");
const token = required("CLOUDFLARE_ACCESS_API_TOKEN");
const groupId = required("CLOUDFLARE_ACCESS_STAFF_GROUP_ID");

type GroupBody = {
  result?: {
    name?: string;
    include?: Array<{ email?: { email?: string } }>;
    exclude?: unknown[];
    require?: unknown[];
  };
};

const groupUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/access/groups/${groupId}`;
const group = (await fetch(groupUrl, {
  headers: { authorization: `Bearer ${token}` },
}).then((response) => response.json())) as GroupBody;

const include = (group.result?.include ?? []).filter(
  (entry) => (entry.email?.email ?? "").toLowerCase() !== email,
);
const wasMember = include.length !== (group.result?.include ?? []).length;

if (wasMember) {
  const update = await fetch(groupUrl, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name: group.result?.name,
      include,
      exclude: group.result?.exclude ?? [],
      require: group.result?.require ?? [],
      decision: "allow",
    }),
  });
  if (!update.ok) {
    console.error("access group update failed:", update.status, await update.text());
    process.exit(1);
  }
}

const experience = new pg.Pool({ connectionString: required("EXPERIENCE_DATABASE_URL") });
const commerce = new pg.Pool({ connectionString: required("COMMERCE_DATABASE_URL") });

const staffRow = await experience.query<{ id: string }>(
  "SELECT id FROM ops_staff WHERE lower(email) = lower($1)",
  [email],
);
const staffId = staffRow.rows[0]?.id ?? null;

let auditDeleted = 0;
if (staffId) {
  const audit = await experience.query("DELETE FROM ops_staff_audit WHERE staff_id = $1", [staffId]);
  auditDeleted = audit.rowCount ?? 0;
  await experience.query("DELETE FROM ops_staff WHERE id = $1", [staffId]);
}

const invites = await commerce.query("DELETE FROM invite WHERE lower(email) = lower($1)", [email]);
const identities = await commerce.query(
  "DELETE FROM provider_identity WHERE lower(entity_id) = lower($1)",
  [email],
);
const users = await commerce.query('DELETE FROM "user" WHERE lower(email) = lower($1)', [email]);

console.log(
  JSON.stringify(
    {
      email,
      removedFromAccessGroup: wasMember,
      staffRowsDeleted: staffId ? 1 : 0,
      auditRowsDeleted: auditDeleted,
      invitesDeleted: invites.rowCount ?? 0,
      identitiesDeleted: identities.rowCount ?? 0,
      usersDeleted: users.rowCount ?? 0,
    },
    null,
    1,
  ),
);

await experience.end();
await commerce.end();
