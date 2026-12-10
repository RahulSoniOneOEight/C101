# Login Logout Issue

**Status:** Fixed and verified in production.
**Scope:** BazarBee operator console at `https://ops.gobazarbee.com/dashboard/`.
**Date:** 2026-12-10.

## Symptoms

- The console could open to a blank page or appear stuck while its JavaScript bundle loaded.
- Logout sometimes returned to the dashboard or raced the sign-out redirect instead of landing on `/ops/login`.
- After a successful logout and fresh TOTP sign-in, the browser could land on
  `/dashboard?sso=1` and show `Cannot GET /dashboard`.
- The Mercur login illustration was broken because its SVG request hit the TOTP-gated
  dashboard route.

## Root causes

1. **Slow boot had no safe loading state.** The console shell stayed blank until the
   dashboard bundle mounted. A delayed module could look like a failed boot, and the
   one-use `?sso=1` marker stayed in the address bar after a successful render, so a later
   reload could skip session recovery.
2. **Logout raced the Mercur SPA.** The Mercur client handled `DELETE /auth/session` and
   could navigate to `/dashboard/login` before the full-page `/ops/logout` revocation ran.
   The operator session therefore needed a synchronous server-side revocation path, while
   `POST /auth/session` (login) had to remain untouched.
3. **The SSO return lost the trailing slash.** `/ops/sso` accepted the requested `next`
   path verbatim. A login started from `/dashboard` produced `next=/dashboard`, so SSO
   returned `/dashboard?sso=1`. Medusa serves the console shell only at `/dashboard/`;
   Express returned `404 Cannot GET /dashboard` for the bare path.
4. **The login SVG existed only in the seller bundle.** Mercur's admin login layout asked
   for `/dashboard/onboarding/illustration.svg`, but the admin bundle did not ship that
   file. The request fell through to the gated dashboard route and returned a redirect
   instead of an image.

## Solutions implemented

- **Boot visibility:** the HTML shell now shows a neutral “Opening console” state after
  5 seconds and a recovery panel after 60 seconds, with retry and sign-out actions. It uses
  `role="status"` while waiting and `role="alert"` when recovery is offered. A React boot
  boundary renders a readable failure instead of an empty `#root`.
- **SSO marker cleanup:** once the console has content, the shell removes the one-use
  `sso=1` query with `history.replaceState`, so a later reload can recover a stale Mercur
  session.
- **Reliable logout:** the dashboard intercepts only `DELETE /auth/session`, waits up to
  eight seconds for Mercur, then navigates to the synchronous `/ops/logout` endpoint. The
  original mutation stays pending so the Mercur success handler cannot cancel the
  full-page redirect. `POST /auth/session` is never intercepted. nginx mirrors the logout
  to `/__ops_logout` only for `DELETE`.
- **Re-login path fix:** nginx now has an exact `location = /dashboard` that returns
  `301 /dashboard/$is_args$args`, preserving the query string (including `sso=1`). The
  console shell then loads at the path Medusa expects.
- **Login illustration:** nginx serves exactly
  `/dashboard/onboarding/illustration.svg` from the existing seller asset behind
  Cloudflare Access. No dashboard page, API, TOTP gate, or cookie lifetime changed.

## Verification

- Admin TypeScript/Vite build passed. Repository-wide lint still has pre-existing
  unrelated violations; the touched `main.tsx` passes with its pre-existing React Refresh
  export rule disabled.
- Six isolated Playwright scenarios passed: SSO marker removal, slow boot progress,
  failed-module recovery, `POST` staying signed in, `DELETE 200` and `DELETE 401`
  reaching `/ops/logout`, and a stalled `DELETE` reaching it within eight seconds.
- A production-configured image built from `19e5e162`. The extracted bundle rendered the
  login page with no page errors, loaded the illustration, and passed the POST/DELETE
  logout paths in an offline browser rehearsal.
- The staged nginx redirect returned `301 /dashboard/?sso=1`; dashboard deep links stayed
  gated, the illustration returned `200 image/svg+xml`, the admin API returned `401 JSON`,
  and a wrong host returned `404`.
- Authenticated production QC passed: Cloudflare Access and TOTP, console shell, Orders,
  and logout to `/ops/login`. Reloading the exact failing URL `/dashboard?sso=1` then
  landed on `/dashboard/orders` with the `sso` marker removed, no `Cannot GET /dashboard`,
  and no boot fallback.
- DeepSeek V4 Pro’s independent review found **no P1 and no gate bypass**. It confirmed
  both gates, dual cookie clearing, dual logout revocation, POST/login isolation, bounded
  SSO bouncing, location ordering, and ops-session hygiene.

## Releases

| Item | Value |
|---|---|
| Login/logout image | `bazarbee-prod-medusa:19e5e162-ops-reliable` |
| Image source | `19e5e162` |
| Proxy source | `ce765dd3` |
| First production deploy | `2026-12-10 12:59:48 UTC` |
| Re-login proxy fix | `a8b62e49` |
| Re-login deploy | `2026-12-10 14:13:11 UTC` |
| Re-login backup | `/opt/bazarbee-production/nginx.conf.template.bak-ops-relogin-20261210T141307Z` |

Cloudflare Access and BazarBee TOTP remained enabled throughout. Unauthenticated dashboard
requests still redirect to the Access gate; unauthenticated admin API requests still return
JSON `401`.

## Remaining risks

- The original intermittent browser startup latency is not fully explained. The new
  progress state distinguishes slow from failed but does not reduce the vendor bundle size.
- A missing dashboard asset still returns `200 text/html` because Medusa’s SPA fallback
  handles the path. `nosniff` prevents execution and the boot fallback recovers, but uptime
  checks can misread it as healthy.
- All dashboard assets are served with `Cache-Control: no-store`, which defeats the
  intended vendor-chunk caching and may contribute to slow repeat boots.
- The operator’s direct network path intermittently stalled on IPv6 and sometimes IPv4
  during QC. The authenticated pass used an SSH SOCKS tunnel to the production server; this
  is a client-network condition, not a production gate change.
- A copied `bz_ops_session` remains valid until its TTL if the operator never logs out.

## References

- `client-projects/client101/changes/CHG-105.yaml`
- `client-projects/client101/changes/CHG-106.yaml`
- `client-projects/client101/evidence/CHG-105/release-and-qc.md`
- `client-projects/client101/evidence/CHG-105/independent-qc.md`
- `client-projects/client101/evidence/CHG-106/re-login-slash.md`
- `client-projects/client101/workflow/workflow-state.yaml`

No credentials, TOTP codes, cookies, request bodies, or customer data were recorded.
