# CHG-124 — Pickup pincode routing (bulk import + resolver precedence + Studio)

Date: 2026-12-20 · Lane D (Medusa ↔ Experience API write integration; production release separately gated) · Status: implemented, unit/build QC and disposable real-Postgres store QC passed, not deployed. Production remains on `f5aefb23-fulfil`.

## Delivered

- **Companion Pickup pincode routing CSV** on Import products (template/example/master download, file upload, merge/replace mode, preview, validate status, routing results table, apply summary). Columns: `seller, variant_sku, pickup_service_pincodes, pickup_point_name, pickup_address_1, pickup_address_2, pickup_city, pickup_state, pickup_pincode, pickup_phone, pickup_hours, active`.
- **Validation** in `lib/product-import-routing.ts`: seller by name/handle/id, SKU ownership against offers (plus SKUs created by the same product CSV), six-digit pincodes and ranges (comma/pipe, max 500/row), address rules, duplicate/overlapping pincodes with different addresses, ambiguous defaults, routing default vs product-row default conflict. Apply returns 422 before writing when routing validation fails.
- **Internal Experience endpoints** in `services/experience-api/src/index.ts`: `GET /v1/internal/pickup/coverage` (operator or seller-scoped), `POST /v1/internal/pickup/coverage/bulk` (operator-only; calls `PickupStore.bulkUpsertRouting`).
- **PickupStore.bulkUpsertRouting** (`services/experience-api/src/store/pickup-store.ts`): single transaction; active-point reuse by normalised location or new seller-scoped point; inactive points never reused/reactivated; coverage history snapshot; merge/replace `pickup_coverage` upsert; `pickup_upload_batch` with `kind=pickup_routing`; rollback-compatible snapshot. Also `routedSkusForSeller` and `listCoverageWithPoints`.
- **Resolver precedence** in `resolveForCart` via `pickup/coverage-precedence.ts`: SKU + buyer pincode → seller + buyer pincode → SKU default → seller default; inactive winning row blocks fallback. Evaluator and `/v1/pickup/availability` ignore product pins for SKUs with SKU-specific coverage rows; other SKUs keep existing pin/mismatch behaviour.
- **Apply pin handling** in `api/admin/buildkart/product-import/route.ts`, `product-bulk-update.ts`, `product-import-fulfilment.ts`: routing-active rows never pin/keep a single point; product-row pickup addresses become SKU defaults; existing pins (SKU-specific scopes and all products for seller-wide routing sellers) become SKU defaults when no default exists and are cleared from metadata (`pins_cleared`); pickup-only readiness runs against coverage after the bulk write on Apply and is skipped at Validate.
- **Export**: product master stays one row per SKU × seller; new `GET /admin/buildkart/pickup-routing-export` builds a companion routing master from `pickup_coverage` (default rows with blank service pincodes, compressed ranges, chunks of 500).
- **Product Studio (admin + vendor)**: Fulfilment editor shows the per-seller routing table for the product SKUs (or seller-level rows), notes that the single pin is not used, hides single-point controls, and backend clears stale pins on save; explicit new single address/pin for a routed seller returns 422. `pickup-points` proxy GETs now include `routing` rows.

## Verification

| Check | Result |
|---|---|
| `bun test src/lib/__tests__` (API) | 186 pass, 0 fail (696 expects, 16 files; +17 new tests) |
| `bunx tsc --noEmit` (API) | pass |
| `bun test` (Experience API) | 265 pass, 0 fail (1631 expects, 44 files; +6 new tests) |
| `bunx tsc --noEmit` (Experience API) | pass |
| `bun test tests` (admin) | 25 pass, 0 fail (4 files) |
| `bun run build` (admin) | pass — `mercur-admin-DWqm0prL.js` (8,537,681 bytes); routing UI markers present |
| `bun run build` (vendor) | pass — `mercur-vendor-B-w5IpVj.js` (7,677,026 bytes); routing UI markers present |

### Disposable real Postgres store QC (27/27)

Temp `postgres:15-alpine` container `qc-pickup-routing-pg` (DB `qc_pickup`) on the remote host via SSH tunnel; `PickupStore` from branch source exercised directly; container and tunnel removed afterwards; production DB untouched.

Passed checks (27):

- merge apply creates 2 distinct studio points for two addresses; in-batch duplicate address creates no extra point and reuses no existing point; 7 coverage rows written (exact routes, SKU default, seller pincode route, seller default);
- precedence: exact SKU + buyer pincode wins; seller + buyer pincode default wins over SKU default; exact Banswara route wins; SKU default wins over seller default for unmapped pincode; seller default resolves for another SKU; multi-line cart resolves one common point;
- inactive exact route blocks fallback;
- inactive point is not reused/reactivated: new active point created, old stays inactive, new route resolves to new point; same location again reuses new active point;
- `routedSkusForSeller` returns only routed SKUs; `listCoverageWithPoints` joins points;
- replace mode removes prior seller coverage and writes only uploaded route; old routes gone; rollback marks batch rolled_back, restores pre-replace coverage count and active route;
- same pincode mapped to two points in one apply rejected transactionally; batch history records routing apply with filename.

## Not in this pass

- Not deployed to production. Requires rebuilt `bazarbee-prod-experience-api` and `bazarbee-prod-medusa` (admin + vendor bundles + API) and human deploy approval.
- Full browser Playwright flow of the import page and Product Studio routing table was not run; admin/vendor typecheck + production bundle builds + marker checks were used, and shared validation/apply logic has unit coverage.
- The full Medusa HTTP import route was not exercised against a seeded disposable Medusa catalogue; routing validation/apply planning is unit-tested and the Experience bulk store was exercised against real Postgres.

Full implementation notes: `docs/implementation/pickup-pincode-routing-2026-12-20.md`.
