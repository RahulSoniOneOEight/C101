# CHG-133 — Remove pickup_routing_active column / simplify single-CSV template

Date: 2026-12-27 · Lane E (local iteration B) · Branch `feat/simplify-pickup-template` ·
Status: **deployed and applied** — production runs `bazarbee-prod-medusa:428c66d4-chg133r1`
(source commit `428c66d4550f47bcefa99b71a2026e246875a19d`, docs/state fixes `2d9b6bab`);
full 14-row Minigold CSV applied via routing batch `pcb_2adf32dc2f0546458f73d5b11a2a3e81`
(14/14 updated, 6,672 Danpur SKU routes added, 0 removed); post-Apply verification passed.

## Trigger
User requested removing `pickup_routing_active` from the product CSV template/master so
`pickup_service_pincodes` is the only routing column. Also confirmed merge semantics: a product
row with pickup details + pincodes updates/creates only those pincodes for that seller/SKU and
leaves additional existing pickup routes for the same SKU/seller unchanged.

## Changes
- `product-import-single-csv.ts`
  - `PRODUCT_PICKUP_ROUTING_COLUMNS` now only `["pickup_service_pincodes"]`.
  - Product CSV routing rows always map to `active: "yes"`; removed column is ignored when
    value is `yes`/true/1/active, and a legacy `no` is not converted into a route.
- `product-import/route.ts`
  - Removed `pickup_routing_active` from `ImportRow` type.
  - Legacy sheet `pickup_routing_active=no` is rejected with explicit message to use the routing
    console; such a row contributes no routing entry.
- `product-master-export.ts`
  - No `pickup_routing_active` in master columns/cells (master now 52 columns).
  - Master exports only active explicit SKU coverage on active points; inactive coverage is
    omitted so re-import cannot reactivate it.
- `apps/admin/src/routes/products/import/page.tsx`
  - Template now 44 columns; removed active column and SAMPLE value; help text says every routing
    row is active, merge leaves other existing routes, and route deactivation/removal is in the
    routing console.
- Tests updated: helper active default/legacy no, route rejection of legacy no, additive merge
  preserving an existing seller/SKU pincode route, export no active column and inactive coverage
  omitted, delivery_only export no active field. Full Jest: **21 suites / 241 tests pass**;
  Bun: **3 suites / 31 tests pass**; API `tsc --noEmit` and admin `tsc -b` pass.
- Docs updated: `docs/implementation/single-csv-pickup-routing-2026-12-27.md` and the older flow
  doc note.

## Merge behavior verified
- New route unit test seeds an existing SKU-specific route `302010` plus seller-wide coverage,
  then applies a CSV adding `302011` (primary row) and `302012` (routing-only repeat). Routing
  write is mode `merge` and contains only `302011` and `302012`; existing `302010` and seller-wide
  rows are not deleted/sent for replacement.

## Minigold CSV update (local file, not yet applied in production)
- File: `D:\Downloads\Tyre@minigold.csv`
- Backup: `D:\Downloads\Tyre@minigold.backup-before-danpur-routing.csv`
- 52 columns (status columns preserved; `pickup_routing_active` removed), 14 data rows:
  - 2 primary product rows (corrected hyphen SKUs) with Danpur pickup details + first pincode chunk.
  - 6 additional routing-only repeat rows per SKU (all product/commerce/fulfilment cells blank)
    for the remaining pincode chunks.
  - Danpur details: `Arihant Traders,Danpur`; `Opp.Icici Bank`; `MainRoad Danpur`; `Banswara`;
    `Rajasthan`; `327001`; hours `10:00-17:00`.
  - Pincodes: all **3,336** currently active seller-wide coverage pincodes, sorted and split into
    7 chunks per SKU `[500,500,500,500,500,500,336]`. No new pincodes added; exact SKU+buyer
    pincode routes override the seller-wide Basanwada routes only for those 3,336 pincodes.
- **Production Validate-only** of the exact 14 CSV rows against currently live code (which still
  contains the old column handling but accepts missing column as active):
  HTTP 200, rows 14, **ready 14/14, failed 0**, actions `update 2`, `route 12`, routing applied null.
  No production writes/Apply performed.

## Independent review (revision 1)
- Reviewer verdict: **BLOCK — documentation/governance-state inconsistency only; no functional
  code defect found.**
- Reviewer verified template 44 / master 52 / UI no active column, legacy `pickup_routing_active=no`
  rejected with no routing entry, merge semantics preserve existing routes, inactive coverage
  omitted from export, Minigold 14-row CSV has 52 cols + 3,336 unique pincodes per SKU, full Jest
  241 tests and typechecks pass.
- Findings: doc still said export includes inactive rows and master 53 columns (fixed); workflow
  state/evidence still showed production unauthorized (updated for `c2e450c0`); optional low notes
  on legacy `y` active token (no longer accepted; fail-closed) and test coverage of active coverage
  on an inactive point.
