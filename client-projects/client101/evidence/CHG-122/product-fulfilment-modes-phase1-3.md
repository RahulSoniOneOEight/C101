# CHG-122 — Product fulfilment modes & pickup address: Phase 1 + Phase 2 + Phase 3 + QC

Date: 2026-12-19 · Lane: E (production-bound) · Status: **Phase 1, Phase 2 and Phase 3
implemented, flow QC passed, deployed to production and verified on 2026-12-20** (commit
`f5aefb23`; `PICKUP_COVERAGE_MODE` remains the default `legacy` with an empty register).
Deployment record: `docs/implementation/production-release-f5aefb23-2026-12-20.md`.

Plan reviewed with ChatGPT Sol: `docs/implementation/product-fulfilment-modes-plan.md`.
Approved decisions: pickup address stays in the pickup-point register; pickup is available on both
B2B and B2C; street address stays private until after order; missing metadata defaults to `both`;
one update bundle.

## What changed

### Phase 1 — contract, catalogue, CSV, pickup-point writes

- **Product policy contract** — `metadata.buildkart_fulfilment`:
  `{ version: 1, mode: "both" | "delivery_only" | "pickup_only", pickup_point_by_seller: { seller_id: point_id } }`.
  Missing metadata defaults to `both`; malformed/unsupported records fail closed with a visible
  configuration error. Shared pure contract in `services/backend/packages/api/src/lib/product-fulfilment.ts`
  and `services/experience-api/src/catalogue/product-fulfilment.ts`.
- **Pickup register writes** — additive idempotent columns/unique index on `pickup_point`
  (`origin`, `idempotency_key`, `created_by`); new `PickupStore` methods for point lookup, seller
  listing, coverage listing and `createStudioPoint` (idempotent per seller+key, conflict on changed
  payload, never edits an existing shared point). Internal service endpoints:
  `GET/POST /v1/internal/pickup/points`, `POST /v1/internal/pickup/fulfilment-check` with operator
  or seller-scoped service authentication and ownership enforcement.
- **Product Studio (admin + vendor parity)** — `FulfilmentEditor` in both panels: mode selector,
  link existing seller point, or enter a new pickup address; legacy coverage notice; coverage mode
  display. New proxy routes `/admin/buildkart/pickup-points` and `/vendor/buildkart/pickup-points`.
  Server validation: seller ownership, active point checks, idempotent replacement point creation,
  readiness gate (`pickup_only` blocked in legacy mode or without a working point/coverage; `both`
  gaps are warnings only), old-client saves preserve existing metadata, Activity audit keeps
  before/after metadata.
- **Bulk import / master export** — added `fulfilment_mode`, `pickup_address_action`
  (`link`/`replace`/`clear`), `pickup_point_code`, and the pickup address block
  (`pickup_point_name`, `pickup_address_1/2`, `pickup_city`, `pickup_state`, `pickup_pincode`,
  `pickup_phone`, `pickup_hours`) to the import template/sample/help and master export. Blank keeps
  current values on update; `delivery_only` retains the assignment; `clear` returns to coverage
  resolution; exported address cells with a blank action are a no-op only when unchanged, otherwise
  rejected; repeated conflicting values on rows of one product/seller are rejected; approved-row
  subset replay and pickup-only preflight are preserved.
- **Order snapshot** — resolved pickup full address is stored privately as `pickup_private` on the
  correlation order snapshot (`completeCanonicalCart`); public `pickup` stays locality-only and
  `pickup_private` is removed from public cart metadata.

### Phase 2 — Experience API enforcement

- **Single evaluator** (`services/experience-api/src/catalogue/fulfilment-evaluator.ts`) used by:
  product public projection, `/v1/pickup/availability`, cart view, guest/auth quotes, mode switches,
  delivery-tier selection, COD, Razorpay start, guest checkout and pre-completion revalidation.
  Seller identity is taken from the authoritative offer behind each line.
- **Coverage rules** (`pickup/pin-resolution.ts`): legacy preserves unpinned legacy pickup while
  pins and `pickup_only` stay inactive; pilot accepts an active pin when coverage resolves to it or
  the pincode has no rule, blocks inactive/mixed/mismatched points; enforced requires active
  coverage and a matching pin.
