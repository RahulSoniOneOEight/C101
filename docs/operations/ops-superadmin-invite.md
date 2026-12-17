# Runbook — invite an operator (super admin) in production

Last updated: 2026-12-18
Applies to: production ops console (`https://ops.gobazarbee.com`)

## 2026-12-18 changes (deployed in API `d3a95ea5-ops2`)

- **One entry link: `https://ops.gobazarbee.com/ops/start`.** The setup email now links there
  (and `/ops/invite` stays as an alias). It walks the onboarding state machine in order:
  Cloudflare identity → staff row → TOTP enrolment (`/ops/enroll?next=/ops/start`) → TOTP session
  (`/ops/login?next=/ops/start`) → pending Mercur invite page or `/dashboard/`. An `invited`
  operator clicking the old `/ops/invite` link no longer gets a 403; they are sent to enrolment.
- **Second approval is ON for `super_admin` only.** Creating an operator with `super_admin`, or
  changing roles when either the old or new roles include `super_admin`, now returns
  `202 {request}` / "Second approval required" and waits for a *different* active super_admin to
  approve it on `/ops/staff` (or `POST /ops/staff/approvals`). Ordinary role changes,
  disable/enable, TOTP reset and reissue still apply immediately and are audited.
- **Bootstrap guard.** `ops-staff-bootstrap.ts` now refuses once any active super_admin exists
  (`REFUSE: N active super_admin already exist…`, exit 3). Break-glass override:
  `--force --reason "<why>"` (optional `--actor <email>`), recorded in the audit row.
- **Near-duplicate warning.** Inviting an address one edit away from an existing staff email
  (Gmail dots ignored, adjacent transposition counts as one edit) returns
  `similar_email_warning` / a red step in the console; it is a warning, not a block.
- **Privilege alerts.** Super-admin grants, role changes touching super_admin, disabling/enabling
  a super_admin and TOTP resets send a short email to `OPS_ALERT_EMAIL` (default
  `gobazarbee@gmail.com`) through Resend. Best-effort; the audit row remains the record.
- **Invite actions run external calls in parallel** (Cloudflare sync + Mercur invite + setup
  email), removing the ~2–3 s sequential wait on `POST /v1/ops/staff` and the console invite.
- **Lookalike cleanup.** Canonical Anubhav Jain account is `anubhavdangra11@gmail.com` (active,
  enrolled). The lookalike `anubhavdangara11@gmail.com` is disabled, removed from
  `BazarBee Staff`, and its pending Mercur invites were revoked.


Four things must all be true before the invitee can use the console:

1. an `ops_staff` row in `buildkart_experience` with the right roles;
2. membership of the Cloudflare Access group `BazarBee Staff`
   (`8402ec6c-94db-4b02-ae31-4af4e2886f97`) — the production app's allow policy
   references that group and nothing else;
3. a Mercur (Medusa admin) invite for the address, which is what `/ops/invite`
   looks up;
4. a setup email with the onboarding steps.

The console invite does all four. The host script does only the first, and must
be finished with the other three by hand (see "Fallback path").

## Canonical path — the ops console (SOP)

1. Sign in to `https://ops.gobazarbee.com/v1/ops/staff` as an active
   `super_admin` (Cloudflare Access → `/ops/login` → TOTP).
2. **Invite staff**: email, name, roles, and a **reason** (required; it is the
   audit entry).
3. Read the response before moving on. Each step can fail on its own:

   | Field | Meaning when not clean |
   |---|---|
   | `sync_warning` | Cloudflare group sync failed. Add the email to `BazarBee Staff` manually, or they can never reach the console. |
   | `mercur_invite` (`status !== "created"`) | No Mercur invite, so `/ops/invite` will not resolve a token for them. |
   | `invite_email_warning` | Setup email failed. Send `https://ops.gobazarbee.com/ops/invite` yourself — the link is stable and looks the token up server-side. |

4. The invitee follows the email: Cloudflare code → `/ops/enroll` (TOTP) →
   save recovery codes → set the console password at `/ops/invite` → sign in.
   The row goes `invited` → `active` when TOTP is confirmed.

## Fallback path — host script (when there is no ops session)

Use only when nobody who can sign in is available. It writes the directory row
with actor `bootstrap` and reason "first ops staff bootstrap", so the audit trail
will not name the person who actually approved it.

```bash
ssh root@<host>
docker exec bazarbee-production-experience-api-1 \
  bun run src/scripts/ops-staff-bootstrap.ts <email> "<Name>" super_admin
```

Then finish the invite — **the script never emails anyone**:

