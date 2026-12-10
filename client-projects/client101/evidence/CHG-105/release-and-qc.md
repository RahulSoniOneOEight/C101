# CHG-105 — production login/logout release evidence

**State:** Deployed and smoke-verified; authenticated operator browser acceptance pending.
**Approval:** Human-requester approved a conditional production release, then separately approved
the exact-path illustration fix. Cloudflare Access and TOTP gates were not removed.

## Candidate and preview

- Admin TypeScript/Vite build passed. Local Medusa config fallback omits routes; it was **not**
  used as the production artifact. Repository-wide lint still reports pre-existing violations;
  touched `main.tsx` passes with its pre-existing React Refresh export rule disabled.
- Six isolated Chromium cases passed: SSO marker removal after content mounts, slow boot
  progress and recovery, failed module recovery, POST staying signed in, DELETE `200` and
  `401` reaching `/ops/logout`, and a stalled DELETE reaching it within eight seconds.
- One production-configured image build from `19e5e162`; image
  `bazarbee-prod-medusa:19e5e162-ops-reliable` (`sha256:64dfc71c26b112045997e0da64ff6fcb306204e536f5cc72c3b7bf44d22bcc5a`).
  The browser rehearsal used the extracted image artifact with networking disabled, rendered
  the login page with zero page errors, loaded the existing SVG (natural width 856), and
  verified POST plus DELETE `200`/`401` logout paths.
- The separately approved `ce765dd3` change touches only the nginx template and this
  Change Contract after the image build; the release guard verified the commit ancestry
  and those exact intervening paths. A staged nginx container passed syntax and routing:
  only `/dashboard/onboarding/illustration.svg` returned `200 image/svg+xml`, another
  dashboard path redirected, and `/admin/users/me` returned JSON `401`.
- Screenshots of loading, slow recovery, module failure, and the illustrated login page
  were visually reviewed in preview. No production cookies or TOTP values were used.

## Production cutover

- Deployment at **2026-12-10 12:59:48 UTC** pinned the new image for API and worker,
  hot-reloaded validated nginx, and retained the previous image/config for rollback.
- Before cutover: `.env` and nginx template saved; Medusa custom-format database dump
  `/opt/bazarbee-backups/medusa-pre-ops-19e5e162-20261210T125929Z.dump` created with
  mode `600` and validated with `pg_restore --list`. There were no schema changes.
- Rollback: restore
  `/opt/bazarbee-production/.env.bak-ops-19e5e162-20261210T125929Z`, restore
  `/opt/bazarbee-production/nginx.conf.template.bak-ops-19e5e162-20261210T125929Z`,
  reload the saved prior rendered nginx config, and recreate `medusa-api` and `medusa-worker`
  pinned to `bazarbee-prod-medusa:7a78dd59-ops-login-logout`. Database restoration is
  not expected for this UI/proxy-only change.
- Smoke: API and Experience API healthy; new entry `assets/index-C30p0KU1.js`
  served `200 application/javascript` with `Cache-Control: no-store`; illustration
  `200 image/svg+xml` at origin; admin API without TOTP `401` JSON; direct logout `303`
  clearing both cookies; public dashboard, login and SVG all redirected to Cloudflare
  Access without credentials; storefront `/` and `/search` returned `200`. No proxy
  errors observed in the five-minute check.

## Pending human check

Open `https://ops.gobazarbee.com/dashboard/` in a normal browser, complete Access and
TOTP, confirm the dashboard and Orders render, then select **Log out**. Verify the browser
lands at `/ops/login` and a return to `/dashboard/` requires TOTP. Do not send cookies,
authenticator codes, or Network Headers. The original intermittent Chrome startup delay
is not fully explained; the progress/recovery UI makes a slow boot distinguishable from a
failed module but is not evidence that loading latency has disappeared.
