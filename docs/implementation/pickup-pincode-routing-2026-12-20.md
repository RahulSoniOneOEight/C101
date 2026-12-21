# Pickup pincode routing — default address + buyer-pincode routing layer — 20 Dec 2026

Status: **deployed and verified live (CHG-124).** Commit
`b05293a56b54c1477471283288db3c78301e5bdb` (branch `feat/product-media-upload`; includes
`e4132d90`) shipped as `bazarbee-prod-medusa:b05293a5-pickuprouting` and
`bazarbee-prod-experience-api:b05293a5-pickuprouting`. On 2026-12-21 coverage was seeded from the
operator workbook `Grouped_District_PIN_Codes.xlsx` and then restricted to those pincodes:
production coverage mode is now **`enforced`**, register is 2 pickup points / **3,336 coverage
rows** (seller-wide pincode routes for the 3,336 workbook pincodes only; no defaults) / 2 routing
batches (seed merge `pcb_4bbe5e89…`, restriction replace `pcb_9cf932f4…`). Pickup is offered only
for those pincodes; delivery is unaffected. Details:
`docs/implementation/pickup-routing-seeded-2026-12-21.md` and
`docs/implementation/pickup-routing-serviceable-2026-12-21.md`.

Extends CHG-122 (product fulfilment modes) with a companion **Pickup pincode routing CSV** for the
bulk import page, seller-scoped point reuse, buyer-pincode coverage routing, resolver precedence
and Studio visibility.

## Behaviour

### 1. Pickup points stay seller-scoped

- Same seller + same normalised location (address, city, state, pickup PIN — name/phone/hours
  ignored) → reuse the active seller-scoped pickup point.
- Otherwise create a new active seller-scoped point (`origin=studio`).
- Inactive points are never reused or reactivated; a new point is created instead.

### 2. Product CSV pickup address = SKU default fallback

Existing product CSV columns are unchanged. When a SKU × seller has pincode routing, the product
row pickup address is converted on Apply into a coverage default row
`(seller, sku, customer_pincode = NULL) -> default point`, and the product's single
`pickup_point_by_seller[seller]` pin is cleared (never set for that SKU/seller). An explicit
routing default row (blank `pickup_service_pincodes`) takes precedence over the product-row
address when both exist; if they differ, Validate rejects the conflict.

### 3. Pickup pincode routing CSV (companion CSV in the bulk import page)

Second optional CSV on **Import products** with columns:

| Column | Meaning |
|---|---|
| `seller` | Seller name, handle or id |
| `variant_sku` | SKU; blank = seller-level route/default for all SKUs |
| `pickup_service_pincodes` | Buyer/delivery pincodes served by this pickup address. Comma or pipe separated; ranges like `302001-302020`; max 500 pincodes per row; blank = default fallback route |
| `pickup_point_name` | Pickup location name |
| `pickup_address_1` | Required |
| `pickup_address_2` | Optional |
| `pickup_city` | Required |
| `pickup_state` | Required Indian state/UT (canonicalised) |
| `pickup_pincode` | Pickup location's own six-digit PIN (kept separate from `pickup_service_pincodes`) |
| `pickup_phone` | Optional |
| `pickup_hours` | Optional (defaults to `10:00-19:00`) |
| `active` | Optional `yes`/`no`, `true`/`false`, `1`/`0` (blank = active) |

Ranges are expanded to individual six-digit pincodes during Validate/Apply. Upload mode is
`merge` (default, upsert listed rows) or `replace` (replace all `pickup_coverage` rows for the
sellers present in the uploaded rows; scope is derived server-side from the entries).

### 4. Coverage storage and resolver precedence

Rows are stored in the existing `pickup_coverage` table:
`(seller, SKU, 302001) -> Jaipur point`, `(seller, SKU, NULL) -> SKU default`,
`(seller, NULL, 302001) -> seller pincode default`, `(seller, NULL, NULL) -> seller default`.

`resolveForCart` precedence per cart line:

1. SKU + buyer pincode (explicit route)
2. seller + buyer pincode (seller pincode default)
3. SKU default (`sku` set, `customer_pincode` NULL)
4. seller default (`sku` NULL, `customer_pincode` NULL)
5. Product pin, only for SKUs that have no SKU-specific pincode routing rows

The first existing row wins even when inactive, so an explicit inactive route blocks fallback.
A product pin is ignored for SKUs that have SKU-specific coverage rows (even if stale metadata
still carries a pin); other SKUs keep the existing pin behaviour (including pin mismatch checks
against seller-level coverage). Multi-line carts keep the existing `mixed_points` behaviour when
lines resolve to different points.

### 5. Validation at Validate (before any write)

Rejects the routing file for:

