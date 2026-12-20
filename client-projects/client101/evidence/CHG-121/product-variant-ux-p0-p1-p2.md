# CHG-121 — Product Studio variants UX P0/P1/P2 + QC (admin + vendor)

Date: 2026-12-18 · Lane: E (production-bound) · Status: implemented, QC passed, **deployed to
production and verified on 2026-12-20** in `bazarbee-prod-medusa:f5aefb23-fulfil` (commit
`f5aefb23`). Deployment record: `docs/implementation/production-release-f5aefb23-2026-12-20.md`.

Implementation commits on `feat/product-media-upload`: `00d31e96` (initial admin UX + API),
`be9042d6` (vendor panel parity, zero-stock live add, inline table editing/row-click, compact status
strip, unpublish caveat). Flow guide + Shopify benchmark:
`docs/implementation/product-variant-management.md`.

## Problem closed

A published/offered product (e.g. WONDER-CEMENT-PLUS) showed **Add variant disabled** with no route
to add a SKU, customers saw the `Default` variant label, the variants table lacked stock/B2B/status,
there was no option/combination helper, and the new-product create flow auto-published without
warning that variants/SKUs lock. Admin and seller-panel Product Studio both had the old UI. Benchmark:
Shopify Admin variants (options/values + generated combinations, add variants to existing products,
table/bulk edits, per-variant media).

## What changed

| Priority | Resolution |
|---|---|
| P0 | **Add variant on live products (admin + vendor)**: toolbar action opens accessible dialog. Admin preselects the existing offer seller; vendor omits seller picker and explains own-seller ownership. Placeholder/SKU/details validated. Server endpoint `POST /admin/buildkart/product-studio/:id/variants` (+ vendor counterpart) creates the variant, seller offer and inventory item with **zero stock** (no inventory level provisioned) and writes an Activity audit (`variant_added`). Existing variants, SKUs, removals and options remain locked; duplicate SKU/422s map inline. |
| P0 | **Pre-publish warning**: new-product Variants callout and helper explain saving publishes immediately and locks variant structure/SKUs. |
| P0 | **Actionable lock UX**: banner names exact trigger (`published and has 1 seller offer`), says what stays editable, explains Add variant and states that **unpublishing does not remove seller offers** so existing SKUs stay locked. Disabled Add variant/SKU/seller carry described explanations (`aria-describedby`, `title`). |
| P1 | **Option axes helper** (new/unlocked, admin + vendor): up to 3 options, comma-separated values, Generate variants (≤100 combos), readable titles (`25 kg / OPC 43`), matching rows preserved; plain-language read-only summary for locked option products; “Technical: legacy option axes” jargon removed. |
| P1 | **Table upgrade (admin + vendor)**: thumbnail, **inline-editable Variant name** (with rename/duplicate warnings), SKU (**inline input on unlocked rows**, locked text otherwise), Seller, Stock (ATP), B2C price, B2B/MOQ, Status (`Priced` / `Needs price` / `Incomplete` + tooltip), accessible Edit (`aria-label`, `aria-expanded`, `aria-controls`), **row click opens editor** (interactive controls excluded). |
| P1 | **Bulk actions** (unlocked): checkboxes + select-all, bulk bar with Apply seller (admin only), Duplicate selected (disabled for option-generated rows), Remove selected (never deletes last), Clear. |
| P1 | **No customer-facing `Default`**: new rows unnamed; UI save blocks empty/placeholder names and missing details; backend rejects placeholder names on new product create and live add (`variantNameIssue`); legacy Default rows warn “Rename — customers see this label” and block save. |
| P1 | **Seller lock**: seller select disabled when locked with explanation; server rejects seller changes on published/offered products with 409. |
| P2 | **Compact status strip** at top of Variants (`Published`/`Not saved` · variants · priced offers · structure state); duplicate inner heading/count removed; lock notice by toolbar; helper line under Add variant. |
| P2 | **Activity timeline**: variant additions appear with audited note; **Duplicate as new product** clones a draft to `/products/new?view=variants` with copy title + blank SKUs (admin + vendor). |
| P2 / parity | **Vendor/seller Product Studio UI ported**: same variant UX minus admin seller reassignment; vendor endpoint shares `addStudioVariant`; dialog states own seller + zero stock. |
| Decision | Destructive variant changes (remove, SKU rename, seller reassignment, option changes) remain locked. P0 minimum-viable allowed this; no automated approval-queue change flow is shipped because mutating/deleting live SKUs/offers risks historical orders, offers and inventory links and needs a separate governed archive/transfer design. |