1. Add the address to the Cloudflare Access group. The API token and group id
   are already in `/etc/bazarbee-production/secrets/experience-api.env`
   (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ACCESS_API_TOKEN`,
   `CLOUDFLARE_ACCESS_STAFF_GROUP_ID`). Read the group, append
   `{"email":{"email":"..."}}` to `include`, `PUT` it back, and back the previous
   rules up first:

   ```bash
   curl -s -H "Authorization: Bearer $TOKEN" \
     "https://api.cloudflare.com/client/v4/accounts/$ACC/access/groups/$GID"
   ```

   Never print the token.

2. Create the Mercur invite and send the setup email with the app's own classes
   (same code path as the console), using a throwaway script copied into the
   container and removed afterwards:

   ```ts
   const invites = new MedusaAdminInvites({ baseUrl, email, password, adminBaseUrl });
   await invites.reissueInvite(email);            // reissues; Mercur refuses a second one
   const message = buildOpsInviteEmail({ email, name,
     inviteUrl: `${publicOpsBaseUrl}/ops/invite`,
     portalUrl: `${publicOpsBaseUrl}/dashboard/` });
   await new ResendEmailSender(resendApiKey, emailFrom).send({ to: email, ...message });
   ```

3. Verify, then delete the throwaway script.

## Verify

```sql
-- directory row
select email, name, roles, status, created_by, created_at, totp_confirmed_at
  from ops_staff where lower(email) = '<email>';

-- audit entry
select a.at, a.actor_email, a.action, a.reason
  from ops_staff_audit a join ops_staff s on s.id = a.staff_id
 where s.email = '<email>' order by a.at desc;

-- how many active super admins remain (lockout rail)
select count(*) from ops_staff
 where status = 'active' and 'super_admin' = any(roles);
```

Cloudflare: `GET .../access/groups/<staff group id>` must list the address, and
`GET .../access/apps/<app id>/policies` must still be a single `allow` rule
including that group.

## Rollback

1. Remove the address from the `BazarBee Staff` group (restore the backed-up
   `include` array).
2. Disable the row — do not delete it, the directory is append-only:

   `POST /v1/ops/staff/status` with `{"email":"...","status":"disabled","reason":"..."}`
   — or `bun run src/scripts/ops-offboard-qc.ts <email>`.

## Roles

| Role | Use |
|---|---|
| `super_admin` | everything, including staff management and TOTP resets |
| `marketplace_operator` | orders, catalogue, sellers |
| `support_operator` | customer/order support |
| `finance_operator` | COD, settlements |
| `erp_operator` | Tryton postings |

Guard rails: nobody can disable or demote themselves, and the last **active**
`super_admin` cannot be disabled or demoted. TOTP enrolment is self-service at
`/ops/enroll` for any row that is not `disabled`, so a locked-out super admin can
recover without another person.

## Record — 2026-12-14, `anubhavdangara11@gmail.com`

Granted `super_admin` outside the console, at the owner's request, because no ops
session was available to the agent:

| Step | What happened |
|---|---|
| Directory row | `ops_1eaaf697-5922-41da-8d8a-1a7be8089e69`, roles `super_admin`, status `invited`, created by `bootstrap` |
| Cloudflare Access | added to `BazarBee Staff` (5 → 6 members); previous rules backed up to `/tmp/cf-group-backup-20261214T175004Z.json` on the host |
| Mercur invite | `invite_01M9TV1WK8SDG8DEAM4CSVEA3D`, issued as a reissue — one older pending invite for the address was replaced |
| Setup email | sent via Resend, subject "Your BazarBee admin access" |
| Active super admins after | 4 |

The audit reason on the row reads "first ops staff bootstrap" because that is what
the script writes; the actual approval was the owner's instruction in session, and
the email was sent a few minutes after the row was created.

## Record — 2026-12-17, `nihar1008.nj@gmail.com`

Reissued the invite at the owner's request in chat ("please invite his as super admin"), because
no ops session was available to the agent (Cloudflare Access/TOTP not bypassed). The directory row
and Cloudflare membership already existed from 2026-12-11; only the stale Mercur invite and setup
email were refreshed:

| Step | What happened |
|---|---|
| Directory row | Already present: `ops_a9a9ea86-8e1b-443d-9d4f-b145e51b6cc8`, **Nihar Jain**, roles `super_admin`, status `invited`, created 2026-12-11 by `gobazarbee@gmail.com` (enrolment started 2026-12-12, TOTP not confirmed) |
| Cloudflare Access | `nihar1008.nj@gmail.com` already listed in `BazarBee Staff`; no group change made |
| Mercur invite | `invite_01MA2BX3PB5ASCN762S895M1PC` issued via CHG-111 `reissueInvite`; replaced expired `invite_01M9TV1PQK1XHV292WDYHWN2CN`; expires 2026-12-18 16:03 UTC |
| Setup email | sent via Resend, subject "Your BazarBee admin access" (stable link `https://ops.gobazarbee.com/ops/invite`) |
| Audit | `staff.invite_reissued` by `service:reissue-invite` at 2026-12-17 16:03:32 UTC with invite id, replaced invite ids and `email_sent: true` |
| Active super admins after | 6 (row stays `invited` until TOTP enrolment is confirmed) |

Throwaway scripts copied into the experience-api container for the reissue were removed after use.

## Record — 2026-12-17, `anubhavdangra11@gmail.com` ("No Mercur account yet")

Owner reported the "No Mercur account yet" notice for Anubhav Jain. Live logs showed the
active `anubhavdangra11@gmail.com` row (TOTP enrolled 16:50:24 UTC) hitting `/ops/sso -> 403`
because its only Mercur invite had expired on 2026-12-15 and no Mercur admin user existed.
Reissued using the same fallback path:

| Step | What happened |
|---|---|
| Directory row | `ops_dd17b127-c0d5-4781-bc49-8dea5f0baa2d`, **Anubhav jain**, roles `super_admin`, status `active`, TOTP enrolled |
| Cloudflare Access | already in `BazarBee Staff`; no change |
| Mercur invite | `invite_01MA2ERVAR972QA8MB3XQ4QY2Q` via CHG-111 `reissueInvite`; replaced expired `invite_01M9TV23CBMKJ7MNBW0JMT56XY`; valid until 2026-12-18 16:53 UTC |
| Setup email | sent via Resend, subject "Your BazarBee admin access" |
| Audit | `staff.invite_reissued` by `service:reissue-invite` at 2026-12-17 16:53:37 UTC (`email_sent: true`) |
| Active super admins after | 7 |

Note: the lookalike `anubhavdangara11@gmail.com` row (extra "a") is a separate, already-disabled
account and was offboarded again from the staff page at 16:52 UTC; it is not the account used
for Anubhav's login.