- unknown seller, or `variant_sku` that does not exist / does not belong to that seller (SKUs
  created by the product CSV in the same upload are accepted as known seller SKUs);
- invalid service pincodes, reversed/oversized ranges (> 500 pincodes), or more than 500 pincodes
  in one row;
- missing/invalid pickup address fields (same rules as the product CSV pickup address);
- the same seller + SKU or seller-wide scope + pincode mapped to two different addresses;
- more than one blank `pickup_service_pincodes` default for the same seller + SKU with different
  addresses (ambiguous default);
- a routing default that conflicts with the product row pickup address for the same seller + SKU.

Apply rejects the whole import (422) before writing anything if routing validation has errors.
The routing template/example rows validate cleanly together (covered by a unit test).

### 6. Transactional Apply and compensating rollback

For an apply with routing rows:

1. Catalogue preflight reads complete first (catalogue row load, handle ownership, B2B config).
2. `POST /v1/internal/pickup/coverage/bulk` on the Experience API (operator internal endpoint)
   runs one Postgres transaction: reuse/create seller-scoped points by normalised location,
   snapshot existing seller coverage into `pickup_coverage_history`, replace/upsert
   `pickup_coverage` rows, and record a `pickup_upload_batch` with `kind=pickup_routing`.
3. Product rows are then processed with routing-active semantics: affected SKUs never set a single
   pin; mode changes still apply; pickup-only readiness runs against the already-written coverage
   (skipped at Validate because the register is not written until Apply).
4. If a product CSV was supplied and **no** product row reached `created`/`updated`, the routing
   batch is rolled back through the new operator-only `POST /v1/internal/pickup/coverage/rollback`
   before any product pin is cleared, and the response reports a warning with `applied: null`.
5. Otherwise remaining single pins on existing products in routed scopes (SKU-specific scopes and
   all products of a seller with seller-wide routing rows) are converted into SKU default
   coverage rows when no default exists and cleared from product metadata afterwards; the
   response reports `pins_cleared`.

The existing ops pickup-batch rollback and the new internal rollback restore the coverage
snapshot for a committed batch. Combine this with the per-row failure semantics of the bulk
import: successful product rows stay applied, failed rows are reported per row.

### 7. Master export and Product Studio UI

- **Product master CSV stays one row per SKU × seller** — no duplication per pincode.
- New companion **Pickup pincode routing master CSV** (`GET /admin/buildkart/pickup-routing-export`)
  groups `pickup_coverage` into the same routing columns; default rows export with blank
  `pickup_service_pincodes`, pincode routes are compressed to ranges and split at 500 per row.
- **Product Studio (admin + vendor)**: Fulfilment editor shows a per-seller/SKU **Pickup pincode
  routing** table (SKU, service pincodes, pickup point, status) when coverage rows exist for the
  product's SKUs (or a seller-level route), explains that the single point pin is not used, hides
  the single-point controls, and saves clear stale single pins automatically. Saving a new single
  pickup address for a routed seller is rejected with guidance to edit the routing CSV. Vendor
  reads of the pickup register now pass the seller-scope header (own seller only) instead of
  operator auth.
- **Import products page**: routing template/example/routing-master download buttons, optional
  routing CSV upload with merge/replace selector, preview table, validate status, routing results
  table and apply summary.

## Files changed

- Experience API: `src/store/pickup-store.ts` (`resolveForCart` precedence, `routedSkusForSeller`,
  `listCoverageWithPoints`, `bulkUpsertRouting` entry-derived scope), `src/pickup/coverage-precedence.ts`
  (+ test), `src/pickup/coverage-mode.ts`, `src/pickup/pin-resolution.ts`,
  `src/catalogue/fulfilment-evaluator.ts` (+ test), `src/index.ts` (internal coverage GET, bulk POST
  and operator rollback POST; availability ignores pins on routed SKUs; `PickupSource` gains
  `sku_default`).
- Medusa API: `lib/product-import-routing.ts` (+ unit spec), `api/admin/buildkart/product-import/route.ts`,
  `api/admin/buildkart/pickup-routing-export/route.ts` (new),
  `api/admin|vendor/buildkart/pickup-points/route.ts` (return routing rows),
  `lib/pickup-points.ts` (coverage/bulk/rollback helpers + seller-scope option),
  `lib/product-import-fulfilment.ts`, `lib/product-bulk-update.ts`, `lib/product-studio.ts`,
  `lib/product-master-export.ts`.
- Admin/Vendor UI: `routes/products/import/page.tsx`,
  `routes/product-studio/fulfilment-editor.tsx` (kept identical in admin and vendor),
  `routes/product-studio/studio-form.tsx`.

## QC

### Independent AI code review (read-only)

Tool: `opencode run -m deepseek/deepseek-v4-pro --agent plan` on the repo.

