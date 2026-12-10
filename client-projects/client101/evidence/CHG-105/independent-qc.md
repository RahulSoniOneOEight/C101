# CHG-105 — independent QC and authenticated production browser check

**Reviewers:** DeepSeek V4 Pro (read-only static review) and a live authenticated
Chromium session driven through Playwright. No credentials, cookies, request bodies or
customer data were recorded.

## Verdict

No P1 or gate bypass was found. Cloudflare Access and BazarBee TOTP remained enforced
throughout. The authenticated browser pass confirmed the console, Orders and logout, and
exposed one real re-login defect: a bare `/dashboard?sso=1` returned Express
`Cannot GET /dashboard`. That defect is fixed and verified under CHG-106.

## Medium findings from the static review

### F1 — missing console asset returns `200 text/html`

The `/dashboard/assets` proxy passes Medusa's SPA fallback through unchanged, so a
nonexistent hashed module returns `200 text/html` instead of `404`. `nosniff` prevents
execution and the boot fallback recovers, but uptime checks can mistake a missing asset
for a healthy one. A future proxy change should return `404` when the upstream asset
response is HTML.

### F2 — `no-store` on every dashboard asset defeats vendor-chunk caching

`vite.config.ts` splits stable vendor packages into content-hashed chunks for repeat-visit
caching, but the proxy sends `Cache-Control: no-store` for all assets. The HTML shell must
stay uncached; hashed assets can be long-lived and immutable. This is a likely contributor
to slow repeat boots and is a candidate follow-up, not part of the delivered fix.

## Low findings

- Logout interception is correct for the current same-origin backend, but depends on the
  Mercur client using the global `fetch` and the same origin. The authenticated run
  confirmed the live same-origin path.
- `@ops_login_redirect` uses `$uri`, which drops a deep-link query string during a TOTP
  re-login. The SSO bounce uses `$request_uri` and preserves it.
- `safeOpsNext` rejects `//` but not `/\`; browsers can normalize a backslash to a
  protocol-relative URL. No token travels in that URL, so the impact is a post-login
  redirect nuisance.
- `GET /ops/logout` changes state without a CSRF token. Impact is limited to forcing the
  operator's own session to end; `SameSite=Lax` blocks subresource CSRF.
- The boot fallback's `> 20` character heuristic and its handling of every unhandled
  rejection can false-positive in edge cases; the console-ready observer normally hides it.
- The seller-portal logout shares the `/auth/session` mirror. It only matters if one browser
  holds both a seller and an operator session for the same person.

## Verified correct

- Access and TOTP gates are intact; unauthenticated dashboard and API requests still
  redirect or return JSON `401`.
- nginx emits both cookie-clearing `Set-Cookie` headers at the same level.
- Logout has two independent revocation paths: the DELETE mirror and the synchronous
  `/ops/logout` endpoint.
- `POST /auth/session` does not revoke the operator session.
- The SSO bounce is bounded by the one-use `sso=1` marker.
- Exact locations take precedence over the dashboard/admin regexes; the illustration,
  admin API and dashboard routes behave as intended.
- The ops session store uses hashed keys, an eight-hour TTL with sliding renewal, and
  revokes on logout.

## Authenticated production browser result

- Cloudflare Access and TOTP completed by the operator.
- Console shell and recorded asset responses loaded with no boot fallback.
- Orders rendered; the UI logout reached `/ops/login`.
- Re-login from the bare dashboard returned the Express 404; CHG-106 added the exact
  `/dashboard` → `/dashboard/` redirect and the failing URL then reloaded into
  `/dashboard/orders` with no error page.
- The direct network path from the operator computer intermittently stalled on IPv6 and
  sometimes IPv4; the pass used an SSH SOCKS tunnel to the production server. This is a
  client-network condition, not a production gate change.

## Residual risk

- The original intermittent startup latency is still not fully explained. The progress UI
  distinguishes slow from failed but does not reduce the vendor bundle size.
- A copied `bz_ops_session` remains valid until its TTL if the operator never logs out.
- F1 and F2 remain open as follow-up proxy improvements.
