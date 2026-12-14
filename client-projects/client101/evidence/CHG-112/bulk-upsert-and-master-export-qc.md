# CHG-112 — Download master + bulk import upsert QC

Date: 2026-12-15 · Lane B (UI + API, no schema) · Status: implemented locally, not deployed.

## Request and decisions

- Add a **Download master** button: CSV of all SKUs with current data and status.
- Re-uploading the same SKU in a later bulk import should **update** it instead of failing.
- User choices: seller change = **move existing offer to new seller**; update scope = **all master
  columns**; blank cells keep the current value.

## What was built

### Download master

- `GET /admin/buildkart/product-export` (`packages/api/src/api/admin/buildkart/product-export/route.ts`)
  returns `product-master-YYYY-MM-DD.csv`.
- Columns (`lib/product-master-export.ts`):
  - data/import columns (same order as the template): product_title, card_subtitle, description,
    category, brand, manufacturer, model_number, product_type, hsn_code, unit_of_measure,
    image_url, tags, specifications, variant_name, variant_sku, variant_description,
    variant_image_url, seller, b2c_list_price, b2c_selling_price, **b2c_gst_inclusive**,
    b2b_list_price, b2b_selling_price, b2b_moq, b2b_tiers, stock_quantity, channel,
    image_file, variant_image_file;
  - status columns at the end: product_status, lifecycle_state, b2c_live, b2b_live,
    readiness_blockers, status_note (blocker messages).
- Values come from the Product Studio loader (title/specs/tags/variant/readiness), offer pricing
  loader (B2C), B2B loader, and current inventory level at the seller's stock location. Status
  columns are ignored on import.

### Upsert by SKU

- `packages/api/src/lib/product-bulk-update.ts`:
  - `planExistingSkuUpdate(row, snapshot, ctx)` — pure preflight used by both Validate and Apply:
    - blank cell → keep snapshot value; provided cell → replace;
    - B2C effective ladder: provided list/selling merged with current, selling ≤ list enforced,
      extra price rows preserved;
    - B2B: if any B2B cell provided, merge with current B2B terms when configured, or parse like
      create when not configured; validate with `validateB2bPricing`;
    - seller: single offer + different valid seller with a stock location and no existing offer
      for that (seller, SKU) → planned move; multiple offers with a new seller → row error;
    - stock_quantity validated as whole number; channel resolved; raw image_file rejected;
    - builds the full StudioSaveInput for the product.
  - `applyPlannedSkuUpdate` executes: optional `transferOfferToSeller` →
    `saveStudioProduct(..., productId, ...)` for product/variant/tags/specs/category/channel →
    `updateOfferPricing` (B2C) → `saveB2bPricing` → stock override when not already moved →
    `recordProductAuditChangeWorkflow` entry for seller moves.
  - `transferOfferToSeller`: validates target seller stock location and reserved stock, moves the
    inventory level to the new seller's location (same stocked quantity unless the row overrides
    it), updates `offer.seller_id` via the offer service (same offer id), dismisses/creates the
    inventory-item↔seller link and the product↔seller link (old product link removed only when
    no offer for the product remains with the old seller), then deletes the old inventory level.
- `product-import/route.ts`:
  - existing live variant SKU → update path (validate: `ready` + action `update`; apply:
    `updated` + product id);
  - new SKU → existing create path (now also honours `b2c_gst_inclusive`, default yes);
  - handle collision checks account for the row's own product; two rows for the same product
    may share its title;
  - totals now `{ rows, created, updated, ready, failed }`.
- Admin import page:
  - **Download master (SKU status)** button next to template downloads (GET export → download);
  - copy explains create-or-update and blank keeps current;
  - results badge shows `created · updated · ready · failed`; ready rows show
    "Will update existing SKU" / "Will create new product"; button says "Import / update N rows";
  - template now includes `b2c_gst_inclusive`.

## Verification

```
API unit tests (jest, 7 suites): 68 pass, 0 fail
  - product-bulk-update.unit.spec.ts: 13 tests (planner)
  - product-master-export.unit.spec.ts: 4 tests (formatters, CSV)
  - existing import/image/pricing/guard specs: 51 tests
API tsc --noEmit: exit 0
API build (medusa build + bundle-dashboards): exit 0
Admin build (tsc -b && vite build): exit 0
```

Playwright harness against the rebuilt admin bundle (API intercepted):

| Harness | Result |
|---|---|
| Existing CSV import flow (`product-import-ui-qc.mjs`) | 8/8 — render, templates, validate, apply, images/cleanup, guards, 0 errors |
| New master/upsert flow (`product-import-upsert-qc.mjs`) | 6/6 — Download master button → GET export → CSV download; export error surfaced; validate mixed update/create → `Will update existing SKU` / `Will create new product`, button `Import / update 2 rows`; payload carries `b2c_gst_inclusive`, seller, stock; apply shows `1 created · 1 updated`, badges and both Open product links; 0 errors |

Screenshots:

- `import-upsert-validate.png` — Import products page with Download master, mixed update/create results.
- `import-upsert-applied.png` — applied state with `1 created · 1 updated`.

## Production deployment (2026-12-15)

Approved by human-requester in chat. Rollout commits: `409d966e` (feature), `961aeb5c` (handle
collision only when title changes), `9c9d2c55` (old seller stock level cleanup via inventory
module soft-delete; comment-only tidy commit followed without behaviour change).