- Reviewer reran checks but did not access production/Docker; candidate build and release evidence
  remain gates.

## Production authorization (received)
- Human answered **“Deploy template + Apply Minigold CSV”** and then **“Apply full CSV including
  product fields”** on 2026-12-27. This authorizes:
  1. deploying CHG-133 column removal to production (`medusa-api`/`medusa-worker` only), and
  2. applying the full regenerated 14-row Minigold CSV, including its product fields (titles,
     descriptions, prices/tiers, stock, images) and Danpur SKU routing for the 3,336 existing
     serviceable pincodes per SKU.
- Pre-Apply comparison confirmed the full CSV will change current Minigold product fields
  (e.g. MG44 B2C 1699/1499 → file 1600/1350; MG49 selling 1400 → 1360); user explicitly approved
  full CSV including product fields after being shown this difference.
- Expected Apply: 14 rows ready/applied (2 update +12 route), `coverage_upserted=6672`,
  `coverage_removed=0`; seller-wide Basanwada 3,336 routes remain. Separate rollback via routing
  batch and DB backups.

## Independent review recheck
- Reviewer verdict at `2d9b6bab`: **PASS** — all three Medium/High documentation/state findings
  resolved; no remaining Medium/High inconsistency. Code commits unchanged (`428c66d4`/`c2e450c0`).
- Low residuals recorded (non-blocking): legacy active token `y` now rejected fail-closed; no unit
  test specifically for active coverage attached to an inactive point; doc cosmetic plural
  "pickup routing columns".

## Candidate build and verification (server-side)
- Release worktree: `/opt/bazarbee-production/release-428c66d4` at
  `428c66d4550f47bcefa99b71a2026e246875a19d`; build log
  `/opt/bazarbee-production/artifacts/build-428c66d4-chg133r1.log` (05:07:19Z–05:15:03Z).
- Image: `bazarbee-prod-medusa:428c66d4-chg133r1`, ID
  `sha256:a26b748907155882ec0d3930b630d180426b707a7e6552b6189059983f1b01df`, amd64, 1,803,750,803 bytes.
- Static image verification: admin bundle `mercur-admin-UVx6MPIP.js` (8,533,843 bytes) has new help
  text + "Every routing row in this CSV is active", no `pickup_routing_active` template/help entry,
  no routing-file upload input; built route rejects legacy `pickup_routing_active`; master export
  has no active cell; single-CSV helper emits `active: "yes"`.
- Backups before deploy: `.env.bak-chg133-20261227T051546Z`,
  `artifacts/buildkart-before-chg133-20261227T051546Z.dump` (2,583,547 bytes),
  `artifacts/buildkart_experience-before-chg133-20261227T051546Z.dump` (862,129 bytes);
  baseline counts commerce `674|679|1|1902`, Experience `3|3350|8`.

## Production deploy
- Switch window 2026-12-27T05:16:15Z–05:16:36Z: `PROD_MEDUSA_IMAGE` set to
  `bazarbee-prod-medusa:428c66d4-chg133r1` (pre-switch env backup
  `.env.bak-chg133-preswitch-20261227T051615Z`); only `medusa-api` and `medusa-worker` recreated;
  API reached `running|healthy`, worker running. `experience-api`, `event-workers`, `web`, `flutter`
  unchanged. Rollback image: `bazarbee-prod-medusa:26c968d0-chg132r3`.
- Running image statics rechecked after deploy (same results as candidate verification).

## Post-deploy Validate-only checks (before Apply; zero writes)
- `A-covered-two-minigold`: HTTP 200, ready 2/2, failed 0.
- `B-uncovered-two-minigold`: HTTP 200, failed 2/2 with "active covered pickup point" error.
- `C-full-master`: 52 columns (no `pickup_routing_active`), 108 rows, ready 108/108, failed 0,
  14 default routing rows, applied null.
- `D-single-csv-multi-point`: ready 2, failed 0, actions `update,route`, routing valid 2,
  pincodes 2, applied null.
- `E-legacy-active-no-rejected`: ready 0, failed 1 with message "pickup_routing_active is no longer
  supported in the product CSV; deactivate routes in the routing console. Remove the column or set
  it to yes."; no routing entry (`routing: null`).
- `F-legacy-active-yes-accepted`: ready 1, failed 0, routing valid 1, pincodes 1, applied null.
- Seller-wide active coverage rows: 3,336; active seller-wide point `pp_b167287577d743de9ec3f68decdcab8e`.

## Production Apply (authorized full CSV including product fields)
- Pre-apply validate of exact 14 CSV rows: ready 14/14, failed 0, routing rows 14 valid 14,
  pincodes 6,672, actions `update` ×2 + `route` ×12, applied null.
