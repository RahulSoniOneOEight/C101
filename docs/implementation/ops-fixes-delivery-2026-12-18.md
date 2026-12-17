# Ops onboarding + console speed — fix delivery — 18 Dec 2026

Status: **15 of 16 fully implemented and deployed; 1 partial (#4, upstream limit).**
Items 7, 8, 9 were completed later on 18 Dec once the owner named the single real seller
(`vagad.jain@gmail.com`, Kshitij Jain) — see `single-seller-consolidation-2026-12-18.md`.

Branch: `feat/product-media-upload` — commits `81e8843f`, `4bd9ea20`, `bbc82e56`, `d3a95ea5`.

## Production state after this bundle

| Surface | Image / config |
|---|---|
| Experience API + event workers | `bazarbee-prod-experience-api:d3a95ea5-ops2` |
| Medusa API + worker | `bazarbee-prod-medusa:d3a95ea5-ops` |
| Proxy nginx template | `/opt/bazarbee-production/nginx.conf.template` (pre-change backup `.bak-speed-20261217T183813Z`) |
| Cloudflare | Access group edits from earlier; new cache ruleset `8a6dfd0064a74e3d81373a7b82ac232a` |
| Env backups | `.env.bak-ops-20261217T184239Z`, `.env.bak-ops2-20261217T184658Z`, `.env.bak-medusa-20261217T185313Z` |

## Fix ledger

| # | Fix | Status | Evidence |
|---|---|---|---|
| 1 | nginx gzip | **done** | `gzip on; gzip_proxied any; …` in template; admin bundle `6,332,313 → 1,498,677` bytes, seller `7,211,853 → 1,795,076` bytes, `Content-Encoding: gzip`, `Vary: Accept-Encoding` |
| 2 | immutable hashed-asset cache | **done** | `/dashboard/assets/index-*.js` → `Cache-Control: private, max-age=31536000, immutable`; SPA HTML fallback for a missing asset → `no-store`; `/ops/staff` and `/dashboard/` shells → `no-store` |
| 3 | invite side effects in parallel | **done** | `Promise.all([syncOpsStaff, createMercurInvite, sendStaffInviteEmail])` in console invite and `POST /v1/ops/staff`; deployed in `d3a95ea5-ops2` |
| 4 | code-split dashboard/vendor | **partial (upstream limit) + stable Mercur chunk (18 Dec)** | Vite plugin lazily loads custom `routes/**/page.tsx`; vendor panel got the admin vendor-chunk split. 18 Dec `673da5f4`: prebuilt `@mercurjs/admin` / `@mercurjs/vendor` isolated into `mercur-admin-*.js` (7705 KB) / `mercur-vendor-*.js` (7347 KB) so app-only releases keep the same hash and reuse the immutable cache; app entries now 6.5 KB / 2.6 KB. Route-level splitting inside the prebuilt chunk still needs upstream Mercur |
| 5 | Cloudflare edge cache rule | **done** | ruleset `http_request_cache_settings` `8a6dfd0064a74e3d81373a7b82ac232a`: host `ops.gobazarbee.com`, GET, `/dashboard/assets/*` or `/seller/assets/*`, asset extensions → `set_cache_settings`, edge TTL 1 year, browser TTL respect-origin (`matches` regex rejected on free plan → `starts_with`/`ends_with`) |
| 6 | per-route p95 script | **done** | `services/hosted/console-p95.py` committed; usage in `console-speed-nginx-gzip-cache-2026-12-18.md` |
| 7 | seller portal own host | **done (18 Dec)** | `seller.gobazarbee.com` live: DNS CNAME + tunnel ingress + Access app `5e43b5b9-5764-43da-9998-8510192d6af9` (policy `BazarBee Sellers`) + nginx server block; ops host `/seller/*` → 302 to seller host, `/vendor/*` → 404; vendor panel built with its own backend origin (`MERCUR_VENDOR_BACKEND_URL`), Medusa `4dc23c83-seller`; verified in build: vendor entry has seller host only, admin entry ops host only |
| 8 | mailable seller emails + Access↔member reconciliation | **done (18 Dec)** | one real seller: `vagad.jain@gmail.com`; `BazarBee Sellers` group reduced from 5 `@buildkart.test` placeholders to that one address; four `@mercur.dev` placeholder members deactivated; all products/offers/inventory/orders moved to seller `sel_01M9TKP2ZHYQFVF1S7STP7DB28` (`kshitij-jain` / **Kshitij Jain**), other 4 sellers deleted |
| 9 | repair ArihantTraders | **done (18 Dec)** | ArihantTraders row *became* the single real seller (renamed Kshitij Jain); pending placeholder invite `arihantstore@mercur.dev` soft-deleted; new owner invite `meminv_ca92cb96-6975-4032-9866-ced829d9b1d7` for `vagad.jain@gmail.com` (expires 2026-12-24) and setup email sent via Resend |
| 10 | second approval for `super_admin` changes | **done** | `needsSecondApproval`: `create` with `super_admin` and `roles` touching `super_admin` → true; others false. Approvals apply path emails/alerts in parallel. `bun run src/scripts/ops-staff-policy-test.ts` passes; deployed `d3a95ea5-ops2` |
| 11 | bootstrap guard | **done** | `ops-staff-bootstrap.ts` refuses when an active super_admin exists; `--force` needs `--reason`; verified in container: `REFUSE: 7 active super_admin already exist…`, `--force requires --reason…` |
| 12 | `/ops/invite` state-aware | **done** | unenrolled staff → `/ops/enroll?next=/ops/invite`; `disabled`/unknown → 403; deployed `d3a95ea5-ops2` |
| 13 | `/ops/start` single entry + email link | **done** | new GET route state machine (Access → staff row → enrolment → TOTP session → pending Mercur invite or `/dashboard/`); invite email now links `…/ops/start`; in-container probe: 401 "Access required" without identity, `/ops/invite` 303 → `/ops/login?next=/ops/invite` |
| 14 | clean up lookalike grant | **done** | canonical = `anubhavdangra11@gmail.com` (active, enrolled — the account actually used, see runbook record); lookalike `anubhavdangara11@gmail.com` is `disabled`; removed from `BazarBee Staff` (7 members, no lookalike); both pending Mercur invites for it revoked (`invite_01M9TV1WK8SDG8DEAM4CSVEA3D`, `invite_01M9TTZR5CDSB3XXBZ9SPT0ZT7`), verified `0` pending left |
| 15 | email normalisation + near-duplicate warning | **done** | JSON staff routes lowercase emails; `nearDuplicateStaffEmails`/`nearDuplicateWarning` (edit distance ≤ 1 incl. transposition, Gmail dots equal) surfaced in HTML + JSON invite; 5 new unit tests (`src/auth/ops-staff.test.ts`), `bun test` 83 pass |
| 16 | privilege-change alert email | **done** | `alertPrivilegeChange` → `OPS_ALERT_EMAIL` (default `gobazarbee@gmail.com`) on super_admin invite, role change, disable/enable, TOTP reset (HTML + JSON + approvals paths) |

## Verification summary

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (experience-api) | pass |
| `bun test` | 83 pass, 0 fail, 298 assertions |
| `bun run src/scripts/ops-staff-policy-test.ts` | PASS (second-approval + lockout rail) |
| API health / event workers | 200 ok / `[event-workers] ready on :9030` |
| Public surfaces | `api.gobazarbee.com/health` 200, `gobazarbee.com` 200, `ops.gobazarbee.com/ops/login` 302 Access |
| Medusa containers | API healthy, worker up on `d3a95ea5-ops`; `/dashboard/` 200, `/seller/` 200 in-container; no error logs |

Not verified: real browser session walk-through of `/ops/start` (needs Cloudflare Access + TOTP),
live timing of an invite after the parallel change (no invite sent during the window), and the
privilege alert email delivery (code path only).

## Rollback

- API: restore `.env.bak-ops2-20261217T184658Z` (or the earlier `.env.bak-ops-…`) and
  `docker compose … up -d experience-api event-workers`.
- Medusa: restore `.env.bak-medusa-20261217T185313Z` and `up -d medusa-api medusa-worker`.
- Proxy: `cp nginx.conf.template.bak-speed-20261217T183813Z nginx.conf.template && docker restart bazarbee-production-proxy-1`.
- Cloudflare cache rule: delete ruleset `8a6dfd0064a74e3d81337a7b82ac232a` (or PUT empty rules).

## Originally blocked items (7, 8, 9) — resolved 18 Dec

The owner named the single real seller (`vagad.jain@gmail.com`, Kshitij Jain) and asked to map all
products to them and remove the other sellers. All three items were then completed the same day;
the full record (migration counts, backups, Cloudflare changes, image tags, invite id) is in
`docs/implementation/single-seller-consolidation-2026-12-18.md`.
