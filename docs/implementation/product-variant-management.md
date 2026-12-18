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
   `POST /vendor/buildkart/product-studio/:id/variants`), which atomically:
   - creates the variant (`manage_inventory: false`);
   - creates the seller offer and inventory item, and stocks the inventory level at
     `STUDIO_DEFAULT_STOCK` (default `50`, the same provisioning used when creating a product; the
     disposable rehearsal ran with `25`);
   - records an audited `UPDATE` entry (`change: "variant_added"`) shown in **Activity**;
   - returns the refreshed product.
5. The new offer starts **unpriced** and shows status **Needs price**. Go to **Pricing** (step 7) and
   set its B2C list/selling price. It stays hidden from the storefront until it has a positive price
   and stock.

**Still locked on purpose:** removing an existing variant, changing an existing SKU, reassigning a
variant's seller, and changing option axes on a published/offered product are rejected (UI + API).
Imported catalogue products (`studio_managed: false`) remain structurally read-only. Option-based
products cannot receive a single direct variant — create the combinations up front or use a new
product.

### C. Duplicate as new product
On an existing product's edit page, **Duplicate as new product** clones title (`… (copy)`), details,
specs, tags, options and variants into the new-product draft at `/products/new?view=variants`,
clearing SKUs/barcodes so unique new SKUs are assigned before saving. It opens on the Variants view
with a notice that saving publishes the new listing.

## P0 / P1 / P2 improvements implemented

| Priority | Change |
|---|---|
| **P0** | **Governed Add variant on live/offered products**: enabled in the Variants toolbar, opens an accessible dialog (seller defaults to the current offer seller), validates name/SKU/details, calls the new server endpoint, closes on success, opens the new variant editor, refreshes variants/offers/activity, and records Activity. Super-admin/relevant permissions (`listing.update`, `acting-for-seller` when assigning a seller) enforced in the admin route. |
| **P0** | **Pre-publish warning**: new products show a callout at the Variants section and helper text under the toolbar explaining that saving publishes and locks variant structure/SKUs. |
| **P0** | **Actionable lock UX**: banner derives the exact trigger(s) (`This product is published and has 1 seller offer.` / `This product is published.` / `This product has N seller offers.`), says what stays editable, and explains the Add variant path. Disabled Add variant buttons carry a reason + `aria-describedby`; SKU/seller inputs are disabled with explanations. |
| **P1** | **Option axes helper** (new/unlocked studio products): up to 3 options with comma-separated values, `Generate variants` (Cartesian product ≤ 100), readable titles (`25 kg / OPC 43`), matching rows preserve data. Locked option products show a plain-language read-only summary; the “Technical: legacy option axes” jargon block is gone. |
| **P1** | **Upgraded variants table**: thumbnail, Variant (rename warning/duplicate-combination warning), SKU, Seller, **Stock** (`ATP`, Tryton via inventory summary), **B2C price**, **B2B / MOQ**, **Status** (`Priced` / `Needs price` / `Incomplete` with reason tooltip), accessible **Edit** action (`aria-label="Edit variant …"`, `aria-expanded`, `aria-controls`). |
| **P1** | **Bulk actions** (unlocked direct rows): per-row + select-all checkboxes, bulk bar with **Apply seller**, **Duplicate selected** (disabled for option-generated rows), **Remove selected** (never deletes the last variant), Clear selection. |
| **P1** | **No more “Default” customer label**: new rows start unnamed; UI save requires every variant to have a customer-facing name and details; backend rejects placeholder/empty names on new-product creation and on live add; legacy `Default` rows show “Rename — customers see this label” and block save until renamed. `variantNameIssue` in the API and `variantNameError` in the admin share the same placeholder list. |
| **P1** | **Seller lock**: seller `<select>` disabled on locked variants with explanation, and server-side save rejects seller reassignment on published/offered products (409 `Seller changes are locked…`). |
| **P2** | **Cleaner Variants section**: duplicate inner heading/count removed; lock banner sits next to the toolbar; help line under Add variant; compact status pills remain in the page header. |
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
| Admin unit tests (`bun test tests`) | **25 pass, 0 fail** (64 expects, 4 files) — new `product-variant-model.test.ts` covers lock info, placeholder names, row status, option combinations/limits |
| Admin production build (`bun run build`) | pass (`mercur-admin-B5WvDRa3.js`, 8.50 MB) |
| Playwright Product Studio variant QC (`product-studio-variant-qc.mjs`, production admin build + mocked Product Studio API, 1440×1000 + 390×844) | **36 checks: 35 pass, 0 fail, 1 info**; 0 page errors; 0 unhandled rejections; only deliberate mocked 422 console log |
| Category regression harness (`category-fix-qc.mjs`) on same build | **108 checks: 104 pass, 0 fail, 4 info**; 0 page errors; 0 unhandled rejections |
| Disposable real API/DB rehearsal (temp Postgres 16 + Redis 7 + seeded Medusa API, source at `00d31e96`, port 19012, isolated `qc-var-*` stack; production untouched; stack removed) | **50 passed, 0 failed** — see below |

### Playwright QC coverage (`product-studio-variant-qc.mjs`)

