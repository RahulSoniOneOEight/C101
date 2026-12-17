# Console speed — nginx gzip and immutable asset cache — 18 Dec 2026

Status: **deployed to production 2026-12-18** (proxy config only; no image rebuild)
Fixes: plan items #1 (gzip), #2 (hashed-asset cache), #6 (per-route p95 script)
Files: `services/hosted/nginx.conf.template`, `services/hosted/console-p95.py`

## Problem (measured from production proxy logs, 24 h)

| Route | Before |
|---|---|
| `/dashboard/assets/index-*.js` (6.33 MB) | avg 1.07 s, p95 1.87 s, max 2.14 s; `no-store`, uncompressed, upstream only 25–82 ms |
| `/seller/assets/index-*.js` (7.21 MB) | same `no-store` + no gzip; seller portal worse |
| nginx `gzip` | not configured anywhere — JS, CSS and JSON all left uncompressed |
| HTML shells (`/dashboard/`, `/ops/staff`) | 0.01–0.05 s — already fast |

All 361 admin and 316 vendor `assets/` files are content-hashed by Vite (verified 0
non-hashed names), so a URL never changes bytes.

## Change

1. `http {}` block: `gzip on; gzip_vary on; gzip_proxied any; gzip_comp_level 5;
   gzip_min_length 1024; gzip_types …` (`gzip_proxied any` is required because requests
   arrive through Cloudflare with a `Via` header).
2. `/dashboard/assets` and `/seller/assets` now share one location:
   - `Cache-Control: private, max-age=31536000, immutable` for `200/206/304` **only when
     the upstream Content-Type is an asset type** (JS/CSS/font/image/JSON).
   - `no-store` for everything else — a missing asset is answered by Mercur's SPA fallback
     with `200 text/html`; that must not be cached.
   - `If-None-Match` / `If-Modified-Since` are passed through again so conditional
     requests can 304; upstream `Cache-Control: public, max-age=0` is hidden.
   - `X-Content-Type-Options: nosniff` kept.
3. HTML shells keep `no-store` (gated `/dashboard`, `/seller`, `/ops/staff` blocks
   unchanged), so a new release always loads new hashed asset URLs.
4. `services/hosted/console-p95.py` — p50/p95/max per method+normalised route from the
   nginx JSON log (`docker logs … | python3 console-p95.py`).

### Implementation notes

- `$content_type` is empty when `add_header` evaluates; the cache map keys on
  `$upstream_http_content_type` instead (confirmed with `X-Dbg` header: `200||0|no-store`
  before the swap).
- The deployed template is the live template **plus** these edits. The repo template
  already carries an unrelated, undeployed login-routing change (CHG-119, `bz_login_entry`);
  it was deliberately not shipped in this bundle.

## Verification (inside the proxy container, `Host: ops.gobazarbee.com` + edge header)

| Probe | Result |
|---|---|
| `/dashboard/assets/index-Ddlb69pM.js` with `Accept-Encoding: gzip` | `200`, `Content-Encoding: gzip`, `body_bytes = 1,498,677` (was 6,332,313 — **76% smaller**), `Cache-Control: private, max-age=31536000, immutable`, `Vary: Accept-Encoding` |
| same asset, no `Accept-Encoding` | `200`, `6,332,313` bytes, immutable header |
| `/seller/assets/index-CbSe44Mh.js` with gzip | `200`, gzip, `1,795,076` bytes (was 7,211,853) |
| `/dashboard/assets/missing-12345678.js` (SPA fallback) | `200 text/html`, `Cache-Control: no-store` — not cached |
| `/ops/staff` (no session) | `401`, `Cache-Control: no-store` |
| `/dashboard/` (no session) | `302 /ops/sso?next=/dashboard/`, `no-store` |
| nginx `-t` | syntax ok |
| Public surfaces after restart | `api.gobazarbee.com/health` 200 ok, `gobazarbee.com` 200, `ops.gobazarbee.com/ops/login` 302 Access |

## Deploy / rollback

- Host template backup (pre-change): `/opt/bazarbee-production/nginx.conf.template.bak-speed-20261217T183813Z`
  (subsequent re-runs made further `.bak-speed-*` copies; any pre-change one restores the original).
- Rollback: `cp nginx.conf.template.bak-speed-<first> nginx.conf.template && docker restart bazarbee-production-proxy-1`.

## Still open from the speed plan

- **#5** Cloudflare edge cache rule for `/dashboard/assets/*`, `/seller/assets/*` — not
  needed for the browser win (immutable + gzip already fixes repeat loads); the project
  Access token is Access-scoped, so this needs a token with Cache Rules permission.
- **#3** `POST /ops/staff` blocking on third-party calls (avg 2.16 s) — Bundle 2.
- **#4** code-splitting the 6.33 MB / 7.21 MB monoliths — Bundle 4.