| Review | Scope | Result |
|---|---|---|
| 1 | `694e95e3..e4132d90` + working tree | **PASS** — 0 blockers, 1 major, 5 minors |
| 2 | `e4132d90..b05293a5` | **PASS** — 0 blockers, 0 majors; 3 follow-up minors |

Round 1 major: routing coverage was committed before product rows were validated, so a combined
apply whose product rows all failed could leave coverage applied with no compensating rollback.
Minors: vendor Product Studio pickup-register reads used operator auth; internal bulk endpoint
trusted caller-supplied `sellers` for replace delete scope; invalid `active` coerced to `false`;
example/template rows not committed; route apply ordering untested.

Fixes in `b05293a5`:
- routing apply moved after catalogue preflight reads; compensating rollback added when a product
  CSV was supplied and zero product rows applied (runs before pin clearing, skips pin clearing);
- new operator-only `POST /v1/internal/pickup/coverage/rollback` + Medusa client
  `rollbackPickupRoutingBatch`;
- replace/merge seller scope derived from `entries` in both endpoint and store;
- vendor Product Studio pickup register reads pass seller scope, own-seller rows only;
- admin example rows + backend template fixed (`302001-302020` Jaipur, `327001,327002` Banswara,
  seller-wide `302001-302020` — no conflicting duplicate pincode) + template validation test;
- invalid `active` now reports `active: true` alongside the validation error.

Round 2 remaining minors (non-blocking, follow-up candidates): rollback does not delete pickup
points created during the failed batch (points are location-deduped and reused); one harmless
`createPendingPickupPoint` lookup omits the seller-scope header (seller already pinned to viewer);
route apply/rollback ordering still lacks an automated route-level test; `BulkRoutingInput.sellers`
is effectively dead after entry-derived scope.

### Local + disposable-DB checks

| Check | Result |
|---|---|
| `bun test src/lib/__tests__` (API) | **187 pass, 0 fail**, 701 expects, 16 files (18 routing/fulfilment tests incl. template-example validation) |
| `bunx tsc --noEmit` (API) | pass |
| `bun test` (Experience API) | **265 pass, 0 fail**, 1631 expects, 44 files |
| `bunx tsc --noEmit` (Experience API) | pass |
| `bun test tests` (admin) | **25 pass, 0 fail**, 4 files |
| `bunx tsc -b` (admin) | pass |
| `bun run build` (admin) | pass — local `mercur-admin-DjxvU1im.js`; deployed `mercur-admin-O0O09H8a.js` (8,537,819 bytes), routing markers verified, old conflicting example absent |
| `bun run build` (vendor) | pass — local `mercur-vendor-B-w5IpVj.js`; deployed `mercur-vendor-ZjhMv4JX.js` (7,677,110 bytes), routing markers verified |
| Real Postgres 15 store QC (`PickupStore` on fresh disposable `qc_pickup` DB after final edits; temp container + tunnel removed and verified absent) | **28 pass, 0 fail** — point create/reuse, in-batch duplicate handling, inactive point never reused/reactivated, SKU default/seller pincode/seller default precedence, inactive exact route blocking, `routedSkusForSeller`, `listCoverageWithPoints`, replace mode, merge conflict rejection, rollback snapshot restore, batch history, and "replace scope ignores extra caller sellers" |

## Production release (2026-12-20)

- Commit: `b05293a56b54c1477471283288db3c78301e5bdb` (pushed to `origin` and `bazarbee`).
- Images: `bazarbee-prod-medusa:b05293a5-pickuprouting`,
  `bazarbee-prod-experience-api:b05293a5-pickuprouting`. Web storefront and Flutter web were not
  rebuilt (no changes); web remains `bazarbee-prod-web:694e95e3-csvcod5`.
- Release worktree: `/opt/bazarbee-production/release-b05293a5`; build log
  `artifacts/build-b05293a5-bundle.log` (17:54:19–17:59:06 UTC); pin guard passed for both image
  tags (`feat/product-media-upload` head = `b05293a5`).
- Backups: `.env.bak-pickuprouting-20261220T175950Z` (1,330 bytes),
  `artifacts/buildkart-before-pickuprouting-20261220T175950Z.dump` (2,501,008 bytes),
  `artifacts/buildkart_experience-before-pickuprouting-20261220T175950Z.dump` (194,254 bytes).
- Recreated `medusa-api`, `medusa-worker`, `experience-api`, `event-workers` with
  `--no-deps`; all running/healthy; `web` and `flutter` untouched.