## Verification evidence

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (packages/api) | **pass** |
| `bun test src/lib/__tests__` (packages/api) | **140 pass, 0 fail** (452 expects, 13 files) |
| `bunx tsc --noEmit -p tsconfig.app.json` (apps/admin) | **pass** |
| `bun test tests` (apps/admin) | **25 pass, 0 fail** (65 expects, 4 files) |
| `bun run build` (apps/admin) | **pass** — `mercur-admin-DRdUD-Jn.js` (8,504,734 bytes) |
| `bunx tsc --noEmit -p tsconfig.app.json` + `bun run build` (apps/vendor) | **pass** — `mercur-vendor-tnC9D1kd.js` (7,659,457 bytes) |
| Playwright admin `product-studio-variant-qc.mjs` | **40 checks: 39 pass, 0 fail, 1 info**; 0 page errors; 0 unhandled; only deliberate 422 console log |
| Playwright vendor `vendor-product-variant-qc.mjs` | **19 checks: 19 pass, 0 fail**; 0 page errors; 0 console errors; 0 unhandled |
| Playwright category regression `category-fix-qc.mjs` | **108 checks: 104 pass, 0 fail, 4 info**; 0 page errors; 0 unhandled |
| Disposable real API/DB rehearsal | **51 passed, 0 failed**; zero stock verified in DB; temp stack removed; production untouched |

### Admin Playwright coverage (`product-studio-variant-qc.mjs`, 40 checks)

- **A1–A17** published/offered product: lock banner trigger + Add variant path + unpublish caveat;
  **A2b** status strip (`Published · 1 variant · 1 of 1 offer priced · Structure locked`); columns
  Variant/SKU/Seller/Stock/B2C/B2B+MOQ/Status; inline name `Default` + rename warning + Incomplete;
  **A5b** row click opens editor; Edit label/aria-expanded; seller+SKU disabled with explanations;
  row Duplicate/Remove hidden; dialog default seller, zero-stock copy, placeholder rejected, payload
  posted, success notice, 2 rows/Needs price; Activity note; duplicate SKU 422 inline; unsaved edits
  block Add; **A17** inline name edit clears warning + dirty.
- **B1–B13** new product: lock callout; no Default label; status strip `Not saved`; options editor +
  Generate → 4 readable inline title values (`25 kg / OPC 43` …); bulk bar; option-row duplicate
  disabled; remove-all guard; remove + regenerate restores 4; bulk seller; SKU prefix `CEM-01..04`
  in inline inputs; **B9b** inline SKU edit (`CEM-04X`) reaches payload; per-row details; create
  payload 2 options + 4 variants with mappings; navigation; direct-row bulk duplicate starts unnamed.
- **C1–C3** imported/option-based locks; plain-language option summary; no developer jargon;
  option-based studio product explains single add unavailable.
- **D1–D2** duplicate product opens `/products/new?view=variants`; copy title, 2 variants, blank SKUs,
  sellers kept.
- **E1** 390px no page-level horizontal overflow.

### Vendor Playwright coverage (`vendor-product-variant-qc.mjs`, 19 checks)

- **V1–V10** published/offered vendor product: status strip; lock banner trigger + unpublish caveat;
  own-seller/stock/B2C/status columns; Add variant enabled; row click opens editor (SKU locked,
  own-seller note); modal has no seller picker, explains own seller + zero stock, rejects
  placeholder, posts title/SKU/details without `seller_id`; success refresh `Needs price`; Activity
  note; inline name edit on locked row.
- **V11–V17** vendor new product: publish-lock callout + unnamed warning; options generator 4 rows;
  bulk bar without seller reassignment; Fill blank SKUs `VSKU-01..04`; details; Overview
  title/category; create payload 2 options + 4 variants; navigation to editor.
- **V18–V19** duplicate as new product opens `/products/new?view=variants` with copy draft + blank
  SKUs; 390px no page-level horizontal overflow.

