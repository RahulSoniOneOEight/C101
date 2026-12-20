# Pickup pincode routing — default address + buyer-pincode routing layer — 20 Dec 2026

Status: **implemented, unit-tested and real-DB store QC passed; not deployed to production yet.**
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
sellers in the file).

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

### 6. Transactional Apply

For an apply with routing rows:

1. `POST /v1/internal/pickup/coverage/bulk` on the Experience API (new operator internal endpoint)
   runs one Postgres transaction: reuse/create seller-scoped points by normalised location,
   snapshot existing seller coverage into `pickup_coverage_history`, replace/upsert
   `pickup_coverage` rows, and record a `pickup_upload_batch` with `kind=pickup_routing`.
2. Product rows are then processed with routing-active semantics: affected SKUs never set a single
   pin; mode changes still apply; pickup-only readiness runs against the already-written coverage
   (skipped at Validate because the register is not written until Apply).
3. Any remaining single pins on existing products in routed scopes (including every product of a
   seller with seller-wide routing rows) are converted into SKU default coverage rows when no
   default exists and cleared from product metadata afterwards; the response reports
   `pins_cleared`.

The existing ops pickup-batch rollback restores the coverage snapshot for a committed batch.

### 7. Master export and Product Studio UI

- **Product master CSV stays one row per SKU × seller** — no duplication per pincode.
- New companion **Pickup pincode routing master CSV** (`GET /admin/buildkart/pickup-routing-export`)
  groups `pickup_coverage` into the same routing columns; default rows export with blank
  `pickup_service_pincodes`, pincode routes are compressed to ranges and split at 500 per row.
- **Product Studio (admin + vendor)**: Fulfilment editor shows a per-seller/SKU **Pickup pincode
  routing** table (SKU, service pincodes, pickup point, status) when coverage rows exist for the
  product's SKUs (or a seller-level route), explains that the single point pin is not used, hides
  the single-point controls, and saves clear stale single pins automatically. Saving a new single
  pickup address for a routed seller is rejected with guidance to edit the routing CSV.
- **Import products page**: routing template/example/routing-master download buttons, optional
  routing CSV upload with merge/replace selector, preview table, validate status, routing results
  table and apply summary; Validate/Apply work with product CSV, routing CSV or both.

## Files changed

- Experience API: `src/store/pickup-store.ts` (`resolveForCart` precedence, `routedSkusForSeller`,
  `listCoverageWithPoints`, `bulkUpsertRouting`), `src/pickup/coverage-precedence.ts` (+ test),
  `src/pickup/coverage-mode.ts`, `src/pickup/pin-resolution.ts`, `src/catalogue/fulfilment-evaluator.ts`
  (+ test), `src/index.ts` (new internal coverage GET + bulk POST; availability ignores pins on
  routed SKUs; `PickupSource` gains `sku_default`).
- Medusa API: `lib/product-import-routing.ts` (+ unit spec), `api/admin/buildkart/product-import/route.ts`,
  `api/admin/buildkart/pickup-routing-export/route.ts` (new), `api/admin|vendor/buildkart/pickup-points/route.ts`
  (return routing rows), `lib/pickup-points.ts` (coverage/bulk helpers), `lib/product-import-fulfilment.ts`,
  `lib/product-bulk-update.ts`, `lib/product-studio.ts`, `lib/product-master-export.ts`.
- Admin/Vendor UI: `routes/products/import/page.tsx`, `routes/product-studio/fulfilment-editor.tsx`
  (kept identical in admin and vendor), `routes/product-studio/studio-form.tsx`.

## Verification

| Check | Result |
|---|---|
| `bun test src/lib/__tests__` (API) | **186 pass, 0 fail**, 696 expects, 16 files (17 new tests: routing parser/validation/export + routing-active fulfilment planner) |
| `bunx tsc --noEmit` (API) | pass |
| `bun test` (Experience API) | **265 pass, 0 fail**, 1631 expects, 44 files (new precedence suite + routed-SKU pin evaluator test) |
| `bunx tsc --noEmit` (Experience API) | pass |
| `bun test tests` (admin) | **25 pass, 0 fail**, 4 files |
| `bun run build` (admin) | pass — bundle markers verified (`Download pickup routing master`, `routing-file-input`, `routing-validate-status`, `pickup-routing-table`, `pickup_service_pincodes`) |
| `bun run build` (vendor) | pass — bundle markers verified (`Pickup pincode routing is configured`, `pickup-routing-table`, `Service pincodes`) |
| Real Postgres 15 store QC (`PickupStore` against disposable `qc_pickup` DB; temp container + tunnel removed afterwards) | **27 pass, 0 fail**: point create/reuse, inactive point never reused/reactivated, SKU default/seller pincode/seller default precedence, inactive exact route blocking, `routedSkusForSeller`, `listCoverageWithPoints`, replace mode, rollback snapshot restore, conflicting-key rejection, batch history with filename |

Production deployment (new Medusa + Experience API images and admin/vendor bundles) was **not**
done in this pass; the deployed production bundle remains `f5aefb23-fulfil` with
`PICKUP_COVERAGE_MODE` default `legacy` and an empty pickup register.

## Notes / limits

- New SKUs created by the product CSV are accepted by routing validation; the routing apply
  writes coverage before the row loop, so pickup-only rows are checked against real coverage.
- `replace` mode removes all existing coverage rows for sellers named in the routing CSV (including
  other SKUs and ops-imported coverage for those sellers); `merge` is the default.
- Seller-level routing rows also convert existing product pins for that seller into SKU default
  coverage rows and clear those pins, so seller-wide pincode routing works for already-pinned
  SKUs.
- The routing internal endpoint is operator-only (`internalPickupActor` operator service identity);
  the Studio coverage GET is seller-scoped for seller actors.
- Scope evidence: `client-projects/client101/changes/CHG-124.yaml`,
  `client-projects/client101/evidence/CHG-124/pickup-pincode-routing.md`.