- Live verification:
  - `https://api.gobazarbee.com/health` 200; `https://gobazarbee.com/` 200;
    `https://ops.gobazarbee.com/` 302 (Cloudflare Access); PDP 200.
  - Running Medusa container admin bundle `mercur-admin-O0O09H8a.js`: `Pickup pincode routing` ×5,
    `routing-file-input`, `routing-validate-status`, `Download pickup routing master`,
    `pickup-routing-table` present; conflicting example absent. Vendor bundle
    `mercur-vendor-ZjhMv4JX.js`: `Pickup pincode routing is configured`, `pickup-routing-table`,
    `Service pincodes` present.
  - Experience container source: bulk, rollback and coverage endpoints, `bulkUpsertRouting`,
    `routedSkusForSeller`, `coverage-precedence.ts` present; `PICKUP_COVERAGE_MODE=pilot`.
  - Route registration/auth inside containers: `/admin/buildkart/pickup-routing-export` and
    `/admin/buildkart/product-import` return 401 unauthenticated; `/v1/internal/pickup/coverage`,
    `/coverage/bulk`, `/coverage/rollback` return 403 unauthenticated.
  - Operator read: `GET /v1/internal/pickup/coverage` 200 (`mode=pilot`, `rows=0`); mismatched
    seller-scope coverage read 403; seller own points 200 (`points=2`); rollback of unknown batch
    409 (no side effect).
  - Live companion routing master export (`buildPickupRoutingMasterCsv` via `medusa exec`,
    temp script removed): header-only CSV, 168 bytes at deploy time (0 coverage rows; after the
    2026-12-21 seed the same export returns 10 rows / 3,336 routed pincodes / 17,594 bytes).
  - Public `/v1/pickup/availability` unchanged from baseline (`source: "product"`, pinned
    Banswara point for `ANKUR-CEMENT-SHEET-3-0MTR` / 327001 and `2-0MTR` / 302001;
    `product_fulfilment` `pickup_only` / `both`). `/v1/products` contract unchanged.
  - Register counts unchanged: `pickup_point` 2, `pickup_coverage` 0, `pickup_upload_batch` 0.
  - Logs since deploy: 0 error lines across medusa-api, medusa-worker, experience-api,
    event-workers.
- Rollback: restore `.env.bak-pickuprouting-20261220T175950Z` and recreate the same four services
  (returns to Medusa/Experience `694e95e3-csvcod5`); no schema migration shipped. If coverage is
  populated later and needs removing, delete/rollback the routing batches first (empty register
  currently). See `docs/implementation/production-release-b05293a5-2026-12-20.md`.

## Notes / limits

- Routing is live and seeded (2026-12-21) with the 3,336 buyer pincodes from
  `Grouped_District_PIN_Codes.xlsx` mapped seller-wide to the existing Arihant Trader Basanwada
  point. Production coverage is `enforced` and defaults were removed, so pickup resolves only for
  those pincodes (`pincode_default`) and unlisted pincodes return `no_coverage`; delivery stays
  available for `both` products. The earlier duplicate active Basanwada point
  `pp_45ec7031efb84e1f9eedfd044104d72b` remains active and unused (routing uses `pp_b167…`).
- Product Studio now loads the 3,336 seller-wide routing rows on each product open (~2.3 MB
  coverage payload per seller) and displays the compressed pincode list in one cell; a compact
  server-side routing summary is the recommended follow-up.
- Validation skips pickup-only readiness simulation for routing-active rows; Apply runs the real
  readiness check against the written coverage, so a row can validate cleanly and still fail at
  Apply if its routing rows are inactive/insufficient (e.g. only inactive routes). Coverage is
  rolled back when all product rows fail; partial per-row failures keep per-row semantics.
- **Rollback leaves newly created pickup points** in the register (coverage is restored; points are
  location-deduped and reused on retry).
- Routing CSV apply validates that `variant_sku` exists for that seller or appears in the same
  product CSV; a routing row for a new SKU whose product row fails later can leave orphan coverage
  rows (harmless until the SKU exists) when other product rows succeed.
- A product CSV uploaded **without** the routing CSV does not know about existing routing rows and
  can set a stale single pin for a routed SKU/seller; cart evaluation ignores pins on SKU-routed
  SKUs and Studio clears stale pins on save, but operators should attach the routing CSV (or rely
  on blank fulfilment cells in the master export) for routed sellers.
- `GET /v1/internal/pickup/coverage` returns every coverage row for a seller (unbounded); fine for
  current volumes but a future aggregation/pagination candidate if thousands of pincodes are loaded.
- Full signed-in browser click-through behind Cloudflare Access and a full Medusa HTTP import
  against a seeded disposable catalogue were not automated; verification used unit tests,
  disposable-Postgres store QC, production bundle/source checks and live read-only API checks.
- No route was enabled for real products with pickup-only routing beyond the existing two pickup
  points; providing the seller's actual pickup addresses, service pincodes and target SKUs remains
  business input.
