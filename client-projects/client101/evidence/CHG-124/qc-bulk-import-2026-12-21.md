# CHG-124 — Pickup routing / bulk import QC + live new-product import with images — 21 Dec 2026

Status: **QC found a release-blocking issue (P0) and related P1/P2 findings**; live new-product
import with images + companion pickup routing CSV **succeeded** on production. Test product is live
for inspection and can be removed on request.

## 1. Independent QC (ChatGPT, read-only)

Tool: `opencode run -m openai/gpt-6.3-astra --agent plan` on HEAD `24feabc9`, range
`c7003ef5..24feabc9`. Verdict: **FAIL** (P0/P1/P2 findings; working tree clean, no files modified).

### P0 — New product creation fails under current production routing

Production is `PICKUP_COVERAGE_MODE=enforced` with 3,336 seller-wide pincode routes and zero
defaults. Importing a new product with `fulfilment_mode=both` + a valid pickup address **without**
a companion routing CSV:

1. Validate reports the row `ready` (route sees no routing CSV, so `routingActive` is false).
2. Apply plans either a single pin or a pending pickup address.
3. Product Studio independently finds the seller's existing seller-wide routing and rejects both
   paths with 422 (`"Pickup pincode routing is configured for this seller..."`).

Evidence: `services/backend/packages/api/src/api/admin/buildkart/product-import/route.ts:688-699,
1299-1338,1413-1425`; `services/backend/packages/api/src/lib/product-studio.ts:1247-1260,
2370-2403,2464-2472,2672-2684`.

**Live confirmation (probe SKU `QC-BULK-NOROUTE-20261221B`, no writes retained):**
Validate `200`, row `ready`; Apply `200`, row `failed` with
`"Pickup pincode routing is configured for this seller. Update pickup routing through the bulk import Pickup pincode routing CSV instead of assigning a single pickup point."`; no product created.

### P1 findings

| # | Finding | Evidence |
|---|---|---|
| P1-a | Routing plan derives SKU defaults and prospective seller/SKU relationships from **all** product rows before `approved_rows` filtering or per-row validation; routing commits before the row loop and auto-rollback only runs when **all** product rows fail. Mixed-success imports can persist routing for failed/unapproved rows. | `product-import/route.ts:479-539,601-612,737-775,786-799,1513-1534` |
| P1-b | Routing batch rollback restores `pickup_coverage` snapshot only; cleared product metadata pins are not restored, and pin-clearing failures are warnings only. | `product-import/route.ts:1537-1599`; `pickup-store.ts:868-925,1369-1402` |
| P1-c | Inactive routing can fall through to legacy pickup in **pilot** mode: resolver returns `inactive`, but `decidePinnedPickup` returns `{action:"legacy"}` for unpinned `both` products; availability reports unavailable while checkout evaluator can accept legacy. (Current enforced mode unaffected.) | `pickup-store.ts:983-1003`; `pickup/pin-resolution.ts:116-135`; `catalogue/fulfilment-evaluator.ts:376-405`; `index.ts:17687-17696` |
| P1-d | Malformed/missing routing CSV headers broaden coverage silently: missing `pickup_service_pincodes` becomes a blank default route, missing `variant_sku` becomes seller-wide, missing `active` defaults to enabled; admin parser does not enforce routing header schema. | Admin `products/import/page.tsx:234-239,847-852`; `lib/product-import-routing.ts:84-99,145-175` |

### P2 findings

| # | Finding | Evidence |
|---|---|---|
| P2-a | Image cleanup retains orphaned uploads after failed imports: create/update exception handlers set `media_committed: true` unconditionally; admin skips cleanup once request started. Confirmed live: first failed apply (placeholder variant name) left the two uploaded images unreferenced; they were reused by the retry so no orphan remains from this test. | Admin `products/import/page.tsx:415-423,469-495,507-527`; `lib/product-image-cleanup.ts:29-39`; `product-import/route.ts:1108-1117,1478-1508` |
| P2-b | Two routing rows with same seller/SKU/pincode/address but opposite `active` values pass validation; store dedupe silently uses the last row. | `lib/product-import-routing.ts:279-309`; `pickup-store.ts:1355-1367` |

### Requirements grid from QC

PASS: companion CSV/ranges/lists/seller-level routes/merge/replace; resolver precedence;
`active=no` persists inactive coverage with history; companion routing master export; Studio
routing visibility; local-image upload path; existing-SKU image update.
FAIL/PARTIAL: Validate before writes & transactional rollback; product address → SKU default and
default-conflict detection (partial); inactive winning row blocks fallback across modes; image
failure cleanup (partial); enforced production coverage + new product creation.

### Additional validation gap found during live test

- Product row with `variant_name=Default` passed Validate (`ready`) but failed Apply in Product
  Studio with `"Variant 1: Use a customer-facing variant name such as “50 kg bag” instead of a
  placeholder."` The import Validate step does not check the Studio placeholder-name rule.

## 2. Live new-product bulk import test (production)

Admin API called inside the production `medusa-api` container on port 9010 with an admin session
(no secrets recorded). Backups before writes:
`artifacts/buildkart-before-qc-import-20261221T175820Z.dump` (2,508,404 bytes) and
`artifacts/buildkart_experience-before-qc-import-20261221T175820Z.dump` (360,722 bytes).

