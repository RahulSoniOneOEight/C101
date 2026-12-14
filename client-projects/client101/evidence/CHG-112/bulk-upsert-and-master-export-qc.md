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

## Residual / not yet verified live

- Nothing was deployed. Production still runs the old import route (existing SKUs rejected) and has
  no export endpoint.
- The seller-move execution path against the real database (offer seller update, remote link
  dismiss/create, inventory level move, product seller links) has not been run yet; the pure
  planner is unit-tested. First live run should be one controlled SKU row and then verified in
  Product Studio + storefront + seller portal.
- Blank cells keep the current value and cannot clear fields; clearing stays in Product Studio.
- Seller move requires a single-offer SKU; multi-offer SKUs fail with a clear message.
- Download master runs the Product Studio loader per product (~102 SKUs now); check duration on
  production after deploy.
