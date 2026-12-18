# Product catalogue variants — flow, UX hardening and Shopify benchmark

Date: 2026-12-18 - Change: CHG-121 - Surface: Admin **Catalog → Products** (Product Studio) + Product Studio API

This page records how variants work after the P0/P1/P2 variant-UX work, what was benchmarked against
Shopify, and the evidence behind it. Production was **not** modified by this change; release requires
a rebuilt `bazarbee-prod-medusa` image and human approval.

## How to add a variant

### A. New product (before the first save)
1. **Catalog → Products → Create product** (`/products/new`).
2. Open the **Variants & offers** view (step 6, **Variants**).
3. Add variants in either way:
   - **One row at a time**: **Add variant** creates an editable row. Fill customer-facing name, SKU,
     seller, details and optional media.
   - **Option axes (optional)**: define up to 3 options (e.g. `Pack size: 25 kg, 50 kg` and
     `Grade: OPC 43, OPC 53`) and click **Generate variants** to create the combinations (up to 100).
     Matching rows keep their SKU/seller/details when regenerating.
4. Use row checkboxes for bulk **Apply seller**, **Duplicate selected** (direct rows only) and
   **Remove selected**. Use **SKU prefix** + **Fill blank SKUs** for unique SKUs.
5. Complete **Product details** (name, category), then **Create product**.

> Variant rows must have a real customer-facing name — empty, `Default`, `Unnamed variant` and
> `Variant N` placeholders are rejected on save and by the API. Examples: `50 kg bag`, `OPC 43`.

**Important:** saving a new admin product publishes it immediately and provisions its seller offers.
Variant structure, SKUs and options lock at that point. The Variants section shows a pre-publish
callout listing what locks so all pack sizes/grades should be added up front.

### B. Existing product (published or with seller offers) — Add variant
1. Open the product → **Variants & offers → Variants**.
2. Click **Add variant**.
3. In the dialog enter:
   - **Variant name** (customers see it; placeholders rejected)
   - **Variant SKU** (must not exist anywhere in the catalogue or on this product)
   - **Seller** (admin only; owns the new offer) — defaults to the existing offer's seller
   - **Variant details**
4. Submit. The new variant is created through the governed endpoint
   `POST /admin/buildkart/product-studio/:id/variants` (seller panel counterpart:
   `POST /vendor/buildkart/product-studio/:id/variants`), which:
   - creates the variant (`manage_inventory: false`);
   - creates the seller offer and inventory item with **zero stock** — no inventory level is
     provisioned by this endpoint; stock is provisioned explicitly through Inventory / Tryton;
   - records an audited `UPDATE` entry (`change: "variant_added"`) shown in **Activity**;
   - returns the refreshed product.
5. The new offer starts **unpriced** and shows status **Needs price**, and the row stock shows `—`
   until stock exists. Go to **Pricing** (step 7) to set its B2C list/selling price and provision
   stock in **Inventory**. It stays hidden from the storefront until it has a positive price and
   stock.

**Still locked on purpose:** removing an existing variant, changing an existing SKU, reassigning a
variant's seller, and changing option axes on a published/offered product are rejected (UI + API).
**Decision (CHG-121):** the P0 minimum-viable scope allows keeping these destructive changes locked;
no automated approval-queue variant-change flow is shipped. Removing or renaming a live SKU/offer
that may be referenced by historical orders, seller offers and inventory items needs a separate
governed change design (archive/transfer semantics + finance/order checks), so the lock remains and
the banner explicitly tells operators that unpublishing does not remove seller offers. Imported
catalogue products (`studio_managed: false`) remain structurally read-only. Option-based products
cannot receive a single direct variant — create the combinations up front or use a new product.

### C. Duplicate as new product
On an existing product's edit page (admin console and seller panel), **Duplicate as new product**
clones title (`… (copy)`), details, specs, tags, options and variants into the new-product draft at
`/products/new?view=variants`, clearing SKUs/barcodes so unique new SKUs are assigned before saving.
It opens on the Variants view with a notice that saving publishes the new listing.

## P0 / P1 / P2 improvements implemented

