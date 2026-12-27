# CHG-133 — Remove pickup_routing_active column / simplify single-CSV template

Date: 2026-12-27 · Lane E (local iteration B) · Branch `feat/simplify-pickup-template` ·
Status: implemented locally, unit/typecheck and production Validate-only file check passed;
**production code deploy and production Apply pending human approval**.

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

## Pending
- Build/rehearse production candidate and independent review of CHG-133 diff.
- Human authorization to deploy CHG-133 template/code change to production.
- Separate explicit approval before applying the regenerated Minigold CSV in production (this would
  write SKU-specific Danpur coverage for 3,336 pincodes per Minigold SKU; no seller-wide routes
  are removed).
