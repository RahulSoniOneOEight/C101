# CHG-121 — Product Studio variants UX P0/P1/P2 + QC

Date: 2026-12-18 · Lane: E (production-bound, not deployed) · Status: implemented, locally
production-built and verified on a disposable real API/DB stack; awaiting deploy approval.
**Production was not modified.**

Implementation commit: `00d31e96` (`fix(product-studio): variant UX P0/P1/P2 - live add, options,
table, naming`) on `feat/product-media-upload`. Flow guide + Shopify benchmark:
`docs/implementation/product-variant-management.md`.

## Problem closed

A published/offered product (e.g. WONDER-CEMENT-PLUS) showed **Add variant disabled** with no route
to add a SKU, customers saw the `Default` variant label, the variants table lacked stock/B2B/status,
there was no option/combination helper, and the new-product create flow auto-published without
warning that variants/SKUs lock. Benchmark: Shopify Admin variants (options/values + generated
combinations, add variants to existing products, table/bulk edits, per-variant media).

## What changed

| Priority | Resolution |
|---|---|
| P0 | **Add variant on live products**: toolbar action opens accessible dialog (preselected existing offer seller, placeholder/SKU/details validation). Server endpoint `POST /admin/buildkart/product-studio/:id/variants` (+ vendor counterpart) creates variant + seller offer + inventory item + stock at `STUDIO_DEFAULT_STOCK` + Activity audit (`variant_added`); existing variants, SKUs, removals and options stay locked. Duplicate SKU and other 422s map inline. |
| P0 | **Pre-publish warning**: new-product Variants callout and helper explain saving publishes immediately and locks variant structure/SKUs. |
| P0 | **Actionable lock UX**: banner names exact trigger (`published and has 1 seller offer`), what stays editable and the Add variant route; disabled Add variant/SKU/seller carry explained reasons (`aria-describedby`, `title`). |
| P1 | **Option axes helper** (new/unlocked): up to 3 options, comma-separated values, Generate variants (≤100 combos) with readable titles (`25 kg / OPC 43`) preserving matching rows; read-only plain-language summary for locked option products; removed “Technical: legacy option axes” jargon. |
| P1 | **Table upgrade**: thumbnail, rename/duplicate warnings, SKU, Seller, Stock (ATP), B2C price, B2B/MOQ, Status (`Priced`/`Needs price`/`Incomplete` + detail tooltip), accessible Edit (`aria-label="Edit variant …"`, `aria-expanded`, `aria-controls`). |
| P1 | **Bulk actions** (unlocked direct rows): checkboxes + select all, bulk bar with Apply seller, Duplicate selected (disabled on option rows), Remove selected (never deletes last), Clear. |
| P1 | **No customer-facing `Default`**: new rows unnamed; UI save blocks empty/placeholder names and missing details; backend blocks placeholder names on new product create and live add (`variantNameIssue`); legacy Default rows warn “Rename — customers see this label” and block save. |
| P1 | **Seller lock**: seller select disabled when locked with explanation; server rejects seller changes with 409. |
| P2 | Cleaned duplicate heading/count; lock notice placed by toolbar; Activity timeline shows variant additions; **Duplicate as new product** clones a draft to `/products/new?view=variants` with blank SKUs; accessible dialog (aria-modal, Escape/backdrop) and variant-specific control labels. |

## Verification evidence

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (packages/api) | **pass** |
| `bun test src/lib/__tests__` (packages/api) | **140 pass, 0 fail** (452 expects, 13 files) — includes new `variantNameIssue` tests |
| `bunx tsc --noEmit -p tsconfig.app.json` (apps/admin) | **pass** |
| `bun test tests` (apps/admin) | **25 pass, 0 fail** (64 expects, 4 files) — new `product-variant-model.test.ts` |
| `bun run build` (apps/admin) | **pass** — `mercur-admin-B5WvDRa3.js` (8,502,977 bytes) |
| Playwright `product-studio-variant-qc.mjs` (mock API, production build) | **36 checks: 35 pass, 0 fail, 1 info**; `pageErrors: []`; `unhandled: []`; console only deliberate 422 |
| Playwright `category-fix-qc.mjs` regression (same build) | **108 checks: 104 pass, 0 fail, 4 info**; 0 page errors; 0 unhandled |
| Disposable real API/DB rehearsal | **50 passed, 0 failed**; temp stack removed; production untouched |

### Playwright Product Studio harness (`product-studio-variant-qc.mjs`)

- **A1–A16** published/offered product: lock banner trigger + Add variant path; Add variant enabled;
  all table columns; Default rename warning + Incomplete; Edit button accessible name/aria-expanded;
  seller+SKU disabled with explanations; row duplicate/remove hidden; dialog seller default, Default
  placeholder rejected, payload posted, success notice, 2 rows/Needs price; Activity note; duplicate
  SKU 422 inline; unsaved edits block Add variant.
- **B1–B13** new product: lock callout; no Default label; options editor + Generate variants → 4
  readable rows; bulk bar; duplicate disabled on option rows; remove-all guard; remove row +
  regenerate restores 4; bulk seller; SKU prefix `CEM-01..04`; per-row details; create payload carries
  2 options + 4 complete variants with option mappings; navigation to editor; direct-row bulk
  duplicate.