| Priority | Change |
|---|---|
| **P0** | **Governed Add variant on live/offered products**: enabled in the Variants toolbar, opens an accessible dialog (seller defaults to the current offer seller), validates name/SKU/details, calls the new server endpoint, closes on success, opens the new variant editor, refreshes variants/offers/activity, and records Activity. Super-admin/relevant permissions (`listing.update`, `acting-for-seller` when assigning a seller) enforced in the admin route. |
| **P0** | **Pre-publish warning**: new products show a callout at the Variants section and helper text under the toolbar explaining that saving publishes and locks variant structure/SKUs. |
| **P0** | **Actionable lock UX**: banner derives the exact trigger(s) (`This product is published and has 1 seller offer.` / `This product is published.` / `This product has N seller offers.`), says what stays editable, explains the Add variant path and states that **unpublishing does not remove seller offers**, so existing SKUs stay locked. Disabled Add variant buttons carry a reason + `aria-describedby`; SKU/seller inputs are disabled with explanations. |
| **P1** | **Option axes helper** (new/unlocked studio products): up to 3 options with comma-separated values, `Generate variants` (Cartesian product ≤ 100), readable titles (`25 kg / OPC 43`), matching rows preserve data. Locked option products show a plain-language read-only summary; the “Technical: legacy option axes” jargon block is gone. |
| **P1** | **Upgraded variants table**: thumbnail, Variant (**inline editable name input** with rename/duplicate-combination warning), SKU (**inline editable on unlocked rows**, locked text elsewhere), Seller, **Stock** (`ATP`, Tryton via inventory summary), **B2C price**, **B2B / MOQ**, **Status** (`Priced` / `Needs price` / `Incomplete` with reason tooltip), accessible **Edit** action (`aria-label="Edit variant …"`, `aria-expanded`, `aria-controls`), and **row-click** opens the editor panel (clicks on inputs/buttons are ignored). |
| **P1** | **Bulk actions** (unlocked direct rows): per-row + select-all checkboxes, bulk bar with **Apply seller**, **Duplicate selected** (disabled for option-generated rows), **Remove selected** (never deletes the last variant), Clear selection. |
| **P1** | **No more “Default” customer label**: new rows start unnamed; UI save requires every variant to have a customer-facing name and details; backend rejects placeholder/empty names on new-product creation and on live add; legacy `Default` rows show “Rename — customers see this label” and block save until renamed. `variantNameIssue` in the API and `variantNameError` in the admin share the same placeholder list. |
| **P1** | **Seller lock**: seller `<select>` disabled on locked variants with explanation, and server-side save rejects seller reassignment on published/offered products (409 `Seller changes are locked…`). |
| **P2** | **Cleaner Variants section**: duplicate inner heading/count removed; lock banner sits next to the toolbar; help line under Add variant; **compact status strip** at the top of the section (`Published · 2 variants · 1 of 2 offers priced · Structure locked`). |
| **Vendor parity** | The seller-panel Product Studio (`apps/vendor/.../product-studio/studio-form.tsx`) received the same variant UX: live Add variant dialog (own seller, no seller picker), status strip, lock copy, inline name/SKU editing, row-click editor, options generator, inline SKU inputs, bulk actions without seller reassignment, duplicate as new product and zero-stock provisioning copy; shares the `POST /vendor/buildkart/product-studio/:id/variants` endpoint. |
| **P2** | **Variant/SKU history in Activity**: live additions write a `UPDATE` audit action with internal note `Added variant “X” (SKU Y) to a live product`; visible in the Activity view. |
| **P2** | **Duplicate as new product** button in the existing-product header, cloning a draft into `/products/new?view=variants` with blank SKUs. |
| **P2** | **Accessibility/motion**: dialog has `role="dialog"`, `aria-modal`, labelled title, Escape/backdrop close; Edit buttons and checkboxes have variant-specific names; add-variant help is programmatically associated. |

## Shopify benchmark (what we compared)

Shopify Admin product variants (Help Center: Adding variants / Editing variants / Bulk editing):

- adds variants to existing published products by editing **Options & values** (max 3 options, up to
  2,048 variants; category metafields suggest option names/values; adding a value generates new
  combinations; manual single-variant add and bulk duplicate of variants are supported);
- variants table view supports inline price/inventory/channel edits and bulk editing SKUs, barcodes
  and quantities (with CSV for larger batches);
- per-variant images and media, no hard edit lock tied to publication; past orders keep historical
  details.

BuildKart is a multi-seller marketplace where variants own seller offers, SKUs and inventory items,
so immutable existing SKUs/removals after publication are a deliberate governance choice. This change
closes the Shopify-parity gaps that were pure UX dead ends (no way to add a new SKU to a live product,
no option/combination generation, no actionable lock copy, no comparison columns/bulk actions) while
keeping server-side structural guards for destructive edits. Full CSV variant bulk import/export and
a formal approval-queue “Request variant change” for removals/SKU renames remain future work.

## Verification

