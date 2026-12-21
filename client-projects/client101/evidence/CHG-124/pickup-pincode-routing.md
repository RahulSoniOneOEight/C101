# CHG-124 — Pickup pincode routing (bulk import + resolver precedence + Studio)

Date: 2026-12-20 · Lane E (production release after Lane D implementation) · Status: **deployed and verified live**; commit `b05293a56b54c1477471283288db3c78301e5bdb` (includes `e4132d90`).

## Delivered

- **Companion Pickup pincode routing CSV** on Import products (template/example/master download, file upload, merge/replace mode, preview, validate status, routing results table, apply summary). Columns: `seller, variant_sku, pickup_service_pincodes, pickup_point_name, pickup_address_1, pickup_address_2, pickup_city, pickup_state, pickup_pincode, pickup_phone, pickup_hours, active`.
- **Validation** in `lib/product-import-routing.ts`: seller by name/handle/id, SKU ownership against offers (plus SKUs created by the same product CSV), six-digit pincodes and ranges (comma/pipe, max 500/row), address rules, duplicate/overlapping pincodes with different addresses, ambiguous defaults, routing default vs product-row default conflict. Apply returns 422 before writing when routing validation fails. Template/example rows validate cleanly together (unit test).
- **Internal Experience endpoints** in `services/experience-api/src/index.ts`: `GET /v1/internal/pickup/coverage` (operator or seller-scoped), `POST /v1/internal/pickup/coverage/bulk` (operator-only; entry-derived seller scope; calls `PickupStore.bulkUpsertRouting`), `POST /v1/internal/pickup/coverage/rollback` (operator-only; snapshot restore for compensating rollback).
- **PickupStore.bulkUpsertRouting** (`services/experience-api/src/store/pickup-store.ts`): single transaction; active-point reuse by normalised location or new seller-scoped point; inactive points never reused/reactivated; coverage history snapshot; merge/replace `pickup_coverage` upsert; `pickup_upload_batch` with `kind=pickup_routing`; rollback-compatible snapshot; replace/merge seller scope derived only from entries.
- **Resolver precedence** in `resolveForCart` via `pickup/coverage-precedence.ts`: SKU + buyer pincode → seller + buyer pincode → SKU default → seller default; inactive winning row blocks fallback. Evaluator and `/v1/pickup/availability` ignore product pins for SKUs with SKU-specific coverage rows; other SKUs keep existing pin/mismatch behaviour.
- **Apply pin handling & rollback compensation** in `api/admin/buildkart/product-import/route.ts`, `product-bulk-update.ts`, `product-import-fulfilment.ts`: routing apply runs after catalogue preflight reads and immediately before the row loop; routing-active rows never pin/keep a single point; product-row pickup addresses become SKU defaults; existing pins (SKU-specific scopes and all products for seller-wide routing sellers) become SKU defaults when no default exists and are cleared from metadata (`pins_cleared`); pickup-only readiness runs against coverage after the bulk write on Apply and is skipped at Validate; if a product CSV was supplied and zero product rows reached `created`/`updated`, the routing batch is rolled back before pin clearing and a warning is reported (`applied: null`).
- **Export**: product master stays one row per SKU × seller; new `GET /admin/buildkart/pickup-routing-export` builds a companion routing master from `pickup_coverage` (default rows with blank service pincodes, compressed ranges, chunks of 500). Live export returned header-only CSV (168 bytes) because coverage is empty.
- **Product Studio (admin + vendor)**: Fulfilment editor shows the per-seller routing table for the product SKUs (or seller-level rows), notes that the single pin is not used, hides single-point controls, and backend clears stale pins on save; explicit new single address/pin for a routed seller returns 422. `pickup-points` proxy GETs now include `routing` rows. Vendor Product Studio pickup-register reads pass the seller-scope header (own seller only).

## Independent AI code QC

Tool: `opencode run -m deepseek/deepseek-v4-pro --agent plan` (read-only review, repo `D:\C101-worktrees\bk-bazarbee-brand`).

| Round | Scope | Result |
|---|---|---|
| 1 | `694e95e3..e4132d90` + working tree | **PASS** — 0 blockers, 1 major, 5 minors |
| 2 | `e4132d90..b05293a5` | **PASS** — 0 blockers, 0 majors, 3 follow-up minors |