- **A1–A16 published/offered product**: lock banner names `published and has 1 seller offer` and the
  Add variant path; Add variant enabled; columns Variant/SKU/Seller/Stock/B2C/B2B+MOQ/Status;
  `Rename — customers see this label` warning + `Incomplete` status; Edit button accessible name +
  `aria-expanded`; seller & SKU disabled with explanations; row Duplicate/Remove hidden; modal
  defaults seller, rejects `Default` placeholder, posts payload, closes with success notice, table
  refreshes to 2 rows with `Needs price`; Activity shows the audited note; duplicate SKU server 422
  maps inline while modal stays open; unsaved edits disable Add variant with help copy.
- **B1–B13 new product**: pre-publish lock callout; no `Default` label — unnamed rows warn; option
  editor + generator produce 4 rows (`25 kg / OPC 43` …) with row checkboxes; bulk bar; option-row
  duplicate disabled; bulk remove guard (`Keep at least one variant`) and single-row removal +
  regenerate restores 4 combinations; bulk seller assignment; `Fill blank SKUs` (`CEM-01..04`);
  per-row details; Overview title/category; create payload contains 2 options + 4 complete variant
  rows with option mappings; navigates to new editor; direct-row product bulk duplicate works.
- **C1–C3 imported/option-based locks**: imported product disables Add variant with plain-language
  reason; option summary `Variant options: Size (1 HP, 2 HP)`; no developer jargon; option-based
  studio product explains single add is unavailable.
- **D1–D2 duplicate as new product**: opens `/products/new?view=variants`; draft has copy title, all
  variants cloned with blank SKUs, original sellers retained.
- **E1 390px**: no page-level horizontal overflow on published variants view.

Screenshots reviewed in `C:\Users\LENOVO\AppData\Local\Temp\opencode\prodstudiovariantsqc\`:
`01-published-variants.png`, `02-published-variant-editor.png`,
`03-add-variant-modal-error.png`, `04-after-add-variant.png`, `05-activity-after-add.png`,
`06-dirty-guard.png`, `07-new-product-options-generated.png`, `08-new-product-ready-variants.png`,
`10-imported-product-locked.png`, `11-duplicate-new-product.png`, `12-published-variants-390.png`.

### Disposable real API/DB rehearsal (50/50)

Isolated stack (temp worktree `qc-variant-00d31e96`, `postgres:16-alpine`, `redis:7-alpine`, Medusa
API built from `00d31e96` source with seeded demo sellers/products/shipping, `STUDIO_DEFAULT_STOCK=25`,
`MEDUSA_FF_RBAC=false`). Production containers were not used or modified; all temp resources were
removed after the run. Checks included:

- 401 without auth on `POST /admin/buildkart/product-studio/:id/variants`.
- Create studio product via `POST /admin/buildkart/product-studio` → 201, published,
  `studio_managed=true`, 1 variant, 1 offer, seller assigned.
- Validation: missing seller 422, placeholder name 422, missing SKU 422, missing details 422,
  duplicate SKU 422 with friendly message.
- Valid live add `25 kg bag` / `QC-VAR-25-<run>` → 201; response + DB show 2 variants, 2 offers, new
  offer for the chosen seller with 0 prices (needs pricing), inventory level stocked at 25,
  `product_change_action` row with `details->>'change' = 'variant_added'`, Activity note, product
  stays published.
- Existing save route on the same product: removing a variant → 409; changing SKU → 409; changing
  seller → 409 (`Seller changes are locked because this product is published or has offers.`);
  editing name/details → 200 and persisted.
- Option-based studio product created with `Pack size` axis (2 variants) → single add 409
  (`uses variant options`).
- Imported seeded product (`studio_managed=false`) → add 409 (`Imported catalogue variants are
  read-only`).

## Residual limits / notes

- **Vendor panel UI**: the backend `POST /vendor/buildkart/product-studio/:id/variants` route exists
  and is tested by typecheck, but the seller-panel `studio-form.tsx` (a separate, older copy) was not
  redesigned in this change; seller panel still shows the legacy lock text and no modal. Admin
  catalogue UX is the implemented scope.
- **New live variant stock**: `provisionOfferStock` uses `STUDIO_DEFAULT_STOCK` (default 50) exactly
  like new-product creation so the variant is not stuck unsellable; Tryton remains the stock
  authority and Inventory shows its own stock. The new offer needs a B2C price before appearing on
  the storefront.
- **Destructive variant changes** (remove, SKU rename, seller reassignment, option changes) remain
  locked on published/offered products; there is no approval-queue change request yet.
- **Option-based published products** cannot add an individual variant; add combinations at create
  time or create a new product.
- **Duplicate as new product** is a client-side draft clone (no new backend copy endpoint); it
  blanks SKUs/barcodes and navigates to the new-product editor where names/category can be reviewed.
- The new API route checks `listing.update` and `acting-for-seller` the same way existing Product
  Studio save does; in the disposable stack RBAC was off (actor bridge `super_admin`).
- Not deployed: production needs a rebuilt `bazarbee-prod-medusa` image (admin bundle + API) and
  explicit approval. Current production was not modified by CHG-121.