| Check | Result |
|---|---|
| API `bunx tsc --noEmit` | pass |
| API unit tests (`bun test src/lib/__tests__`) | **140 pass, 0 fail** (452 expects, 13 files) — includes `variantNameIssue` tests |
| Admin `bunx tsc --noEmit -p tsconfig.app.json` | pass |
| Admin unit tests (`bun test tests`) | **25 pass, 0 fail** (65 expects, 4 files) — `product-variant-model.test.ts` covers lock info (incl. unpublish caveat), placeholder names, row status, option combinations/limits, draft option selection |
| Admin production build (`bun run build`) | pass (`mercur-admin-DRdUD-Jn.js`, 8,504,734 bytes) |
| Vendor `bunx tsc --noEmit -p tsconfig.app.json` + `bun run build` | pass (`mercur-vendor-tnC9D1kd.js`, 7,659,457 bytes) |
| Playwright admin Product Studio variant QC (`product-studio-variant-qc.mjs`, production admin build + mocked API, 1440×1000 + 390×844) | **40 checks: 39 pass, 0 fail, 1 info**; 0 page errors; 0 unhandled rejections; only deliberate mocked 422 console log |
| Playwright vendor Product Studio variant QC (`vendor-product-variant-qc.mjs`, production vendor build + mocked vendor API, 1440×1000 + 390×844) | **19 checks: 19 pass, 0 fail**; 0 page errors; 0 console errors; 0 unhandled requests |
| Category regression harness (`category-fix-qc.mjs`) on same admin build | **108 checks: 104 pass, 0 fail, 4 info**; 0 page errors; 0 unhandled rejections |
| Disposable real API/DB rehearsal (temp Postgres 16 + Redis 7 + seeded Medusa API, source at `be9042d6`, port 19012, isolated `qc-var-*` stack; production untouched; stack removed) | **51 passed, 0 failed** — see below |

### Playwright admin coverage (`product-studio-variant-qc.mjs`)

- **A1–A17 published/offered product**: lock banner names trigger, `Use Add variant`, unpublish
  caveat; **A2b** compact status strip (`Published · 1 variant · 1 of 1 offer priced · Structure
  locked`); Add variant enabled; columns Variant/SKU/Seller/Stock/B2C/B2B+MOQ/Status; inline variant
  name input (`Default`) + rename warning + `Incomplete` status; **A5b** row click opens the editor;
  Edit button accessible name + `aria-expanded`; seller & SKU disabled with explanations; row
  Duplicate/Remove hidden; modal defaults seller, states zero stock, rejects `Default` placeholder,
  posts payload, closes with success notice, table refreshes to 2 rows with `Needs price`; Activity
  shows the audited note; duplicate SKU server 422 maps inline while modal stays open; unsaved edits
  disable Add variant with help copy; **A17** inline name edit clears rename warning and marks dirty.
- **B1–B13 new product**: pre-publish lock callout; no `Default` label — unnamed rows warn + compact
  `Not saved` status strip; option editor + generator produce 4 rows (`25 kg / OPC 43` …) verified via
  inline title input values; bulk bar; option-row duplicate disabled; bulk remove guard (`Keep at
  least one variant`) and single-row removal + regenerate restores 4; bulk seller assignment; `Fill
  blank SKUs` populates inline SKU inputs (`CEM-01..04`); **B9b** inline SKU edit (`CEM-04X`)
  flows into create payload; per-row details; Overview title/category; create payload carries 2
  options + 4 complete variants with mappings; navigates to new editor; direct-row bulk duplicate
  works.
- **C1–C3 imported/option-based locks**: imported product disables Add variant with plain-language
  reason; option summary `Variant options: Size (1 HP, 2 HP)`; no developer jargon; option-based
  studio product explains single add is unavailable.
- **D1–D2 duplicate as new product**: opens `/products/new?view=variants`; draft has copy title, all
  variants cloned with blank SKUs, original sellers retained.
- **E1 390px**: no page-level horizontal overflow on published variants view.

### Playwright vendor coverage (`vendor-product-variant-qc.mjs`)

- **V1–V10 vendor published/offered product**: status strip; lock banner trigger + unpublish caveat;
  own-seller/stock/B2C/status columns; Add variant enabled; row-click opens vendor editor (SKU locked,
  own-seller note); modal hides seller picker, explains own seller + zero stock, rejects placeholder,
  posts title/SKU/details without `seller_id`; success refresh with `Needs price`; Activity note;
  inline name edit on locked row clears warning and marks dirty.
- **V11–V17 vendor new product**: publish-lock callout + unnamed row warning; options generator makes
  4 readable rows; bulk bar has no seller reassignment for sellers; `Fill blank SKUs` populates inline
  SKU inputs (`VSKU-01..04`); per-row details; Overview title/category; create payload carries 2
  options + 4 complete variants; navigates to new editor.
