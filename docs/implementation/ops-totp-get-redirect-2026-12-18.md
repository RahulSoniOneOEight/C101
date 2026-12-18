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