- **B2C + B2B pickup** — removed the `pickup-shop-only` rejection, updated web quote/COD/Experience
  client proxies to forward B2B pickup, verified B2B pay-at-pickup COD placement and blocking of
  ineligible B2B delivery/pickup.
- **Cart/quote contract** — keeps `delivery_eligible` / `pickup_eligible` booleans and adds
  structured `fulfilment.delivery` / `fulfilment.pickup` status (`eligible` / `ineligible` /
  `requires_pincode`, stable reasons, messages, affected line ids) plus per-line policy summary.
  Pickup availability adds product fulfilment mode, `pickup_not_offered` for delivery-only, and
  product-pin source; public API never exposes street address or internal metadata.
- **Stale quote protection** — order completion revalidates eligibility and refreshes the pickup
  snapshot/address when the resolved point changed; ineligible carts return `409 fulfilment-changed`.
- **Pickup lifecycle** — B2C and B2B pay-at-pickup COD placement, private full-address order
  snapshot, seller queue → ready (6-digit OTP) → collect verified end to end.

Files (main): `lib/product-studio.ts`, `lib/product-import-fulfilment.ts`, `lib/product-bulk-update.ts`,
`lib/product-master-export.ts`, `lib/pickup-points.ts`, `api/admin/buildkart/product-import/route.ts`,
`api/admin|vendor/buildkart/pickup-points/route.ts`, admin/vendor `product-studio/studio-form.tsx` +
`fulfilment-editor.tsx`, admin import page, `experience-api/src/index.ts`,
`store/pickup-store.ts`, `catalogue/product-fulfilment.ts`, `catalogue/fulfilment-evaluator.ts`,
`pickup/pin-resolution.ts`, `pickup/readiness.ts`, plus web B2B pickup proxies.

### Phase 3 — Web + Flutter clients

- **Web Shop PDP (`ProductFulfilment`)** — renders only the permitted Delivery/Pickup tabs based on
  the product policy, defaults to the sole permitted mode, shows a `Delivery only` / `Pickup only`
  note, displays the resolved pickup point name/locality/hours (never street address), surfaces
  server reasons (`pickup_not_offered`, `no_coverage`, `pin_mismatch`, `coverage_disabled`, …),
  prompts for a pincode when needed, and fails closed on misconfiguration. Shop PDP passes offer
  SKU + seller + policy; Trade PDP now passes offer SKU + seller + policy instead of a bare card.
- **Web checkout** — cart quote mapping carries structured delivery/pickup eligibility and stable
  reasons; ineligible mode tabs are disabled with the server explanation; a pickup-only cart
  auto-switches from delivery to pickup with a visible notice; both-blocked carts explain the
  conflict and disable submit; pickup mode adds a required `Pickup pincode` field used by both the
  quote and pay-at-pickup COD placement; quote proxy returns the stable problem code; B2B pickup is
  no longer forced to delivery; summary/confirmation use the resolved point name/locality/hours.
- **Flutter domain** — `Product` parses product-level `fulfilment` policy (pickup-only,
  delivery-only, both, fail-closed misconfiguration); `Cart` parses structured fulfilment statuses,
  messages and affected lines and exposes `canDeliver` / `canPickup` / `pickupNeedsPincode`;
  `PickupDetails` accepts product-pin source; `PickupAvailability` parses `product_fulfilment` and
  `fulfilment_reason`.
- **Flutter PDP (`FulfilmentPromiseCard`)** — honours product policy (pickup-only defaults to
  pickup; disallowed mode disabled with mode note), resolves pickup point locality/hours via the
  availability provider with SKU + seller + buyer pincode, surfaces server unavailability reasons,
  and prompts to add a pincode when none is known.
- **Flutter checkout** — disables the ineligible mode with the server reason, auto-defaults
  pickup-only carts to pickup, adds a `Pickup pincode` entry with `Update point`, re-resolves
  pickup for the entered pincode before COD placement, and places pickup COD orders with the
  pickup point carried into the confirmation screen. Existing pickup/locality order detail views
  remain locality-only (private snapshot is never returned by the public API).