Round 1 major: routing coverage was committed before product rows were validated; a combined apply whose product rows all failed could leave coverage applied with no compensating rollback.
Round 1 minors: vendor Product Studio pickup-register reads used operator auth; internal bulk endpoint trusted caller-supplied `sellers` for replace delete scope; invalid `active` defaulted to `false`; example/template edits uncommitted; route apply ordering lacked automated coverage.

Round 1 remediation (commit `b05293a5`): moved routing apply after preflight reads; added compensating rollback when a product CSV is supplied and zero product rows applied (before pin clearing, skipping pin clearing on success); added operator-only internal rollback endpoint + `rollbackPickupRoutingBatch` client; derived replace/merge seller scope from entries in endpoint and store; vendor reads seller-scoped and filtered to own seller; fixed admin example + backend template (`302001-302020` Jaipur, `327001,327002` Banswara, seller-wide `302001-302020`) with template validation test; invalid `active` now reports `active: true` with the error.

Round 2 verified all four actionable fixes and found no new bugs. Remaining non-blocking minors documented in the implementation doc: rollback leaves newly created pickup points; one harmless missing scope header in `createPendingPickupPoint`; route ordering not covered by an automated route test; `BulkRoutingInput.sellers` now effectively dead.

Targeted tests run by QC: API routing/fulfilment 38 pass; Experience precedence/evaluator 13 pass; both tsconfigs clean.

## Local + disposable-DB verification

| Check | Result |
|---|---|
| `bun test src/lib/__tests__` (API) | **187 pass, 0 fail** (701 expects, 16 files; +18 routing/fulfilment tests) |
| `bunx tsc --noEmit` (API) | pass |
| `bun test` (Experience API) | **265 pass, 0 fail** (1631 expects, 44 files) |
| `bunx tsc --noEmit` (Experience API) | pass |
| `bun test tests` (admin) | **25 pass, 0 fail** (4 files) |
| `bunx tsc -b` (admin) | pass |
| `bun run build` (admin) | pass — local `mercur-admin-DjxvU1im.js`; deployed `mercur-admin-O0O09H8a.js` (8,537,819 bytes); markers verified, conflicting example absent |
| `bun run build` (vendor) | pass — local `mercur-vendor-B-w5IpVj.js`; deployed `mercur-vendor-ZjhMv4JX.js` (7,677,110 bytes); markers verified |

### Disposable real Postgres store QC (**28/28**)

Fresh temp `postgres:15-alpine` container `qc-pickup-routing-pg` (DB `qc_pickup`) on the remote host via SSH tunnel; `PickupStore` from final branch source exercised directly; container and tunnel removed and verified absent afterwards; production DB untouched.

Passed checks (28): point create/reuse; in-batch duplicate address creates no extra point and reuses no existing point; 7 coverage rows written in first merge; two distinct studio points; precedence exact → seller pincode default → SKU default → seller default; inactive exact route blocks fallback; inactive point never reused/reactivated (new point created, old stays inactive); new route resolves to new point; same location again reuses new active point; `routedSkusForSeller` returns only routed SKU; `listCoverageWithPoints` joins points; replace mode removes prior seller coverage and writes only uploaded route; rollback marks batch rolled_back, restores pre-replace coverage count and active route; same pincode to two points in one apply rejected transactionally; batch history records routing applies with filename; replace scope ignores extra caller sellers.

## Production deployment (2026-12-20)

- Commit `b05293a56b54c1477471283288db3c78301e5bdb` pushed to `origin` and `bazarbee`.
- Images: `bazarbee-prod-medusa:b05293a5-pickuprouting`, `bazarbee-prod-experience-api:b05293a5-pickuprouting`; web remains `bazarbee-prod-web:694e95e3-csvcod5`; Flutter untouched.
- Release worktree `/opt/bazarbee-production/release-b05293a5`; build log `artifacts/build-b05293a5-bundle.log` (17:54:19–17:59:06 UTC); pin guard passed for both tags.
- Backups: `.env.bak-pickuprouting-20261220T175950Z`; `artifacts/buildkart-before-pickuprouting-20261220T175950Z.dump` (2,501,008 bytes); `artifacts/buildkart_experience-before-pickuprouting-20261220T175950Z.dump` (194,254 bytes).
- Recreated `medusa-api`, `medusa-worker`, `experience-api`, `event-workers` with `--no-deps`; all running/healthy; `web`/`flutter` untouched.
- Release record: `docs/implementation/production-release-b05293a5-2026-12-20.md`.

