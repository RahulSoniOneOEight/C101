# CHG-119 - New-operator onboarding: Mercur login redirect fix

Date: 2026-12-17 - Lane E (production-bound, nginx template only) - Status: implemented and
staged-verified, awaiting deploy approval. Production was not modified.

## Defect observed (nihar1008.nj@gmail.com, 2026-12-17 UTC)

Timeline from production proxy and experience-api logs (tokens/cookies not recorded):

| Time (UTC) | Event |
|---|---|
| 16:03:32 | Invite reissued (Mercur `invite_01MA2BX3PB5ASCN762S895M1PC`, setup email sent) |
| 16:09:09 | TOTP enrolment confirmed; `ops_staff` row became `active` |
| 16:10:51 | `POST /admin/invites/accept -> 200`; Mercur admin user created |
| 16:11:21 | `GET /dashboard/login -> 200` (Mercur email/password screen; response cleared `bz_ops_session`) |
| 16:11:24-16:11:43 | `/admin/feature-flags -> 401`; `/dashboard/login -> 302`; `/ops/login -> 200`; TOTP verify -> 303 -> `/dashboard/login -> 200` (loop 1) |
| 16:12:05-16:12:08 | TOTP verify -> 303 -> `/dashboard/login -> 200` (loop 2) |
| 16:12:20 | `/ops/sso -> 303` -> `/ops/login -> 200` (ops cookie gone) |
| 16:12:55-16:13:07 | Direct `/dashboard/` -> 302 `/ops/sso?next=/dashboard/` -> TOTP -> SSO minted -> `/dashboard/?sso=1 -> 200`; `/admin/users/me`, `/admin/stores`, `/admin/sellers` etc. 200 |
| 16:13:58 | `/dashboard/ -> 200`; dashboard usable |

Root cause: Mercur's invite success view links to `/dashboard/login`. The nginx dashboard
location excluded `/dashboard/(login|invite)` from the passwordless `/ops/sso` bounce and
cleared `bz_ops_session` on `/dashboard/login` (CHG-105 logout hardening). A newly invited
operator who had just confirmed TOTP therefore landed on Mercur's password form, and every
subsequent TOTP sign-in redirected back to `/dashboard/login`, clearing the ops cookie
again, until `/dashboard/` was opened directly.

Nihar's account is now active and the dashboard loads normally (admin API 200/304s from
16:13 UTC). `ops_staff` status `active`, `totp_confirmed_at` 16:09:09 UTC.

## Fix (`services/hosted/nginx.conf.template`)

Inside the existing `location ~ ^/(dashboard|admin)(/|$)` block:

- Removed the `if ($uri = /dashboard/login)` `Set-Cookie` that cleared `bz_ops_session`.
- Added a login-entry redirect before the gate:

```nginx
set $bz_login_entry 0;
if ($uri = /dashboard/login) { set $bz_login_entry 1; }
if ($request_method != GET) { set $bz_login_entry 0; }
if ($cookie_bz_ops_session = "") { set $bz_login_entry 0; }
if ($http_accept !~* text/html) { set $bz_login_entry 0; }
if ($bz_login_entry = 1) { return 302 /ops/sso?next=/dashboard/; }
```

- `/dashboard/invite` stays excluded from the SSO bounce (invitees accept there).
- Logout remains revoked server-side: `DELETE /auth/session` mirrors `/__ops_logout`
  (`/ops/logout`), and the dashboard override navigates to the full-page `/ops/logout`.
  `/ops/sso` validates the session in Redis, so a logged-out/revoked session is sent to
  `/ops/login`, never re-minted. Without an ops cookie the login page keeps the existing
  gate -> TOTP path.

## Staged verification

Temporary nginx container on the production private network (`bazarbee-production_private`),
same nginx digest and envsubst entrypoint as compose, edge secret from `edge.env` (not
printed). `nginx -t`: syntax ok, test successful.

| # | Request | Result |
|---|---|---|
| 1 | `GET /dashboard/login` HTML + `Cookie: bz_ops_session=dummy` | `302 /ops/sso?next=/dashboard/` |
| 2 | `GET /dashboard/login` HTML, no cookie | `302 /ops/login?next=/dashboard/login` |
| 3 | `GET /dashboard/login` HTML + cookie + `?sso=1` | `302 /ops/sso?next=/dashboard/` |
| 4 | `GET /dashboard/login` Accept JSON + cookie | `302 /ops/login?next=/dashboard/login` |
| 5 | `POST /dashboard/login` HTML + cookie | `302 /ops/login?next=/dashboard/login` |
| 6 | `GET /dashboard/` HTML | `302 /ops/sso?next=/dashboard/` |
| 7 | `GET /dashboard/orders` HTML | `302 /ops/sso?next=/dashboard/orders` |
| 8 | `GET /dashboard/invite?token=x` HTML + cookie | `302 /ops/login?next=/ops/invite` (unchanged) |
| 9 | `GET /admin/users/me` | `401 application/json` |
| 10 | `GET /dashboard/login` with Host `gobazarbee.com` | `404` |
| 11 | `GET /health` | `200 application/json` (`status: ok`, production) |
| 12 | `GET /dashboard/login` HTML + cookie without edge header | `403` |

Temp container, temp template and cookie/body files were removed from the host. Repo template
sha256 before edit matched production host template (`d6861389...`).

## Deploy plan (pending approval)

1. Back up `/opt/bazarbee-production/nginx.conf.template` to
   `/opt/bazarbee-production/nginx.conf.template.bak-chg119-<utc>`.
2. Copy the repo template over it; render with the existing container envsubst command,
   `nginx -t`, reload (or `docker compose ... up -d --no-deps --force-recreate proxy`).
3. Smoke: `/dashboard/login` with cookie -> 302 `/ops/sso?next=/dashboard/`; `/dashboard/` 302;
   `/admin/users/me` 401 JSON; `/health` 200; storefront 200; public ops URL still behind
   Cloudflare Access; proxy errors clean.
4. Fresh-operator UAT: invite -> TOTP enrol -> invite accept -> "Sign in" -> dashboard without
   Mercur login screen, and logout still lands on `/ops/login`.
5. Rollback: restore backup template and reload saved runtime config.

## Residual

- Authenticated browser UAT cannot be run by the agent (Cloudflare Access/TOTP gated; not bypassed).
- No application image, API, schema, cookie name or TTL change; only the nginx routing template.
