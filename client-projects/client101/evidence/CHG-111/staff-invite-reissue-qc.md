# CHG-111 — staff directory invite reissue QC

Date: 2026-12-14 · Lane B (UI + API, no schema) · Status: implemented locally, not deployed.

## Gap

Inviting `vagad.jain@gmail.com` and later `nihar1008.nj@gmail.com` from `/ops/staff` created the
directory row and synced Cloudflare groups, but the Mercur step failed red:

```
mercur invite: Medusa invite failed (400): ... "Invite with email: ..., already exists." ✗
```

Both addresses had an unaccepted (and expired) Mercur invite. The handler had no way to revoke
or replace it, so no invite email was sent and the operator had to fix it with server-side API
calls. A `staff.invite_reissued` action did not exist.

## Fix

- `auth/medusa-invites.ts`
  - `authedFetch` centralises the admin login + one 401 token refresh.
  - `listInvitesForEmail(email)` paginates `GET /admin/invites` and returns `{id, accepted}` for
    the address.
  - `reissueInvite(email)` tries create; on `already exists` it lists the address's invites,
    revokes every pending (`accepted=false`) invite, retries create once and records
    `replacedInviteIds`. If only an accepted invite exists it throws a clear message and never
    revokes it.
- `index.ts`
  - `createMercurInvite` uses `reissueInvite`, so new invites survive a stale invite and report
    `id (replaced N old invites)`.
  - New `/ops/staff` form action `reissue-invite`: for any non-disabled row (TOTP enrolment sets
    status `active` before the Mercur password step, so restricting to `invited` would strand an
    active operator whose invite expired); creates a fresh invite, emails the stable
    `/ops/invite` link, shows the link as fallback, and records `staff.invite_reissued` with
    `invite_id`, `replaced_invite_ids`, `email_sent`. Disabled rows must be restored first.
  - Failure path renders an error banner + red "Invite steps" report; success shows a green
    report and the one-time link card.
- `auth/ops-pages.ts`
  - `staffRow` shows a **Reissue invite** button inside Manage for every row that is not
    `disabled` (active or invited).
  - New `reportTitle` option; invite/reissue reports are titled **Invite steps** instead of the
    hardcoded "Access removal".
  - Stale two-person policy copy replaced: the "Pending second approval" block is now
    **Approvals** ("Changes apply immediately...") and the footer states the real rails
    (no self-disable/demote; last active superadmin protected). Legacy pending requests can
    still be decided in the same block.
- `auth/ops-offboard.ts`
  - `reinstate` uses `reissueInvite`, so restoring a person with a stale pending invite yields
    a fresh link that the index handler can email.

## Files

| File | Change |
|---|---|
| `services/experience-api/src/auth/medusa-invites.ts` | authed fetch, list invites, reissueInvite |
| `services/experience-api/src/auth/ops-pages.ts` | Reissue invite action; reportTitle |
| `services/experience-api/src/index.ts` | reissue-invite handler; createMercurInvite uses reissueInvite |
| `services/experience-api/src/auth/ops-offboard.ts` | reinstate uses reissueInvite |
| `services/experience-api/src/scripts/medusa-invites-test.ts` | +4 reissue checks |
| `services/experience-api/src/scripts/ops-staff-pages-test.ts` | +2 page checks |

## Verification

```
bun run typecheck                                    exit 0
bun run src/scripts/medusa-invites-test.ts           7 checks pass
  - stale pending invite replaced; other address untouched
  - accepted invite refused, never revoked
  - new address created directly (no list/delete)
  - invite found on list page 2 (pagination)
bun run src/scripts/ops-staff-pages-test.ts          5 checks pass
  - Reissue invite appears on active + invited rows, never on disabled rows (2 of 3)
  - report renders under "Invite steps", not "Access removal"
bun run src/scripts/ops-staff-page-test.ts           5 checks pass
bun run test:ops-staff-policy                        pass
bun run test:ops-offboard-guard                      pass
bun run test:ops-pages                               pass
```

Visual QC of server-rendered `opsStaffPage` HTML (sample directory with one active and two
invited superadmins):

- `staff-reissue-01-report.png` — success: "Reissued the Mercur invite..." + green Invite steps
  report + link card.
- `staff-reissue-02-row-action.png` — Manage open on an invited row: Update roles / Disable /
  **Reissue invite** / Reset TOTP / Remove access / Restore access. Reissue forms render for
  the non-disabled sample rows (3 of 3); the render test pins exclusion of disabled rows.
- `staff-reissue-03-failure.png` — failure: red error banner + red Invite steps report with ✗
  and the accepted-invite explanation.

## Production deployment (2026-12-14)

Approved by human-requester in chat. Release commit `cffbf866` (fix commit `cffbf866`).

| Item | Value |
|---|---|
| Image | `bazarbee-prod-experience-api:cffbf866-invite` |
| Image id | `sha256:2b4fd43834cc7e9bf20bc1473304688734ddc2ef68a5b46bdf3e859ebd3fdddd` |
| Previous | `bazarbee-prod-experience-api:4a660620-pickup` |
| Containers | experience-api (healthy), event-workers; restarts 0 |
| Backup | `.env.bak-chg110-111-20261214T172808Z` |

Post-deploy checks:

- `medusa-invites-test.ts` inside the running container: all checks pass (7 total incl. the 4
  reissue checks).
- `ops-staff-pages-test.ts` inside the running container: all checks pass (Approvals copy,
  Reissue invite action on active/invited rows only, Invite steps report).
- `medusa-invites-test.ts` and `ops-staff-pages-test.ts` passed pre-flight in the built image.
- `/health` returns `status: ok`, `identity_store: connected`; restarts 0.

## Residual

- A live authenticated `/ops/staff` click-through was not run (the QA browser's Cloudflare
  Access session had expired); the server-rendered page assertions ran inside the deployed
  container instead.
- First live use of the deployed reissue path (2026-12-14T17:54Z): Nihar Jain's expired invite
  (`invite_01M9JF8GNKFKMW7HHJ9FCJTW3G`, expired 2026-12-12) was revoked and replaced by
  `invite_01M9TV1PQK1XHV292WDYHWN2CN`, open until 2026-12-15T17:54Z. Onboarding email sent to
  nihar1008.nj@gmail.com (stable `/ops/invite` link); audit row `staff.invite_reissued`
  recorded; staff row remains `super_admin` / `invited` / TOTP not enrolled. Vagad Jain is
  already `active` (TOTP enrolled), so no reissue was needed.
- Rollback: restore `.env.bak-chg110-111-20261214T172808Z`, `compose up -d experience-api
  event-workers`.
