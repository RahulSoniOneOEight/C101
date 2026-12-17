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

## Follow-up (same day, later bundles)

- **#5 done** — Cloudflare cache rule created (`http_request_cache_settings`
  ruleset `8a6dfd0064a74e3d81373a7b82ac232a`): `ops.gobazarbee.com`, GET,
  `/dashboard/assets/*` or `/seller/assets/*`, asset file extensions,
  `set_cache_settings` with 1-year edge TTL and `browser_ttl: respect_origin`.
  (The free plan rejects the `matches` regex operator, so the rule uses
  `starts_with` / `ends_with`; a missing asset's SPA HTML fallback under an
  asset path would be edge-cached, which is harmless because HTML stays
  no-store at the browser and hashed URLs never disappear under a live shell.)
- **#3 done** — `POST /v1/ops/staff` and the console invite run Cloudflare sync,
  Mercur invite and the setup email in parallel (API `d3a95ea5-ops2`).
- **#4 partial** — custom page routes are lazily loaded and the vendor panel
  splits its vendor chunks (Medusa `d3a95ea5-ops`): admin entry 6.33 → 6.00 MB,
  vendor entry 7.21 → 5.99 MB, plus per-page chunks. The remaining ~6 MB is the
  upstream prebuilt `@mercurjs/admin|vendor` single chunk, which cannot be
  split from this repo. See `docs/implementation/ops-fixes-delivery-2026-12-18.md`.
