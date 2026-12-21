# Pickup routing serviceability restriction — only the listed pincodes — 21 Dec 2026

Status: **applied and verified live.** Follow-up to the 2026-12-21 routing seed
(`pickup-routing-seeded-2026-12-21.md`) after the operator chose to restrict pickup to the
workbook pincodes. Production `PICKUP_COVERAGE_MODE` is now `enforced`; `pickup_coverage` contains
only the 3,336 seller-wide pincode routes to Arihant Trader Basanwada — the seller-wide and SKU
defaults were removed. Delivery is unaffected; pickup is offered only for pincodes in
`Grouped_District_PIN_Codes.xlsx`.

## Changes

1. **Coverage mode `pilot` → `enforced`**
   - `/opt/bazarbee-production/.env`: `PROD_PICKUP_COVERAGE_MODE=enforced` (backup
     `.env.bak-pickup-enforced-20261221T135955Z`, 1,342 bytes).
   - Recreated `experience-api` and `event-workers` only (same image
     `bazarbee-prod-experience-api:b05293a5-pickuprouting`); healthy/running.
   - Applied first, while the defaults still existed, so this step was behaviour-neutral
     (enforced + defaults still resolved every pincode to Basanwada).
2. **Coverage replaced with pincode routes only**
   - Routing CSV: 7 seller-wide rows (`variant_sku` blank = all SKUs), 3,336 buyer pincodes
     (`500×6 + 336`, ranges compressed), all → Arihant Trader Basanwada (`pp_b167…`); **no
     default rows**.
   - Local copies: `C:\Users\LENOVO\Desktop\bazarbee-pickup-routing-serviceable-2026-12-21.csv`,
     Downloads copy; evidence copy
     `client-projects/client101/evidence/CHG-124/pickup-routing-serviceable-applied-2026-12-21.csv`.
   - Size 17,136 bytes; SHA-256 `F51BA0E790EDA82AF3C7E754875563FAE4DD381C457C49E10BBD0B72E2E76380`.
   - Live validate: `200`; totals `rows 7, valid 7, invalid 0, route_rows 7, default_rows 0,
     pincodes 3336`; errors `[]`; all rows `ready`.
   - Live apply through the deployed admin route (`mode: apply`, `routing_mode: replace`,
     `routing_filename: bazarbee-pickup-routing-serviceable-2026-12-21.csv`,
     `routing_sha256: f51ba0e7…6380`, `rows: []`):
     - `status 200`, all 7 routing rows `applied`, errors `[]`, warnings `[]`.
     - Batch `pcb_9cf932f40c684642810ff0cf4391896c`: `points_created 0`, `points_reused 1`,
       `coverage_upserted 3336`, `coverage_removed 3339`, `pins_cleared 0`.
     - The pre-replace snapshot (3,339 rows incl. defaults) is kept in `pickup_coverage_history`
       for batch `pcb_9cf932f4…` (rollback restores the defaults-based coverage).

## Backups before this change

- Env: `/opt/bazarbee-production/.env.bak-pickup-enforced-20261221T135955Z` (1,342 bytes).
- Experience DB: `artifacts/buildkart_experience-before-pickup-enforced-20261221T135955Z.dump`
  (277,723 bytes, taken with the 3,339 seeded coverage rows).

## Verification (live, read-only)

| Check | Result |
|---|---|
| Mode | `experience-api` and `event-workers` report `PICKUP_COVERAGE_MODE=enforced`; both healthy/running on `b05293a5-pickuprouting` |
| Register | `pickup_point` 2 (duplicate `pp_45ec…` still unreferenced/unused), `pickup_coverage` **3,336** (all seller-wide pincode rows, active, `pp_b167…`; 0 default rows), `pickup_upload_batch` 2 (merge seed `pcb_4bbe5e89…` + replace `pcb_9cf932f4…` both committed), history snapshot 3,339 rows for `pcb_9cf932f4…` |
| Availability — `ANKUR-CEMENT-SHEET-3-0MTR` (pickup_only) / 302001 (Rajasthan, in sheet) | `available:true`, `source:"pincode_default"`, `mode:"enforced"`, `pp_b167…` Basanwada |
| Availability — same SKU / 140001 (Punjab, in sheet) | `available:true`, `source:"pincode_default"`, `mode:"enforced"` |
| Availability — same SKU / 110001 (Delhi, not in sheet) | `available:false`, `reason:"no_coverage"`, `mode:"enforced"` |
| Availability — `ANKUR-CEMENT-SHEET-2-0MTR` (both) / 302001 vs 110001 | `available:true` `pincode_default` vs `available:false` `no_coverage` (delivery remains allowed by fulfilment policy) |
| Availability — `EPCOS-2-5-MFD` (unpinned both) / 380001 (Gujarat, in sheet) vs 110001 | `available:true` `pincode_default` vs `available:false` `no_coverage` |
| Availability — `ANKUR-CEMENT-SHEET-2-5MTR` (delivery_only) / 302001 | `available:false`, `reason:"pickup_not_offered"` |
| Live companion routing master export (`medusa exec`) | 7 rows, 0 defaults, 7 seller-wide route rows (500×6 + 336 = 3,336 pincodes), 17,136 bytes (matches upload) |
| Operator coverage GET (inside container) | `200`, `mode=enforced`, `rows=3336` |
| Logs / health | 0 error lines in medusa-api, medusa-worker, experience-api, event-workers; API health 200, storefront 200 |

## Rollback

- **One-call revert of the restriction** (restores defaults-based coverage, mode stays enforced,
  so every pincode resolves to Basanwada again):
  roll back batch `pcb_9cf932f40c684642810ff0cf4391896c` from the ops pickup-coverage console
  (`/v1/ops/pickup-coverage` → Rollback) or
  `POST /v1/ops/pickup-coverage/batches/pcb_9cf932f40c684642810ff0cf4391896c/rollback`.
- **Full revert to the pre-restriction state** (pilot + defaults): also restore
  `.env.bak-pickup-enforced-20261221T135955Z` to `.env` and recreate `experience-api` +
  `event-workers`.
- Product single pins were already cleared by the earlier seed; rolling back coverage restores
  the default coverage rows so no re-pinning is needed for the prior seeded state.
- Note: the snapshot for `pcb_9cf932f4…` contains the 3,339 rows; if a later coverage batch touches
  this seller, the rollback guard requires rolling that later batch back first.