Test product:
- Title: `QC Test - Bulk Import Sheet 6mm 20261221`
- SKU: `QC-BULK-IMG-20261221A`
- Category `Cement`, seller `Arihant Trader`, variant `6 mm Roofing Sheet`
- B2C list `₹1,250`, selling `₹1,049`, GST inclusive, stock `25`, channel `b2c`, `cod_allowed=yes`
- `fulfilment_mode=both`, pickup address Basanwada (matches active seller point `pp_b167…`)
- Two local JPEGs generated for the test (`qc-bulk-image-1.jpg`, `qc-bulk-image-2.jpg`) uploaded
  through `POST /admin/buildkart/product-images` (201 each) and passed as `image_url_1/2` on Apply,
  matching the admin page flow.
- Companion routing row: `Arihant Trader`, `QC-BULK-IMG-20261221A`, `pickup_service_pincodes=302001-302003`, same Basanwada address, `active=yes`.

### Results

| Step | Result |
|---|---|
| Validate without routing CSV | `200`, 1/1 `ready` (confirms P0 Validate/Apply mismatch) |
| Validate with routing CSV | `200`, row `ready`; routing 1 valid, 0 invalid, 1 route row, 0 defaults, 3 pincodes |
| Upload 2 JPEGs | `201` each; public URLs `https://media.gobazarbee.com/product-images/qc-bulk-image-1-…jpg`, `…image-2-…jpg`; HEAD 200 `image/jpeg` |
| First Apply (placeholder `variant_name=Default`) | `200`, row `failed` (placeholder rule); routing batch `pcb_c2904e1c9c2f4ea597a53ebbfa0aede0` automatically rolled back because zero product rows applied; 0 product created |
| Retry Validate/Apply (`variant_name=6 mm Roofing Sheet`, reused image URLs) | Validate `200` ready; Apply `200` **created** product `prod_01MACW2RWAJTY00QRSMXC6ZWSZ`; routing batch `pcb_77daf6bf4e304fe983bda8e151412f66` committed, `points_created 0`, `points_reused 1`, `coverage_upserted 4`, `coverage_removed 0`, `pins_cleared 0`, warnings/errors empty |
| Public product API (`/v1/products/prod_01MACW2RWAJTY00QRSMXC6ZWSZ`) | title correct; `fulfilment {mode:"both", allows_delivery:true, allows_pickup:true}`; variant images = 2 uploaded URLs; offer `unit_amount_minor=104900`, `list_amount_minor=125000`, `cod_allowed=true`, seller Arihant Trader; stock 25; price source `price_list` |
| Storefront | `https://gobazarbee.com/products/prod_01MACW2RWAJTY00QRSMXC6ZWSZ` → 200 |
| Pickup availability (enforced) | `302001`/`302002` → `available:true`, `source:"exact"`, point `pp_b167…` (Basanwada), batch `pcb_77daf…`; `110001` (outside workbook seller-wide routes) → `available:true`, `source:"sku_default"`, same point (SKU default created from product-row pickup address) |
| DB (buildkart) | product `published`, metadata `buildkart_fulfilment={"mode":"both","version":1,"pickup_point_by_seller":{}}` (no single pin); variant metadata contains both image URLs; offer `cod_allowed=true`, `list_price_minor=125000` |
| DB (buildkart_experience) | coverage rows 3,340 total (3,336 seller-wide + 4 for test SKU: 1 SKU default `NULL` + `302001`, `302002`, `302003`, all active on `pp_b167…`); batches: retry committed, probe rolled_back; pickup_point still 2 |
| Probe no-routing Apply (`QC-BULK-NOROUTE-20261221B`) | Validate ready; Apply failed with P0 message; 0 product created; 0 routing batch; product count 674 with exactly 1 QC test product |
| Logs | No error/fatal lines from the import test in medusa-api / experience-api logs |

### Cleanup note

The test product `prod_01MACW2RWAJTY00QRSMXC6ZWSZ` and its 4 coverage rows remain live so the flow
can be inspected:
`https://gobazarbee.com/products/prod_01MACW2RWAJTY00QRSMXC6ZWSZ`.
Rollback: delete the product and roll back routing batch
`pcb_77daf6bf4e304fe983bda8e151412f66` via the operator rollback endpoint (restores the
3,336-row coverage snapshot; note rollback leaves the `pp_b167…` point reused, no new point was
created). The uploaded images can be removed via `DELETE /admin/uploads/{id}` if the product is
deleted.

## 3. Recommended fixes before next release

1. **P0:** Make import Validate/Apply coverage-aware when no routing CSV is supplied: detect
   existing seller-wide/SKU coverage for the seller/SKU, require the product-row pickup address to
   match an active covered seller point, treat the row as routing-active (no single pin, no new
   SKU default) so new products validate and create under enforced seller-wide routing without
   extending serviceability.
2. **P1-a:** Restrict routing-plan defaults and prospective SKU relationships to rows that will
   actually be applied (`approved_rows` / product validation), and do not commit routing derived
   from failed rows.
3. **P1-b:** Snapshot/restore product pin metadata with the routing batch rollback (or document
   as accepted residual if rollback remains coverage-only).
4. **P1-c:** In `decidePinnedPickup`, refuse pilot legacy fallback when resolution reason is
   `inactive` (or other explicit policy failure) rather than returning legacy pickup.
5. **P1-d:** Enforce required routing CSV headers (`seller`, `variant_sku`,
   `pickup_service_pincodes`, pickup address columns) in the admin parser and backend row shape so
   column typos cannot become blank defaults/seller-wide routes.
6. **P2:** Return `media_committed: false` when product persistence did not occur and let admin
   discard uploads; reject contradictory `active` values for the same routing key; add Validate
   check for placeholder variant names.