| Item | Value |
|---|---|
| Medusa image | `bazarbee-prod-medusa:9c9d2c55-bulk-upsert` |
| Previous | `bazarbee-prod-medusa:cffbf866-cleanup-invite` |
| Experience API | unchanged `cffbf866-invite` |
| Env backup | `.env.bak-chg112-20261214T190215Z` |
| Containers | medusa-api healthy, medusa-worker running, proxy restarted, restarts 0 |

### Live checks (new image, production)

- `GET /admin/buildkart/product-export`: `200`, **9251 ms**, 105,384 bytes, **35 columns**,
  **102 rows**, every row 35 cells, status columns + `b2c_gst_inclusive` present; all 102 live
  and published.
- Whole exported master `validate`: **102 rows → 102 ready, action `update`, 0 failed**
  (after `961aeb5c`; before it 2 EPCOS rows failed because "2.5 µF" and "25 µF" share a preview
  handle even though both products legitimately exist).
- Partial price validate (`ANKUR-CEMENT-SHEET-2-0MTR`, list/selling/GST only): ready `update`.
- Seller-move validate (`ANKUR-CEMENT-SHEET-2-0MTR`, PowerMax Depot → AquaFlow Supplies): ready
  `update`.
- **Round-trip apply** on `EPCOS-8MFD`: `200`, 1 updated, product id correct; DB snapshot before
  and after identical (offer id/seller, list 18000, price 15000, GST true, B2B list 16500,
  stock 25 at BuildMaster location, inventory-item seller link, product_seller, variant/product).
- **Seller move apply** on `EPCOS-8MFD` BuildMaster Supplies → AquaFlow Supplies: `200`,
  updated; same offer id; offer seller, inventory-item seller link and product_seller moved to
  AquaFlow; B2C price/list and B2B list preserved; AquaFlow level qty 25 live; old BuildMaster
  level soft-deleted.
- **Revert** AquaFlow Supplies → BuildMaster Supplies: `200`, updated; offer, links and
  product_seller back to BuildMaster; AquaFlow level soft-deleted; live BuildMaster level qty 25.
- Production-built admin bundle extracted from the running container: master/upsert harness
  **6/6**, existing CSV import harness **8/8**, page errors 0.
- Final state: `EPCOS-8MFD` is functionally identical to before the tests; soft-deleted level
  rows and audit entries remain as history.

## Post-deploy QC pass — export + import (2026-12-15)

### Export accuracy (live, all 102 rows)

- Header matches the 35 expected columns; 102 rows; 102 unique SKU+seller pairs.
- Every row compared against the commerce database: title, subtitle, description, category,
  brand/manufacturer/model/type/HSN/unit, image, variant fields, tags set, specifications set,
  seller, B2C list/selling/GST, B2B list/selling/MOQ/tiers, stock at seller location, status
  columns → **3,162 field checks, 0 mismatches**.
- Status summary: all 102 `published`, `b2c_live=yes`, `readiness_blockers=0`, `status_note`
  empty; `b2b_live=no` for all (B2B storefront channel not enabled — reflects readiness).
- Unauthenticated `GET /admin/buildkart/product-export` → `401 Unauthorized`.

### Import validation (live, validate mode, no writes) — 13/13 passed

1. Whole master → 102 rows, 102 ready `update`, 0 failed.
2. New SKU preflight → ready `create`.
3. Selling > list on update → rejected (`cannot exceed b2c_list_price`).
4. Invalid GST flag → rejected (`must be yes or no`).
5. Fractional stock → rejected (whole number).
6. Unknown category / seller / channel → all three reported.
7. B2B selling above existing list → rejected.
8. B2B tier below existing MOQ → rejected.
9. Duplicate SKU in one file → first ready, second failed (`appears more than once`).
10. Changed title colliding with another product's handle → rejected (`already used by`).
11. Partial price-only update with same value → ready `update`.
12. Empty rows → 422.
13. 501 rows → 422.
- DB after validation: 102 products / 102 variants / 102 offers unchanged; preflight SKU absent.
  (`LIKE 'QC-%'` finds only 2 pre-existing soft-deleted legacy QC variants from earlier sessions.)

### Live update + restore on `EPCOS-8MFD`

- Changed: list 180→190, selling 150→160, GST yes→no, B2B selling 140→150, MOQ 10→6,
  tiers → `6:150|12:145`, stock 25→30, subtitle, variant description.
- Validate: ready `update`; apply: 200, 1 updated; DB and Product Studio API reflected every
  change; offer id and seller unchanged; live stock level count 1 at 30.
- Reverted with the original master row: 200, 1 updated; DB state equals baseline exactly;
  fresh master export row equals the original row on all 35 fields (0 differing fields);
  Product Studio shows original prices/GST/B2B/subtitle/description.

### UI (production-built admin bundle extracted from running container)

- Master/upsert harness 6/6; existing CSV import harness 8/8; 0 page errors; screenshots reviewed.
- Live logged-in UI click-through was not performed (Cloudflare Access session expired); no gate
  bypass attempted.

## Residual

- Blank cells keep the current value and cannot clear fields; clearing stays in Product Studio.
- Seller move requires a single-offer SKU; multi-offer SKUs fail with a clear message.
- Download master runs the Product Studio loader per product (~9.3 s for 102 SKUs now); large
  catalogues may need a direct SQL export.
