# CHG-106 — re-login trailing-slash fix

**State:** Deployed and verified.
**Scope:** nginx-only redirect for the bare `/dashboard` path; no image, schema, cookie,
Cloudflare Access or TOTP change.

## Defect

After a successful logout and fresh TOTP sign-in, the browser landed on
`https://ops.gobazarbee.com/dashboard?sso=1` and displayed `Cannot GET /dashboard`.

Root cause: `/ops/sso` accepts the requested `next` path verbatim. A login started from
`/dashboard` (no slash) publishes `next=/dashboard`, so SSO returns `/dashboard?sso=1`.
Medusa serves the console shell only at `/dashboard/`. Direct checks against the Medusa
container confirmed:

- `/dashboard?sso=1` → `404 text/html` (`Cannot GET /dashboard`)
- `/dashboard/?sso=1` → `200 text/html` (console shell)

## Fix

`services/hosted/nginx.conf.template` now has an exact location:

```
location = /dashboard {
  if ($host != $PUBLIC_OPS_HOSTNAME) { return 404; }
  return 301 /dashboard/$is_args$args;
}
```

The query string is preserved, including the one-use `sso=1` marker. Exact matching
takes precedence over the existing dashboard regex; the rest of the gate and routing are
unchanged.

## Staged verification

A temporary nginx container on the production private network validated:

| Request | Result |
|---|---|
| `/dashboard?sso=1` | `301` → `/dashboard/?sso=1` |
| `/dashboard` | `301` → `/dashboard/` |
| `/dashboard/` | `302` → `/ops/sso?next=/dashboard/` |
| `/dashboard/orders` | `302` → `/ops/sso?next=/dashboard/orders` |
| `/dashboard/onboarding/illustration.svg` | `200 image/svg+xml` |
| `/admin/users/me` | `401 application/json` |
| wrong host `/dashboard?sso=1` | `404` |

## Production release

- Deployed at **2026-12-10 14:13:11 UTC** from proxy commit `a8b62e49`.
- Previous proxy source: `ce765dd3`; previous image and application containers were not changed.
- Backup: `/opt/bazarbee-production/nginx.conf.template.bak-ops-relogin-20261210T141307Z`.
- Rollback: restore that backup and reload the saved prior runtime nginx config.
- Post-reload checks passed: `301` preserved query, dashboard root/deep links gated,
  illustration `200`, admin API `401` JSON, wrong host `404`, health `200`, storefront
  `200`, public ops URL still Cloudflare Access `302`, no new proxy errors.

## Authenticated browser QC

An operator completed Cloudflare Access and TOTP in an isolated Chrome profile. The
console shell and all recorded asset responses loaded; Orders rendered; the UI logout
reached `/ops/login`. That run exposed the re-login 404 above.

After the proxy fix, reloading the exact failing URL `/dashboard?sso=1` landed on
`/dashboard/orders` with the Mercur console rendered, no `Cannot GET /dashboard`, and no
console boot fallback visible.

No cookies, TOTP codes, request bodies or customer data were recorded. The direct network
path from the operator's computer intermittently stalled on IPv6 and sometimes IPv4; the
authenticated pass used an SSH SOCKS tunnel to the production server. That is a
client-network condition, not a gate change.

## Residual

The experience API can still construct a slashless `next` value. The proxy now
normalizes every browser entry to `/dashboard/`; a future experience-api build should also
normalize `next` in the SSO handler.