- **V18–V19**: Duplicate as new product opens `/products/new?view=variants` with vendor draft (copy
  title, 2 variants, blank SKUs); no page-level horizontal overflow at 390px.

Screenshots reviewed:
- Admin (`C:\Users\LENOVO\AppData\Local\Temp\opencode\prodstudiovariantsqc\`):
  `01-published-variants.png`, `02-published-variant-editor.png`,
  `03-add-variant-modal-error.png`, `04-after-add-variant.png`, `05-activity-after-add.png`,
  `06-dirty-guard.png`, `07-new-product-options-generated.png`,
  `08-new-product-ready-variants.png`, `10-imported-product-locked.png`,
  `11-duplicate-new-product.png`, `12-published-variants-390.png`.
- Vendor (`C:\Users\LENOVO\AppData\Local\Temp\opencode\vendorvariantsqc\`):
  `01-vendor-published-variants.png`, `02-vendor-variant-editor.png`,
  `03-vendor-after-add-variant.png`, `04-vendor-new-product-ready.png`,
  `05-vendor-duplicate.png`, `06-vendor-390.png`.

### Disposable real API/DB rehearsal (51/51)

Isolated stack (temp worktree `qc-variant-be9042d6`, `postgres:16-alpine`, `redis:7-alpine`, Medusa
API built from `be9042d6` source with seeded demo sellers/products/shipping,
`MEDUSA_FF_RBAC=false`). Production containers were not used or modified; all temp resources were
removed after the run. Full log kept at
`C:\Users\LENOVO\AppData\Local\Temp\opencode\qc-variant-rehearsal-pass-be9042d6.log`. Checks included:

- 401 without auth on `POST /admin/buildkart/product-studio/:id/variants`.
- Create studio product via `POST /admin/buildkart/product-studio` → 201, published,
  `studio_managed=true`, 1 variant, 1 offer, seller assigned.
- Validation: missing seller 422, placeholder name 422, missing SKU 422, missing details 422,
  duplicate SKU 422 with friendly message.
- Valid live add `25 kg bag` / `QC-VAR-25-<run>` → 201; response + DB show 2 variants, 2 offers, new
  offer for the chosen seller with 0 prices (needs pricing), **inventory item created with no
  inventory level provisioned (zero stock)**, `product_change_action` row with
  `details->>'change' = 'variant_added'`, Activity note, product stays published.
- Existing save route on the same product: removing a variant → 409; changing SKU → 409; changing
  seller → 409 (`Seller changes are locked because this product is published or has offers.`);
  editing name/details → 200 and persisted.
- Option-based studio product created with `Pack size` axis (2 variants) → single add 409
  (`uses variant options`).
- Imported seeded product (`studio_managed=false`) → add 409 (`Imported catalogue variants are
  read-only`).

## Residual limits / notes

- **Destructive variant changes** (remove, SKU rename, seller reassignment, option changes) remain
  locked on published/offered products. Decision: the P0 minimum-viable scope allows keeping these
  locked; no automated approval-queue change request is shipped because deleting/renaming live
  SKUs/offers can break historical orders, seller offers and inventory links and needs a separate
  governed archive/transfer design. The lock banner now states that unpublishing does not remove
  seller offers.
- **Vendor/seller panel parity**: the variant UX is ported to the vendor panel and covered by the
  19-check vendor Playwright harness; the vendor endpoint shares `addStudioVariant` with admin. The
  pure variant helper file is duplicated in `apps/admin` and `apps/vendor` and must be kept in sync
  until a shared UI package exists. The real disposable rehearsal exercised the admin route; the
  vendor route is covered by typecheck/build and the vendor UI harness.
- **Zero stock on live add**: `addStudioVariant` deliberately does not call `provisionOfferStock`;
  the new offer's inventory item has no inventory level (zero stock). The operator must provision
  stock in Inventory and set a B2C price in Pricing before the variant appears on the storefront.
- **Option-based published products** cannot add an individual variant; add combinations at create
  time or create a new product.
- **Duplicate as new product** is a client-side draft clone (no new backend copy endpoint); it
  blanks SKUs/barcodes and navigates to the new-product editor where names/category can be reviewed.
- The new API routes check `listing.update` and `acting-for-seller` the same way existing Product
  Studio save does; in the disposable stack RBAC was off (actor bridge `super_admin`).
- Not deployed: production needs a rebuilt `bazarbee-prod-medusa` image (admin bundle + API + vendor
  bundle) and explicit approval. Production was not modified by CHG-121.
