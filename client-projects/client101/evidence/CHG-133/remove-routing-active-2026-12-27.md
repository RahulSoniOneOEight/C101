# CHG-133 — Remove pickup_routing_active column / simplify single-CSV template

Date: 2026-12-27 · Lane E (local iteration B) · Branch `feat/simplify-pickup-template` ·
Status: implemented locally, unit/typecheck and production Validate-only file check passed;
**human production deploy + full-Minigold-CSV Apply authorized (`c2e450c0`); deploy/Apply pending
after review doc/state corrections**. Production remains on `bazarbee-prod-medusa:26c968d0-chg132r3`.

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

## Pending
- Correct docs/workflow/evidence findings above (in progress); recheck independent reviewer.
- Deploy CHG-133 candidate (server-built `428c66d4-chg133r1`) and Apply full Minigold CSV; verify
  post-deploy Validate-only/health/DB counts and record release evidence.