- **Older Flutter client compatibility** — additive response fields are ignored by old parsers;
  legacy carts/orders without fulfilment metadata remain usable for both modes; old checkout already
  surfaces server problem `detail` for blocked delivery/pickup; old pickup parsing maps the new
  `product` source to `legacy` without breaking point display. Existing 331 Flutter tests remain
  green.

## Verification evidence

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (packages/api) | **pass** |
| `bun test src/lib/__tests__` (packages/api) | **155 pass, 0 fail** (528 expects, 14 files; new fulfilment suite included) |
| `bunx tsc --noEmit` (experience-api) | **pass** |
| `bun test` (experience-api) | **252 pass, 0 fail** (1586 expects, 40 files; new evaluator/pin/readiness/contract suites included) |
| `bunx tsc --noEmit -p tsconfig.app.json` (admin) | **pass** |
| `bun test tests` (admin) | **25 pass, 0 fail** (65 expects, 4 files) |
| `bun run build` (admin) | **pass** — `mercur-admin-DhusA3r4.js` (8,519,270 bytes) |
| `bunx tsc --noEmit -p tsconfig.app.json` (vendor) | **pass** |
| `bun run build` (vendor) | **pass** — `mercur-vendor-JT7AJ70V.js` (7,673,870 bytes) |
| `bunx tsc --noEmit` (apps/web) | **pass** |
| `node --test tests` (apps/web) | **8 pass, 0 fail** (including 3 new fulfilment tests) |
| `bun run build` (apps/web) | **pass** (`next build`) |
| `flutter analyze lib test` (apps/prototype_app) | **pass** — 0 issues |
| `flutter test` (apps/prototype_app) | **348 pass, 0 fail** (17 new fulfilment-mode tests added; existing 331 remain green) |
| `flutter build web --release` (apps/prototype_app) | **pass** (`build/web`) |

### Web browser flow QC (production web build + realistic mock Experience API)

Playwright (headless Chromium) against the production web build served by `next start` and a
local mock Experience API carrying the new product/cart/fulfilment contract. **55 passed, 0 failed**;
0 page errors; screenshots reviewed (web checkout pickup-only, mobile 390px PDP pickup-only,
pickup order confirmation).

Verified end to end:
- Shop PDP pickup-only: only Pickup tab, default pickup mode, resolved point name/locality/hours,
  no street/private snapshot leakage. Shop PDP delivery-only: only Delivery tab, serviceability.
  Shop PDP both: both tabs, live pickup/delivery switch.
- Pickup-only checkout (guest): delivery tab disabled with server reason, auto-selected pickup,
  switch notice, pickup point summary + pincode field, place pickup order → confirmation shows
  point/locality/hours, `pay at pickup`, reference; COD request carried `fulfilment=pickup`,
  `postalCode=301019`, correct email.
- Delivery-only checkout (guest): pickup tab disabled with server reason, delivery COD order
  placed → confirmation shows pay on delivery; COD request carried `fulfilment=delivery`, address.
- Trade PDP (B2B session): renders trade pricing + pickup-only policy (only Pickup tab, point
  shown) and both-mode policy (Delivery + Pickup tabs).
- Mobile 390px PDP pickup-only: no horizontal overflow; 0 page errors.

### Disposable real API/DB QC (production untouched)

Environment: temporary Postgres 15 + Redis 7 containers on the remote host (separate from
production), fresh `qc_medusa` / `qc_experience` databases, seeded Medusa catalogue, local Medusa
API running branch source against the temp DB, local Experience API running branch source. No
production DB or production container was written to; temp containers, tunnel and temp scripts were
removed afterwards.

