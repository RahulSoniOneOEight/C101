# QC — single-seller consolidation, seller portal host, ops fixes — 18 Dec 2026

Scope: live production flow tests (read-only + guest quotes) and adversarial review of the
changes from commits `81e8843f`…`356e0ba9`. ChatGPT was requested for an independent QC but no
ChatGPT connector exists in the session; a paste-ready prompt is at the bottom.

## Live flow tests (production)

| Check | Result |
|---|---|
| Seller directory (`GET /admin/sellers`, admin API) | `200`, **1 seller**: `Kshitij Jain / kshitij-jain / open` |
| Public catalogue `GET /v1/products?limit=50` | 50/50 products `best_price.seller_name = Kshitij Jain` |
| Product detail `GET /v1/products/prod_01M98KMTSXQRHVQWM5Y9YCVN55` | `200`, 1 variant, title present |
| Web PDP `https://gobazarbee.com/products/prod_01M98KMTSXQRHVQWM5Y9YCVN55` | 55,109 bytes, **“Kshitij Jain” ×11**, 0 legacy seller names |
| Web home `https://gobazarbee.com/` | 113,825 bytes, “Kshitij Jain” ×48, 0 legacy names |
| Guest quote delivery (offer `offer_01M98KMV3F2GCK05WF4P314DWE`, pincode 302001) | `200`: item 11000 + shipping 9900 = **20350**, `Standard Delivery` applied (`so_01M81RWGYZEHRBK2T4AZSJ7E6X`), seller `Kshitij Jain`, `seller_count: 1`, `pickup_eligible: true` |
| Guest quote delivery (pincode 327001) | `200`: total 20350, shipping 9900 |
| Guest quote pickup (pincode 302001) | `200`: `fulfilment_mode: pickup`, `mode: legacy`, `seller_name: Kshitij Jain`, Banswara / 327001 / 10:00-19:00 legacy point (expected: `PICKUP_COVERAGE_MODE` unset) |
| `GET /v1/pickup/availability?sku=EPCOS-2-5-MFD&pincode=327001` | `200`: `{available:false, mode:"legacy", reason:"coverage_disabled"}` — Phase B route is live but inert |
| Admin `GET /admin/orders?limit=5` | `200`, 3 orders: #21 canceled, #19 completed, #18 completed |
| Admin `GET /admin/order-groups?limit=3` | `200`, 3 order groups (`seller_count:1`) |
| Admin `GET /admin/products?limit=3` | `200`, 3 published products |
| Admin `GET /admin/sellers/{id}/members/invites` | `200`, pending invite `meminv_ca92cb96…` for `vagad.jain@gmail.com`, role `role_seller_administration`, accepted=false |
| Admin `GET /admin/invites` | `200` (admin invite list reachable) |
| Public hosts | `seller.gobazarbee.com/seller/` → 302 Cloudflare Access (seller app); `api/health` 200; `ops/ops/login` 302; `gobazarbee.com` 200 |
| Proxy probes (earlier in session, unchanged) | seller `/seller/` 200, entry JS gzip ~1.48 MB + immutable; seller `/dashboard/` 404; ops `/seller/` 302 → seller host; ops `/vendor/*` 404; ops `/dashboard/` 302 → `/ops/sso` |

## Data integrity (production `buildkart`)

- 1 seller; 102 active products; 102 active offers; **0 products without an active offer**.
- Seller-reference sweep across all 24 tables with `seller_id`: **0** rows point at a non-target
  seller.
- Active offers all on target; 3 active shipping options linked (Standard, Express, Pickup).
- 4 `@mercur.dev` members deactivated + soft-deleted; local pending invite is the new
  `vagad.jain@gmail.com` owner invite; pickup tables empty (0 rows); `PICKUP_COVERAGE_MODE` unset
  (legacy); 7 active ops staff.

## Review findings

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | **Dockerfile regression risk**: the vendor build line passed `MERCUR_BACKEND_URL="$MERCUR_VENDOR_BACKEND_URL"` directly; a future Medusa build omitting the new `--build-arg MERCUR_VENDOR_BACKEND_URL` would bake an **empty** backend origin into the seller panel (worse than before). | **Fixed** — `TARGET="${MERCUR_VENDOR_BACKEND_URL:-$MERCUR_BACKEND_URL}"` fallback (commit follows); current live image already built with the correct seller host |
| 2 | Low | Live nginx template is the previous template + speed + portal edits; the repo template also carries another session's undeployed CHG-119 (`bz_login_entry` SSO routing for `/dashboard/login`). Next nginx deploy from repo will activate it. | Open, informational |
| 3 | Low | Orphaned config after the seller merge: 4 `service_zone` rows (3 unused), 9 soft-deleted `shipping_option`, 12 `shipping_option_type` rows (9 unused). No functional effect. | Open, optional cleanup |
| 4 | Low (unverified) | Deactivated `@mercur.dev` members were soft-deleted; their auth-identity rows were not inspected. Login should fail on a deleted member, but this was not exercised (no passwords). | Residual risk |
| 5 | Info | `/ops/start`, `/ops/invite`, second-approval and alert paths are covered by unit tests and unauthenticated probes only (no real TOTP session available to the agent). | Residual |
| 6 | Info | Phase B pickup code is now live inside API `d3a95ea5-ops2` (availability route responds), but `PICKUP_COVERAGE_MODE` is unset → legacy; pilot CSV not uploaded; tables empty. | Expected state |
| 7 | Info | Web `/products` listing SSR HTML contains no seller name (cards are not seller-labelled there); home and PDP do. Not a regression. | Observation |

Code checks re-run after the Dockerfile fix: `bunx tsc --noEmit` clean, `bun test` **83 pass,
0 fail**, `ops-staff-policy-test.ts` PASS.

## ChatGPT QC prompt (paste as-is)

> You are reviewing a production change for a multi-vendor marketplace (Medusa/Mercur backend,
> Next.js storefront, Flutter app, nginx proxy, Cloudflare Access/Tunnel). Change set: (1) four
> placeholder sellers were merged into one real seller — all product_seller links, 1894 offers,
> 1939 inventory links, orders, stock locations, delivery rate, customer links moved to seller
> sel_01M9TKP2ZHYQFVF1S7STP7DB28 (Kshitij Jain, vagad.jain@gmail.com); kept only its Standard,
> Express, Pickup shipping options and soft-deleted the other 9; deleted 4 old seller rows and
> deactivated 4 @mercur.dev member accounts. (2) Seller portal moved from ops.gobazarbee.com/seller
> (staff-only Cloudflare Access group) to seller.gobazarbee.com with a new Access app allowing
> group BazarBee Sellers = [vagad.jain@gmail.com]; the vendor panel is built with its own backend
> URL (seller.gobazarbee.com) while the admin panel keeps ops.gobazarbee.com. (3) Ops console
> hardening: super_admin grants/removals need a second super_admin approval; bootstrap script
> refuses when an active super_admin exists unless --force --reason; near-duplicate email warning
> (edit distance 1, adjacent transposition, Gmail dots); privilege alert emails; onboarding single
> entry /ops/start state machine; nginx gzip + 1-year immutable cache for hashed assets, HTML
> no-store; Cloudflare cache rule for /dashboard/assets and /seller/assets. Review for: data
> integrity after the seller merge (orphans, FKs, unique constraints, historical orders), Access
> isolation between staff and sellers on separate hosts, CSRF/session/cookie boundary issues,
> approval policy bypasses (HTML vs JSON routes, approvals path), cache poisoning of the SPA HTML
> fallback, and anything else that could break checkout or seller login. Give a prioritised list
> of concrete defects with suggested fixes.