## Live verification (read-only, post-deploy)

- Containers on `b05293a5-pickuprouting` (medusa-api/worker, experience-api/event-workers); `web` and `flutter` healthy on prior pins.
- Health: `api.gobazarbee.com/health` 200; `gobazarbee.com/` 200; PDP 200; `ops.gobazarbee.com/` 302 (Cloudflare Access).
- Admin bundle `mercur-admin-O0O09H8a.js` (8,537,819 bytes): `Pickup pincode routing` ×5, `routing-file-input`, `routing-validate-status`, `Download pickup routing master`, `pickup-routing-table` present; conflicting example absent. Vendor bundle `mercur-vendor-ZjhMv4JX.js` (7,677,110 bytes): `Pickup pincode routing is configured`, `pickup-routing-table`, `Service pincodes` present.
- Experience source: bulk/rollback/coverage endpoints, `bulkUpsertRouting`, `routedSkusForSeller`, `coverage-precedence.ts` present; `PICKUP_COVERAGE_MODE=pilot`.
- Route registration/auth: `/admin/buildkart/pickup-routing-export` 401 unauth; `POST /admin/buildkart/product-import` 401 unauth; Experience `/v1/internal/pickup/coverage` 403, `/coverage/bulk` 403, `/coverage/rollback` 403 unauth.
- Authenticated internal read checks (inside container, read-only): operator coverage GET 200 (`mode=pilot`, `rows=0`); seller header with mismatched seller id 403; seller own points 200 (`points=2`); operator rollback unknown batch 409 (no side effect).
- Companion routing master export via `medusa exec`: header-only CSV, 168 bytes; temp script cleaned up.
- Public `/v1/products?limit=2` returns expected `fulfilment` contract; `/v1/pickup/availability` for `ANKUR-CEMENT-SHEET-3-0MTR`/327001 and `ANKUR-CEMENT-SHEET-2-0MTR`/302001 unchanged from baseline (`available:true`, `source:"product"`, pinned Banswara point; modes `pickup_only`/`both`).
- Register unchanged: `pickup_point` 2, `pickup_coverage` 0, `pickup_upload_batch` 0.
- Logs since deploy: 0 error lines across medusa-api, medusa-worker, experience-api, event-workers.

## Production routing seed (2026-12-21)

- Source: operator workbook `C:\Users\LENOVO\Downloads\Grouped_District_PIN_Codes.xlsx` (sheet `Districts`, 153 districts across Gujarat 34 / Rajasthan 41 / Madhya Pradesh 55 / Punjab 23; 3,653 tokens → **3,336 unique six-digit buyer pincodes**, 0 invalid; 307 shared across districts).
- Applied CSV: `client-projects/client101/evidence/CHG-124/pickup-routing-applied-2026-12-21.csv` (also Desktop + Downloads `bazarbee-pickup-routing-2026-12-21.csv`), 17,594 bytes, SHA-256 `BE6BC4326C8205E0677B22D05F6D1E7E5F07EEA8F986BCD6A4020B7B3C540634`; 10 rows = 3 defaults (seller-wide + `ANKUR-CEMENT-SHEET-2-0MTR` + `ANKUR-CEMENT-SHEET-3-0MTR`) + 7 seller-wide pincode route rows (500×6 + 336, ranges compressed), all to Arihant Trader Basanwada (`pp_b167…`).
- Live validate through deployed admin route: `200`, 10/10 valid, 7 route rows, 3 defaults, 3,336 pincodes, 0 errors, all `ready`.
- Live apply (`mode: apply`, routing-only, `merge`, filename + sha256): batch `pcb_4bbe5e89d7694f7db7e178d6d8196954`; `points_created 0`, `points_reused 1`, `coverage_upserted 3339`, `coverage_removed 0`, `pins_cleared 2`; errors `[]`, warnings `[]`.
- Backup before seed: `artifacts/buildkart_experience-before-routing-seed-20261221T094337Z.dump` (194,261 bytes).
- Register after: `pickup_point` 2 (duplicate `pp_45ec…` remains active unused), `pickup_coverage` 3,339 (3,336 seller-wide pincode + 1 seller-wide default + 2 SKU defaults), `pickup_upload_batch` 1 committed `pickup_routing` batch; both pinned products' pins cleared, modes preserved (`both` / `pickup_only` / `delivery_only`).
- Live availability: pickup_only SKU + sheet pincode 302001 → `available:true`, `source:"pincode_default"`, `pp_b167…` Basanwada; same SKU + non-sheet 110001 → `source:"sku_default"`; both pinned SKU + 327001 → `pincode_default`; unpinned `EPCOS-2-5-MFD` + 302001 → `pincode_default`, + 110001 → `seller_default`; delivery_only SKU → `pickup_not_offered`.
- Live companion routing master export: 10 rows, 3 defaults, 7 route rows, 3,336 pincodes, 17,594 bytes (matches upload).
- Logs 0 error lines; API health 200, storefront 200, PDP 200; operator coverage GET `200 rows=3339 mode=pilot`.
- Rollback: batch rollback restores coverage to 0 rows but does **not** restore the two cleared product pins — re-pin or keep routing active after rollback. Full notes: `docs/implementation/pickup-routing-seeded-2026-12-21.md`.

