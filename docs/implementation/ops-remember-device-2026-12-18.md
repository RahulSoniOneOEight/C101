# Ops login — "Remember this device for 30 days" — 18 Dec 2026

Status: implemented, unit-tested and deployed. Operators can tick **Remember this device for 30
days** on the TOTP login page; that browser skips the authenticator code for 30 days while
Cloudflare Access identity is still required on every visit.

## Production pins

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:b7821a6c-remember` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:a7b982f3-openbal` | unchanged |
| Env backup | `.env.bak-remember-*` | |
| Commit | `b7821a6c` | pushed to `origin` and `bazarbee` |

## How it works

- **Login page** (`GET /ops/login`): adds a checkbox `name="remember" value="1"` —
  *"Remember this device for 30 days"* (unchecked by default). The footer notes remembered
  devices are revoked when the authenticator is reset or the account disabled.
- **Successful TOTP** (`POST /v1/ops/totp/verify`): when `remember=1`, in the same 303 redirect
  that sets `bz_ops_session`, the server issues an opaque 256-bit random token in an
  `HttpOnly; Secure; SameSite=Lax` cookie `bz_ops_device` with `Max-Age=2592000` (30 days).
  Only the SHA-256 hash of the token is stored (`ops_trusted_device.token_hash`). When the box is
  not ticked and an old device cookie was presented, that device is revoked and the cookie cleared.
- **Auto sign-in** (`GET /ops/login` and `GET /ops/start`): a valid remembered device cookie for
  the Cloudflare-verified identity issues a fresh 8-hour ops session and continues to `next`
  without asking for a TOTP code. Otherwise the normal TOTP form is shown.
- **Security binding**: `ops_trusted_device` stores `email`, `token_hash`, `totp_confirmed_at`
  (the staff member's TOTP enrolment timestamp at trust time), `user_agent`, `created_at`,
  `last_used_at`, `expires_at`, `revoked_at`. A device is accepted only when:
  - the token hash matches, email matches (case-insensitive), `revoked_at IS NULL`, `expires_at > now()`;
  - staff is `active`, `totpEnrolled`, not locked;
  - device `totp_confirmed_at` equals the staff's current `totp_confirmed_at` — so a TOTP
    reset/re-enrolment invalidates every remembered device automatically; disabled staff are
    rejected.
  Cloudflare Access JWT is still verified on every login/start request, so a stolen device cookie
  alone cannot bypass identity.
- Storage: new Postgres table `ops_trusted_device` in `buildkart_experience` (created by
  `OpsTrustedDeviceStore.ensureSchema`).

## Tests / live QC

- Tests: **227 pass / 0 fail** across 36 files (`ops-devices.test.ts` 3 tests: token hashing +
  30-day TTL, remember checkbox parsing, TOTP-confirmed-at binding; `ops-pages-test.ts` checks
  the remember checkbox renders); `tsc --noEmit` clean.
- Live store QC inside the deployed container (temporary email `ops-device-qc@example.invalid`,
  rows removed after):
```
1. issue (60s ttl) -> token len 43 | id opsdev_4e5b27e0-... | expires 2026-12-18T15:11:39.752Z
   | totp 2026-12-18T00:00:00.000Z
2. verify (case-insensitive email) -> true | id opsdev_4e5b27e0-... | lastUsedAt set true
3. verify wrong email -> null
4. verify wrong token -> null
5. revoke -> true | verify after revoke -> null
6. expired device (1s ttl + sleep 1.2s) verify -> null
7. revokeForEmail -> 1
cleanup: DELETE 2 | remaining_qc_rows=0 | total_device_rows=0
```
- Deployed endpoint checks: `GET /v1/ops/totp/verify -> 303 /ops/login?notice=refreshed`,
  `next` preserved; health 200. Login flow with the checkbox itself needs a real browser +
  authenticator code (operator check): tick **Remember this device for 30 days**, Verify; after
  an ops session expires (or after Sign out), returning to `/ops/login` or `/dashboard/` should
  enter the console without a TOTP prompt. TOTP reset / account disable revokes the device.

## Notes / limits

- Signing out (`/ops/logout`) revokes the ops session and console session but intentionally keeps
  the remembered device cookie for its 30-day life; unticking the box on a later login or clearing
  the cookie/TOTP reset removes trust. If "sign out also forgets the device" is preferred, that is
  a one-line change to the logout handler (decision needed).
- The trusted-device auto-login path was verified at the store level and by unit tests; a full
  browser E2E with Cloudflare Access + authenticator code was not automated here.