- Apply request (`mode: apply`, `approved_rows: 2..15`): HTTP 200, totals rows 14, **updated 14,
  failed 0**; routing mode `merge`; applied `{ batch_id: "pcb_2adf32dc2f0546458f73d5b11a2a3e81",
  points_created: 0, points_reused: 1, coverage_upserted: 6672, coverage_removed: 0,
  pins_cleared: 0 }`; all 14 routing results `applied`; no errors/warnings.
- Pickup point: existing Danpur `pp_129ada01722d40b69ffd04243f5606d8`
  (`Arihant Traders,Danpur`, `Opp.Icici Bank`, `MainRoad Danpur`, Banswara, Rajasthan, 327001,
  10:00-17:00) reused; no new point created; all 3 points still present.

## Post-Apply verification
- DB counts (Experience): `pickup_point=3`, `pickup_coverage=10022`, `pickup_upload_batch=9`.
  Coverage breakdown: 3,336 seller-wide active + 6,672 SKU+pincode active + 14 SKU default active +
  0 inactive. Commerce counts unchanged: `674|679|1|1902`.
- Seller-wide coverage unchanged: 3,336 distinct pincodes → `Arihant Trader Basanwada`
  (`pp_b167287577d743de9ec3f68decdcab8e`).
- Minigold SKU coverage: `MINIGOLD_3.00-18_REAR_MG44` = 3,336 distinct pincodes → Danpur;
  `MINIGOLD_3.00-18_REAR_MG49` = 3,336 distinct pincodes → Danpur.
- Set comparison vs seller-wide: missing 0, extra 0 for both SKUs; not-Danpur 0 for both SKUs.
- Upload batch row: `pcb_2adf32dc2f0546458f73d5b11a2a3e81`, mode `merge`, status `committed`,
  rows 14/14 valid/0 error, points_upserted 0, coverage_upserted 6,672, coverage_removed 0,
  uploaded_by `user_01M820V9SNDSD4NYW3CSTFMS09`, metadata `{"kind":"pickup_routing","source":"product_import"}`.
- Master export after Apply: **52 columns**, 120 rows, Validate-only ready 120/120 failed 0,
  routing totals rows 28 valid 28 invalid 0 route_rows 14 default_rows 14 pincodes 6,672,
  applied null. Each Minigold SKU has 7 master rows (1 primary + 6 routing-only), all Danpur
  pickup fields, pincode ranges expanding to exactly the 3,336 seller-wide pincodes.
- Product fields: variant/offer-level values match the CSV per SKU — MG44 B2C list/selling
  `1600/1350`, B2B `1600/1350`, tiers `5:1280|10:1270|20:1260`, stock 50, fulfilment `both`,
  variant name MG44; MG49 B2C `1600/1360`, B2B `1600/1360`, tiers `5:1290|10:1280|20:1270`,
  stock 50, fulfilment `both`, variant name MG49; image URLs per SKU match CSV.
- Shared-product note: both SKUs are variants of one product
  `prod_01MACVP82FZ6GMXG52XQ3MZCEK`, so product-level fields take the last applied row (MG49):
  `product_title` "Minigold Tyre MG49 3.00*18 Tyre Tube", `model_number` "MG49 3.00*18 TyreWith tube",
  `description` "3.00*18", `hsn_code` 40114010, `specifications`
  `Ply=6|Ring no=18|Grip=Reguler|Sutaible=Bike's Witch have 18" Wheel Ring` (separator whitespace/
  trailing pipe normalized). Blank CSV cells kept existing values: `product_type` "Bike Tyre",
  per-variant `variant_description`, `image_file_*`/`video_file`. This is the expected
  last-write-wins result of applying two different product titles to one shared product.
- Health/security/logs: public API 200, storefront 200, app 200, ops 302; unauth import 401,
  unauth coverage 403; error/exception/fatal lines since deploy: medusa-api 0, medusa-worker 0.

## Rollback notes
- Code: set `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:26c968d0-chg132r3`, run
  `docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps medusa-api medusa-worker`.
- Data: experience backup `artifacts/buildkart_experience-before-chg133-20261227T051546Z.dump`
  contains pre-Apply state; `pickup_coverage_history` snapshot for batch
  `pcb_2adf32dc2f0546458f73d5b11a2a3e81` records pre-batch coverage. The new 6,672 Minigold
  pincode routes are additive only (seller-wide Basanwada rows untouched); deleting that batch's
  rows restores pre-Apply routing.

## Remaining notes / follow-ups
- If MG44's own title/model should appear on the shared product, it must be set via a single
  product edit (admin or a master row where both SKUs agree); the two CSV rows cannot set different
  product-level titles on one product.
- Low residuals from review remain tracked (legacy `y` token fail-closed; optional inactive-point
  export test; doc cosmetic wording).