| Suite | Result |
|---|---|
| Phase 1 real API/DB (admin Studio contract, idempotent point creation/retry/conflict, link/replace/clear, pickup-only gating in pilot, internal register auth/ownership, CSV validate/apply, master export + round-trip, conflict rows, approved subset, public metadata sanitization) | **101 passed, 1 failed** — the single failure was a QC-script assertion comparing `typeof metadata` to `"object"` instead of `true`; corrected assertion verified separately (public detail returns metadata object with `buildkart_fulfilment` stripped) |
| Vendor Studio real API/DB (own point/list, own address replacement, other-seller point/address rejection 403, old-client preservation) | **16 passed, 0 failed** |
| Phase 2 pilot — real API/DB (modes, availability, quotes, mixed carts, multi-seller, pin mismatch/inactive, stale quote 409, mode switch block, guest prepaid block, B2C COD pickup + lifecycle queue→ready→OTP→collect, B2B COD pickup, order snapshot public/private, B2B blocks) | **84 passed, 1 failed** — the failure was a QC-script omission (`address1`/`city` missing in the B2B delivery request → `invalid-customer-details`); re-verified with complete delivery fields: **400 `delivery-not-eligible`** |
| Coverage mode `enforced` (real API/DB: active vs mismatched/uncovered pin, no coverage refusal, readiness blockers on Studio load/save, pickup-only new address/link gating) | **18 passed, 0 failed** |
| Coverage mode `legacy` (real API/DB: unpinned both keeps legacy pickup; delivery_only `pickup_not_offered`; pickup_only and pinned products unavailable; pickup-only Studio save blocked; delivery blocked for pickup-only) | **14 passed, 0 failed** |

Total real HTTP/DB checks executed: **235** (233 passed; 2 QC-script defects re-verified separately;
no product defect found). Stack and temp files removed after QC.

## Production deployment (2026-12-20)

- Authorized by the human requester ("can update and make live"); deployed as the one combined
  bundle with CHG-121 and CHG-123 at commit `f5aefb23`.
- Images: Medusa + worker `bazarbee-prod-medusa:f5aefb23-fulfil`, Experience API + workers
  `bazarbee-prod-experience-api:f5aefb23-fulfil`, Web `bazarbee-prod-web:f5aefb23-fulfil`, Flutter
  web artifact `flutter-f5aefb23-20261220T074547Z`.
- DB backups `buildkart-before-fulfil-20261220T075231Z.dump` and
  `buildkart_experience-before-fulfil-20261220T075231Z.dump`; `.env` backup
  `.env.bak-fulfil-20261220T075231Z`; pin guard OK for all image tags.
- Experience API startup applied the additive `pickup_point` columns `origin`, `idempotency_key`,
  `created_by` and index `pickup_point_studio_idem_uidx`. `pickup_point` / `pickup_coverage` remain
  empty; default `legacy` coverage mode keeps restrictive `pickup_only` publication disabled.
- Live checks: `/v1/products` and `/v1/products/<id>` return
  `fulfilment: {mode: "both", allows_delivery: true, allows_pickup: true, configuration_error: null}`
  with no internal `buildkart_fulfilment` metadata; web PDP renders the fulfilment tabs
  (`data-testid="product-fulfilment"`); new admin/vendor pickup-points routes respond 401
  unauthenticated; Flutter `version.json` and served `main.dart.js` match the new build.
- Full record: `docs/implementation/production-release-f5aefb23-2026-12-20.md`.

## Remaining after production deployment

- Seeding the live seller's pickup point(s)/coverage and deliberately raising
  `PICKUP_COVERAGE_MODE` to `pilot`/`enforced` remain business-input work; publishing `pickup_only`
  or pinned pickup products stays blocked while the mode is `legacy`.
- Rollback uses `.env.bak-fulfil-20261220T075231Z` and the previous image tags; freeze any future
  restrictive products before reverting to a server that would treat them as legacy `both`.
- Flutter Android APK was not rebuilt or redistributed in this pass (Flutter web was updated).
- Browser click-through behind Cloudflare Access (ops/seller login) was not automated; bundles,
  routes, host routing and public storefront/API/Flutter hosts were verified live.
- Admin/vendor Product Studio Fulfilment editor had typecheck + production builds green; its visual
  browser/Playwright review was not repeated in this pass (the Phase 3 web browser QC covered the
  customer/trade storefront flows).
