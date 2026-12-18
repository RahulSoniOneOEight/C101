# Ops login 404 on `/v1/ops/totp/verify` — diagnosis and fix — 18 Dec 2026

## Symptom

Browser showed `{"type":"about:blank","title":"not-found","status":404}` at
`https://ops.gobazarbee.com/v1/ops/totp/verify`.

## Diagnosis

- Proxy access log for `ops.gobazarbee.com` showed the browser requests at 14:33–14:34 UTC
  were **GET** `/v1/ops/totp/verify` (status 404, upstream 0.001–0.007s):
  `{"method":"GET","uri":"/v1/ops/totp/verify","status":404,...}`.
- The Experience API only handled `POST /v1/ops/totp/verify` (the TOTP login form posts here).
  Direct checks inside the container confirmed the ops context is configured
  (`OPS_TOTP_GATE=enforce`, audience + encryption key set) and `POST /v1/ops/totp/verify` is
  handled (403 HTML rejected page for a bad-origin test), so the gate itself was healthy.
- A GET arrives when Cloudflare Access intercepts the form POST because the Access session
  expired while the login page was open: after Access re-authentication the browser follows a
  302/303 back to the original URL as a GET. Direct navigation / stale bookmark behaves the
  same. GET fell through to the API's fallback `problem(404, "not-found")`.

## Fix

`services/experience-api/src/index.ts` (commit `0aa931c4`):
- `GET /v1/ops/totp/verify` → `303` redirect to `/ops/login` (safe `next` query preserved, e.g.
  `/v1/ops/totp/verify?next=%2Fops%2Fstaff` → `/ops/login?next=%2Fops%2Fstaff`,
  `cache-control: no-store`).
- `GET /v1/ops/totp/enroll` → `303` redirect to `/ops/enroll`.
- POST verification/enrolment unchanged.

## Deployed / verified

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:0aa931c4-opsfix` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:a7b982f3-openbal` | healthy (unchanged; admin/API assets unchanged by this fix) |
| Env backup | `.env.bak-opsfix-*` | |

Live checks on the deployed container:
```
GET  /v1/ops/totp/verify                       -> 303 location /ops/login  cache-control no-store
GET  /v1/ops/totp/verify?next=%2Fops%2Fstaff   -> 303 location /ops/login?next=%2Fops%2Fstaff
GET  /v1/ops/totp/enroll                       -> 303 location /ops/enroll
POST /v1/ops/totp/verify (bad origin)          -> 403 text/html (Rejected page; handler active)
api.gobazarbee.com/health -> 200
```

After the redirect the operator gets a fresh login form (new CSRF token tied to the current
Cloudflare Access identity) and can enter the authenticator code again. If the browser has an old
page/tab cached, reload `https://ops.gobazarbee.com/ops/login` (or `/ops/start`) before entering
the code.

## Post-fix login QC (observed in production proxy logs, 14:37–14:41 UTC)

```
14:37:51 GET  /dashboard/settings/users   302  -> /ops/sso
14:37:51 GET  /ops/sso                    303
14:37:52 GET  /ops/login                  200  (TOTP form)
14:38:22 POST /v1/ops/totp/verify         303  (accepted code, session cookie set)
14:38:23 GET  /dashboard/                 302  -> /ops/sso
14:38:23 GET  /ops/sso                    303  (console session minted)
14:38:24 GET  /dashboard/                 200
14:38:24 POST /v1/ops/totp/verify         401  (one unaccepted/replayed code attempt - validation working)
14:38:37 POST /v1/ops/totp/verify         303  (accepted code)
14:38:38 GET  /dashboard/                 302 -> /ops/sso (303) -> 14:38:39 GET /dashboard/ 200
14:38:39 GET  /dashboard/assets/mercur-admin-Dvw38fvB.js 200
14:38:41 GET  /admin/users/me             200
14:41:48 GET  /admin/products             200
14:41:52 GET  /admin/buildkart/product-studio/... 200
14:41:52 POST /admin/buildkart/inventory/summary  200
```

No 5xx or unexpected errors from the Experience API after login; console assets and admin API
calls returned 200/304. Direct matrix on the deployed container:

```
GET  /v1/ops/gate                        -> 401 (no CF JWT, gate closed)
GET  /ops/start | /ops/login | /ops/enroll -> 401 HTML "Access required"
GET  /ops/sso                            -> 303 /ops/login?next=/dashboard/
GET  /ops/invite                         -> 303 /ops/login?next=/ops/invite
GET  /v1/ops/staff                       -> 401 authentication-required JSON
GET  /v1/ops/totp/verify                 -> 303 /ops/login
GET  /v1/ops/totp/verify?next=%2Fops%2Fstaff -> 303 /ops/login?next=%2Fops%2Fstaff
GET  /v1/ops/totp/enroll                 -> 303 /ops/enroll
POST /v1/ops/totp/verify (no CF identity) -> 401 access-required JSON
POST /v1/ops/totp/verify (bad origin)     -> 403 HTML Rejected
POST /v1/ops/totp/enroll (no CF identity) -> 401 access-required JSON
External https://ops.gobazarbee.com/* (no CF cookie) -> 302 Cloudflare Access login
```

## Login smoothness follow-ups (commit `297e3ba8`, image `bazarbee-prod-experience-api:297e3ba8-opsfix2`)

- `POST /v1/ops/totp/verify`: if a valid ops session already exists for the Cloudflare
  identity (second tab / double submit after another attempt succeeded), redirect straight to
  `next` instead of answering 401 "code already used". Removes the stale-tab 401 seen at
  14:38:24 UTC.
- `GET /v1/ops/totp/verify` → `303 /ops/login?notice=refreshed` and the login page shows a
  green notice ("Your sign-in was refreshed after the session timed out. Enter the authenticator
  code to continue.") when a `next` target exists it is preserved.
- Default `next` is `/dashboard/` (was `/dashboard`), removing one 301 hop through nginx.
- Live check after deploy:
  `GET /v1/ops/totp/verify -> 303 /ops/login?notice=refreshed`;
  `GET /v1/ops/totp/verify?next=/ops/staff -> 303 /ops/login?notice=refreshed&next=%2Fops%2Fstaff`;
  `GET /v1/ops/totp/enroll -> 303 /ops/enroll`; POST verify without CF identity -> 401 access-required.
- Ops session TTL default remains 8 hours (`OPS_SESSION_TTL_SECONDS`). Cloudflare Access session
  duration is a Cloudflare Zero Trust policy setting (not changed here).


