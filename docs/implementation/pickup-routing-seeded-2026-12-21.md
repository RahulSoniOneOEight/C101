# Pickup routing seed — Grouped District PIN Codes applied for all SKUs — 21 Dec 2026

Status: **applied and verified live.** Initial production pickup coverage seeded from the operator
supplied workbook `C:\Users\LENOVO\Downloads\Grouped_District_PIN_Codes.xlsx` using the deployed
CHG-124 bulk import route (routing CSV apply, batch
`pcb_4bbe5e89d7694f7db7e178d6d8196954`). Reversible via the pickup-coverage batch rollback
(caveat below on cleared product pins).

## Source data

- Workbook sheet `Districts`: 153 districts across 4 states — Gujarat 34, Rajasthan 41, Madhya
  Pradesh 55, Punjab 23. 3,653 valid six-digit tokens → **3,336 unique buyer pincodes** (307 shared
  across districts; 0 invalid tokens; range 140001–488448).
- All 3,336 pincodes map to the single existing active pickup point
  `pp_b167287577d743de9ec3f68decdcab8e` — **Arihant Trader Basanwada**, Main Market, Basanwada,
  Near Bus Stand, Basanwada, Rajasthan 303302, phone 9460021729, hours 10:00-19:00 — seller-wide
  (`variant_sku` blank) so it applies to **all SKUs** of Arihant Trader.

## Applied CSV

- Local copies: `C:\Users\LENOVO\Desktop\bazarbee-pickup-routing-2026-12-21.csv`,
  `C:\Users\LENOVO\Downloads\bazarbee-pickup-routing-2026-12-21.csv`.
- Evidence copy: `client-projects/client101/evidence/CHG-124/pickup-routing-applied-2026-12-21.csv`
- Size 17,594 bytes; SHA-256 `BE6BC4326C8205E0677B22D05F6D1E7E5F07EEA8F986BCD6A4020B7B3C540634`.
- 10 rows (excluding header):
  - Row 2: seller-wide default (blank `variant_sku`, blank `pickup_service_pincodes`) → Basanwada.
  - Rows 3–4: SKU defaults for `ANKUR-CEMENT-SHEET-2-0MTR` (both) and `ANKUR-CEMENT-SHEET-3-0MTR`
    (pickup_only) → Basanwada.
  - Rows 5–11: seller-wide pincode routes for the 3,336 pincodes, split at the 500-per-row cap
    (`500, 500, 500, 500, 500, 500, 336`), ranges compressed, all → Basanwada.
- Semantics: the 3,336 sheet pincodes resolve via the seller-wide pincode route
  (`source: pincode_default`); pincodes not in the sheet still resolve through the SKU/seller
  defaults to Basanwada (`sku_default` / `seller_default`) because defaults are part of the
  routing design.

## Live validation and apply (through deployed admin route)

1. **Validate** (`POST /admin/buildkart/product-import`, `mode: validate`, routing-only):
   `200`; totals `rows 10, valid 10, invalid 0, route_rows 7, default_rows 3, pincodes 3336`;
   errors `[]`; all 10 rows `ready`.
2. **Apply** (`mode: apply`, `routing_mode: merge`, `routing_filename:
   bazarbee-pickup-routing-2026-12-21.csv`, `routing_sha256: be6bc432…4034`, `rows: []`):
   - `status 200`, all 10 routing rows `applied`, errors `[]`, warnings `[]`.
   - Applied summary: `batch_id pcb_4bbe5e89d7694f7db7e178d6d8196954`, `points_created 0`,
     `points_reused 1`, `coverage_upserted 3339`, `coverage_removed 0`, `pins_cleared 2`.
   - Point reuse picked the earlier active Basanwada point `pp_b167…`; the identical duplicate
     `pp_45ec7031efb84e1f9eedfd044104d72b` remains active and unused.

## Verification (live, read-only)

| Check | Result |
|---|---|
| Register counts | `pickup_point` 2, `pickup_coverage` **3,339** (3,336 seller-wide pincode rows + 1 seller-wide default + 2 SKU defaults), `pickup_upload_batch` 1 (committed, merge, 10/10 rows, 3,339 upserted, 0 removed, filename + kind `pickup_routing` + source `product_import`) |
| Product metadata | Both pinned products' single pins cleared; modes preserved: `ANKUR-CEMENT-SHEET-2-0MTR` `both` no pin; `ANKUR-CEMENT-SHEET-3-0MTR` `pickup_only` no pin; `ANKUR-CEMENT-SHEET-2-5MTR` `delivery_only` untouched |
| Availability — `ANKUR-CEMENT-SHEET-3-0MTR` (pickup_only) / 302001 (sheet) | `available:true`, `source:"pincode_default"`, point `pp_b167…` Basanwada, batch `pcb_4bbe…` |
| Availability — same SKU / 110001 (not in sheet) | `available:true`, `source:"sku_default"`, same point |
| Availability — `ANKUR-CEMENT-SHEET-2-0MTR` (both) / 327001 (sheet) | `available:true`, `source:"pincode_default"`, same point |
| Availability — `EPCOS-2-5-MFD` (unpinned both) / 302001 (sheet) | `available:true`, `source:"pincode_default"` |
| Availability — `EPCOS-2-5-MFD` / 110001 (not in sheet) | `available:true`, `source:"seller_default"` |
| Availability — `ANKUR-CEMENT-SHEET-2-5MTR` (delivery_only) / 302001 | `available:false`, `reason:"pickup_not_offered"` |
| Live companion routing master export (`medusa exec`) | 10 rows — 3 default rows, 7 seller-wide route rows (500×6 + 336 = 3,336 pincodes), 17,594 bytes (matches upload) |
| Operator coverage GET (inside container) | `200`, `mode=pilot`, `rows=3339` |
| Logs / health | 0 error lines in medusa-api, medusa-worker, experience-api, event-workers; API health 200, storefront 200, PDP 200 |

Backup before seed: `artifacts/buildkart_experience-before-routing-seed-20261221T094337Z.dump`
(194,261 bytes).

## Rollback

- Roll back batch `pcb_4bbe5e89d7694f7db7e178d6d8196954` from the ops pickup-coverage console (or
  `POST /v1/ops/pickup-coverage/batches/pcb_4bbe5e89d7694f7db7e178d6d8196954/rollback`): restores
  `pickup_coverage` to its pre-seed snapshot (0 rows).
- **Note:** coverage rollback does **not** restore the two product single pins that apply cleared
  (`pins_cleared: 2`). After a rollback, re-pin those products in Product Studio (or keep routing
  active) so `ANKUR-CEMENT-SHEET-3-0MTR` (pickup_only) remains publishable; `both` products fall
  back to pilot legacy pickup without coverage.
- To change the pincode set later, upload a new routing CSV with `merge` (upsert) or `replace`
  (replace the seller's coverage rows; the uploaded file must include all desired defaults + routes).