## Production serviceability restriction (2026-12-21, follow-up)

- Operator chose to restrict pickup to the workbook's 3,336 pincodes.
- Backups: `.env.bak-pickup-enforced-20261221T135955Z` (1,342 bytes) and `artifacts/buildkart_experience-before-pickup-enforced-20261221T135955Z.dump` (277,723 bytes).
- Coverage mode switched `pilot` → `enforced` in `/opt/bazarbee-production/.env`; recreated only `experience-api` + `event-workers` (same `b05293a5-pickuprouting` image); healthy, `PICKUP_COVERAGE_MODE=enforced`.
- Applied routing CSV `pickup-routing-serviceable-applied-2026-12-21.csv` (7 seller-wide pincode rows, 3,336 pincodes, **no defaults**; 17,136 bytes; SHA-256 `F51BA0E790EDA82AF3C7E754875563FAE4DD381C457C49E10BBD0B72E2E76380`) with `mode: apply`, `routing_mode: replace`: validate 7/7 valid / 0 errors; apply batch `pcb_9cf932f40c684642810ff0cf4391896c` — `coverage_upserted 3336`, `coverage_removed 3339`, `points_reused 1`, `points_created 0`, `pins_cleared 0`, warnings `[]`.
- Register: 2 points, 3,336 coverage rows (all seller-wide pincode rows on `pp_b167…`, 0 defaults), 2 committed batches, history snapshot 3,339 rows for `pcb_9cf932f4…`.
- Availability: 3-0MTR (pickup_only) + 302001 / 140001 → available `pincode_default` enforced; + 110001 → `available:false`, `reason:no_coverage`; 2-0MTR (both) + 302001 → available vs + 110001 → `no_coverage`; EPCOS-2-5-MFD (both) + 380001 → `pincode_default` vs + 110001 → `no_coverage`; 2-5MTR (delivery_only) → `pickup_not_offered`.
- Live routing master export: 7 rows, 0 defaults, 3,336 pincodes, 17,136 bytes (matches upload); operator coverage GET `200 rows=3336 mode=enforced`; 0 error lines; API/storefront 200.
- Rollback: rollback batch `pcb_9cf932f40c684642810ff0cf4391896c` restores the 3,339-row defaults coverage (one-call revert of restriction); full revert also restores `.env.bak-pickup-enforced-20261221T135955Z` (pilot) and recreates `experience-api` + `event-workers`. Details: `docs/implementation/pickup-routing-serviceable-2026-12-21.md`.

## Not in this pass / residual

- Routing is live but inert until coverage is uploaded; production remains `pilot` with 0 coverage rows. Real seller pickup addresses/service pincodes/target SKUs are needed from the business.
- Rollback compensation covers the all-product-rows-failed case and restores coverage; it does not delete pickup points created during the failed batch (location-deduped, reused on retry).
- Partial per-row product failures keep existing per-row bulk-import semantics; routing rows still apply for valid rows.
- Full signed-in browser Playwright flow behind Cloudflare Access and a full Medusa HTTP import against a seeded disposable catalogue were not automated; verification used unit tests, disposable-Postgres store QC, production bundle/source checks, container-level authenticated read checks and live read-only API checks.

Full notes: `docs/implementation/pickup-pincode-routing-2026-12-20.md`.