- **C1–C3** imported/option-based locks: imported read-only reason; plain-language option summary;
  option-based studio product explains single add unavailable.
- **D1–D2** Duplicate as new product opens `/products/new?view=variants` with copy title, 2 cloned
  variants, blank SKUs, original sellers retained.
- **E1** 390px no page-level horizontal overflow.
- Screenshots reviewed in `C:\Users\LENOVO\AppData\Local\Temp\opencode\prodstudiovariantsqc\`:
  `01-published-variants.png`, `02-published-variant-editor.png`,
  `03-add-variant-modal-error.png`, `04-after-add-variant.png`, `05-activity-after-add.png`,
  `06-dirty-guard.png`, `07-new-product-options-generated.png`,
  `08-new-product-ready-variants.png`, `10-imported-product-locked.png`,
  `11-duplicate-new-product.png`, `12-published-variants-390.png`.

### Disposable real API/DB rehearsal (`/tmp/qc-variant-rehearsal.sh`, 50/50)

Environment: isolated temp worktree at `00d31e96`, fresh `postgres:16-alpine` (`qc-var-pg`, DB
`qc_variant`), `redis:7-alpine`, Medusa API (`qc-var-api`, port 19012, `STUDIO_DEFAULT_STOCK=25`,
`MEDUSA_FF_RBAC=false`) seeded with `medusa exec ./src/scripts/seed.ts` (4 sellers, 198 offers).
Production containers/DB were not touched; stack + worktree removed after the run. Full log:
`C:\Users\LENOVO\AppData\Local\Temp\opencode\qc-variant-rehearsal-pass.log`.

Key assertions:

- Unauthenticated `POST .../variants` → **401**; missing seller → **422** (“Select a seller”);
  placeholder `Default` → **422** (“placeholder”); missing SKU → **422**; missing details → **422**;
  duplicate SKU → **422** (“already used on this product”).
- `POST /admin/buildkart/product-studio` → **201**, product `published`, `studio_managed:true`,
  1 variant, 1 offer, seller assigned.
- `POST /admin/buildkart/product-studio/:id/variants` (25 kg bag / `QC-VAR-25-<run>`) → **201**:
  2 variants, 2 offers; new variant id/title/seller; new offer for seller with 0 prices;
  Activity note `Added variant … (SKU QC-VAR-25-<run>) to a live product`; product remains published.
  DB truth: `product_variant` count 2 (new SKU/title exact), `offer` count 2 + offer for new variant,
  `inventory_level.stocked_quantity = 25`, `product_change_action` has `details->>'change' =
  'variant_added'` and matching SKU.
- Existing save route on the same live product: remove variant → **409** (`Adding or removing
  variants is locked…`); SKU change → **409** (`SKU changes are locked…`); seller change → **409**
  (`Seller changes are locked…`); name/details edit → **200** and persisted.
- Option product created with `Pack size` axis (1 option, 2 variants): single add → **409** (`uses
  variant options`).
- Imported seeded product (`studio_managed=false`): add → **409** (`Imported catalogue variants are
  read-only`).

## Files changed

- API: `packages/api/src/lib/product-studio-guard.ts` (`variantNameIssue`),
  `packages/api/src/lib/product-studio.ts` (`addStudioVariant`, new-product placeholder validation,
  seller reassignment lock), new routes
  `api/admin/buildkart/product-studio/[id]/variants/route.ts` and
  `api/vendor/buildkart/product-studio/[id]/variants/route.ts`, unit spec
  `product-studio-guard.unit.spec.ts`.
- Admin: `routes/product-studio/variant-model.ts` (pure lock/status/options helpers),
  `routes/product-studio/studio-form.tsx` (live add modal + endpoint wiring, options editor,
  upgraded table + bulk actions, placeholder-name validation, seller lock, duplicate product),
  `tests/product-variant-model.test.ts`.
- Docs: `docs/implementation/product-variant-management.md`, this evidence, `CHG-121.yaml`,
  `workflow-state.yaml`.

## Residual limitations

- Admin Product Studio is the implemented UI scope; the separate vendor-panel `studio-form.tsx`
  copy was not redesigned (its backend `POST /vendor/.../variants` route exists).
- Live-added variant stock uses `provisionOfferStock` with `STUDIO_DEFAULT_STOCK` (default 50) like
  new-product creation; the new offer starts unpriced and must be priced in Pricing before it can
  sell.
- Removing variants, changing existing SKUs, reassigning sellers and changing option axes on
  published/offered products stay locked (no approval-queue change request yet).
- Option-based products cannot add a single direct variant; create combinations up front.
- Duplicate as new product is a browser draft clone (clears SKUs/barcodes), not a server copy.
- Rehearsal ran with RBAC off (admin actor bridge); RBAC UI/route guards use existing
  `listing.update` / `acting-for-seller` checks.
- Not deployed. Deploy requires rebuilding `bazarbee-prod-medusa` (admin bundle + API) and explicit
  human approval.