Screenshots reviewed:
- Admin `C:\Users\LENOVO\AppData\Local\Temp\opencode\prodstudiovariantsqc\`:
  `01-published-variants.png`, `02-published-variant-editor.png`,
  `03-add-variant-modal-error.png`, `04-after-add-variant.png`, `05-activity-after-add.png`,
  `06-dirty-guard.png`, `07-new-product-options-generated.png`,
  `08-new-product-ready-variants.png`, `10-imported-product-locked.png`,
  `11-duplicate-new-product.png`, `12-published-variants-390.png`.
- Vendor `C:\Users\LENOVO\AppData\Local\Temp\opencode\vendorvariantsqc\`:
  `01-vendor-published-variants.png`, `02-vendor-variant-editor.png`,
  `03-vendor-after-add-variant.png`, `04-vendor-new-product-ready.png`,
  `05-vendor-duplicate.png`, `06-vendor-390.png`.

### Disposable real API/DB rehearsal (51/51)

Environment: isolated temp worktree `qc-variant-be9042d6`, fresh `postgres:16-alpine` (`qc-var-pg`,
DB `qc_variant`), `redis:7-alpine`, Medusa API (`qc-var-api`, port 19012, `MEDUSA_FF_RBAC=false`)
seeded with `medusa exec ./src/scripts/seed.ts` (4 sellers, 198 offers). Production
containers/DB untouched; stack + worktree removed after the run. Full log:
`C:\Users\LENOVO\AppData\Local\Temp\opencode\qc-variant-rehearsal-pass-be9042d6.log`.

Key assertions:

- Unauthenticated `POST .../variants` → **401**; missing seller → **422** (“Select a seller”);
  placeholder `Default` → **422** (“placeholder”); missing SKU → **422**; missing details → **422**;
  duplicate SKU → **422** (“already used on this product”).
- `POST /admin/buildkart/product-studio` → **201**, product `published`, `studio_managed:true`,
  1 variant, 1 offer, seller assigned.
- Live add `25 kg bag` / `QC-VAR-25-<run>` → **201**: 2 variants, 2 offers; new variant
  id/title/seller; new offer for seller with 0 prices; Activity note `Added variant …`; product
  stays published. DB truth: `product_variant` count 2 (new SKU/title exact), `offer` count 2 +
  offer for new variant, **inventory item exists (1) and zero inventory levels provisioned**,
  `product_change_action` has `details->>'change' = 'variant_added'` and matching SKU.
- Existing save route: remove variant → **409**; SKU change → **409**; seller change → **409**
  (`Seller changes are locked…`); name/details edit → **200** persisted.
- Option product (`Pack size` axis, 2 variants): single add → **409** (`uses variant options`).
- Imported product (`studio_managed=false`): add → **409** (`Imported catalogue variants are
  read-only`).

## Files changed

- API: `packages/api/src/lib/product-studio-guard.ts` (`variantNameIssue`),
  `packages/api/src/lib/product-studio.ts` (`addStudioVariant` with zero-stock provisioning, new
  product placeholder validation, seller reassignment lock), new routes
  `api/admin/buildkart/product-studio/[id]/variants/route.ts` and
  `api/vendor/buildkart/product-studio/[id]/variants/route.ts`, unit spec
  `product-studio-guard.unit.spec.ts`.
- Admin: `routes/product-studio/variant-model.ts`, `routes/product-studio/studio-form.tsx`,
  `tests/product-variant-model.test.ts`.
- Vendor: `routes/product-studio/variant-model.ts` (copy of the pure helper),
  `routes/product-studio/studio-form.tsx` (variant UX parity).
- Docs: `docs/implementation/product-variant-management.md`, this evidence, `CHG-121.yaml`,
  `workflow-state.yaml`.

## Residual limitations

- Destructive variant changes (remove, SKU rename, seller reassignment, option changes) stay locked;
  no automated approval-queue change request is shipped (decision above). Unpublishing does not
  unlock them because seller offers remain.
- Zero stock on live add: the new offer's inventory item has no inventory level; operator must set
  B2C price in Pricing and provision stock in Inventory before storefront visibility.
- Option-based products cannot add a single direct variant; create combinations up front.
- Duplicate as new product is a browser draft clone (clears SKUs/barcodes), not a server copy.
- Vendor helper file duplicated from admin; keep in sync until shared UI package. Real DB rehearsal
  exercised the admin route; vendor route covered by typecheck/build + vendor UI harness.
- Rehearsal ran with RBAC off (admin actor bridge `super_admin`); routes use existing
  `listing.update` / `acting-for-seller` checks.
- Deployed to production on 2026-12-20 (human-authorized "can update and make live") as part of
  the combined `f5aefb23` bundle: `bazarbee-prod-medusa:f5aefb23-fulfil` with admin + vendor bundles
  and API routes; pin guard OK, containers healthy. See
  `docs/implementation/production-release-f5aefb23-2026-12-20.md`.
