# Catalogue management in the ops console

How categories, subcategories and product types are created and changed in production, and what each
one does to the storefront. Everything here is done in `https://ops.gobazarbee.com` unless a section
says otherwise.

Last verified against the live Experience API on 2026-12-18: **7 top-level categories, 15
subcategories, 22 live categories in total**, no grandchildren. Some older top-level handles still
contain `&` (for example `seeds-&-fertilizers`); those legacy handles stay valid while unchanged.

The quick-create flow was first released on 2026-12-08 (`bazarbee-prod-medusa:5297dd36-catflow`).
The P0/P1/P2 admin hardening described below (CHG-120) is **live in production** since 2026-12-17 20:24 UTC; the current production medusa tag is `bazarbee-prod-medusa:dac85f0e-einv` (includes `fbb361ac` and the 20:59 UTC follow-up `3d40e906`).

**Language scope (explicit):** the custom ops-console screens — Catalog → Categories list, create,
edit, ranking editor, delete dialog and audit history — ship **English-only copy**, consistent with
the other BuildKart custom screens (Product Studio, Job prompts, Ops staff). The admin bundle
registers only the upstream Mercur `en` translation set (`apps/admin/src/i18n/index.ts`); there is
no Hindi resource for custom strings. Customer-facing bilingual copy stays in
**Catalog → Category presentation** (`/categories/presentation`), which stores separate `en-IN` /
`hi-IN` documents and is unchanged by this scope. A Hindi admin bundle is a separate console-wide
i18n project.

All category-related modules live under **Catalog** only: **Categories** and **Category
presentation** (moved out of Merchandising; old `/merchandising/category-presentation` and
`/editorial/category-presentation` links redirect, preserving the query string).

## Categories and subcategories — Catalog -> Categories

The console manages a Medusa category tree: a category with a parent is a subcategory, and the
storefront only shows two levels (top-level aisle → direct subcategories).

### Categories list

- Search by name or handle, filter by **status**, **visibility** and **level** (all / top-level only
  / subcategories only). Rows expand/collapse their subcategories; collapse state is local.
- **Create** appears only with `product_category:create`; **Edit ranking** only with
  `product_category:update`. Row Edit/Delete icons and selection checkboxes follow the same
  permissions, and the delete dialog explains why when a parent still has subcategories.
- **Bulk actions** on selected categories: Activate, Deactivate, Make public, Make internal, Delete
  selected (parents with subcategories block the bulk delete until their children are moved or
  removed). Changes go through the same validated update route as single edits.
- Empty catalogue shows **Create your first category**; a filter with no matches offers **Clear
  filters**.

### Create a category or subcategory

The modal header shows **Create category** (or **Add subcategory** when opened with a parent) and the
form lists numbered steps: **1. Name the category · 2. Check the URL handle · 3. Choose top level or a
parent category**. Fields follow that order — Name, URL handle, Parent category, Description, Advanced
settings — so opening the parent picker never covers the Name or URL handle fields.

1. **Catalog -> Categories -> Create** (or **[parent category] -> Add subcategory**, which opens the
   same form with the parent preselected via `?parent_category_id=`).
2. Enter a name; the suggested URL handle can be edited (lowercase letters, numbers and single
   hyphens; up to 120 characters) and explains that it becomes the storefront URL path. Keep
   **Parent category** as **Top-level category (no parent)** for a main aisle, or choose a root to
   make this a subcategory (heading switches to **New subcategory of …**). Optionally enter a
   description (up to 2000 characters); expand **Advanced settings** for status or visibility.
3. **Create subcategory / Create category**, or **Create & add another** for a subcategory to keep
   the parent and advanced settings, clear the name/handle and focus Name again.

Rules enforced in the form **and on the server**:

- Only **top-level categories** can be parents — the picker lists roots only and the server rejects a
  nested parent, so a third level cannot be created from the picker.
- An existing **sibling name** (same parent, case/whitespace-insensitive) or an existing **handle**
  anywhere in the tree warns inline with **Open existing category** and disables Save. The API
  repeats the check and returns a structured 409 (`existing_category_id`, `field`) that the form
  links back to the existing category.
- New categories append after current siblings. The **server computes the append rank**; a client
  rank is ignored.
- A stale `?parent_category_id=` link (parent removed or nested) no longer blocks the form: it falls
  back to top-level with a notice, keeps any draft and lets the operator choose a current parent.
- A failed tree load shows **Retry** and keeps Save disabled. Fields and buttons freeze while a save
  is in flight; failures keep the draft.

### Edit a category

**Row Edit icon** (or the native detail page's Edit action) opens the validated edit modal at
`/categories/:id/edit`:

- Name, URL handle, description, status and visibility use the **same validation module as create**
  (120/120/2000 limits, friendly messages, duplicate sibling-name and global-handle warnings).
- **Legacy handles** (`seeds-&-fertilizers`, `water-pumps-&-motors`, …) remain valid while unchanged.
  Any changed handle must follow the slug rules and shows an impact warning: changing it changes the
  category URL and there are no automatic redirects.
- **Parent category** is explicit on the edit form (top-level categories plus **None — top-level
  category**). A category that still has subcategories cannot be nested — the selector is locked with
  an explanation and a link to move its subcategories first. Moving a leaf re-parents it at the end
  of the target's subcategories (the server computes the rank).
- Server conflicts (409) and failures stay inline in the modal with a link to the conflicting
  category or the error text; there are no unhandled promise rejections.

### Re-nest or reorder later — Edit ranking & hierarchy

**Categories -> Edit ranking** (`/categories/organize`) or **Category detail -> Organize -> Edit
ranking** (`/categories/:id/organize`) opens the keyboard-accessible ranking editor:

- Top-level categories have **Move up / Move down** buttons; subcategories have the same inside
  their parent and a **Parent category** selector (other top-level categories or **Top level**).
- Leaf top-level categories may also be moved under another top-level category. A category with
  subcategories shows **Has subcategories — stays top-level** and has no parent selector, so the UI
  cannot create grandchildren.
- Every change is staged locally: the footer shows unsaved changes, **Undo changes** restores the
  saved tree, and Cancel/Close asks before discarding.
- **Save changes** sends one batch request (`POST /admin/buildkart/categories/reorder`). The server
  validates the whole resulting tree first — two levels only, no self/descendant parents, unique
  positions inside each sibling group — then applies all moves as one Postgres transaction writing
  the finalized parent, rank and materialized path (`mpath`). (Medusa's product-category repository
  treats `rank` as move-to-position and shifts siblings per update, so a batched module call
  corrupts multi-move saves; the transaction writes the validated final positions directly and rolls
  back completely on failure.) On failure the error stays inline with the draft intact for Retry or
  Undo. A live region announces moves and actions have descriptive names (`Move Cement up`,
  `Parent category for Cement`).
- Equal or missing ranks sort deterministically by name then id.
- The core create/edit routes run Medusa's body validator before project middleware, so the category
  write middleware applies its normalized values to both `req.body` and `req.validatedBody`. Moving a
  leaf to top level through the core edit route leaves an empty `mpath` in Medusa; the middleware
  repairs it (`root -> own id`, `child -> <parent id>.<id>`) before releasing the response.

### Delete

The custom **Delete** dialog shows the impact first:

- A category with subcategories is blocked: “Move or delete the subcategories first — categories
  have two levels.” The API also rejects it with 409 (`category_has_children`).
- A leaf shows how many products will lose the category link (products stay in the catalogue),
  notes that category images/icon are removed, and explains that deletion is a soft delete in Medusa
  with no restore action in the console.

### Recent changes (audit trail)

The category detail sidebar shows **Recent changes** (latest 12 entries) from the append-only
`buildkart_category_audit` table (created idempotently on first use): who (operator email), when,
action (Created / Edited / Moved / Deleted / Bulk update) and a readable summary. Rows are written by
the category write middleware on core create/update/delete routes and by the atomic reorder endpoint;
an audit write failure is logged and never blocks or rolls back the category change.

### Permissions

- Admin routes are guarded by the same policies as the native screens: list
  `product_category:read`, create `product_category:create`, edit + organizer
  `product_category:update`. Read-only operators see Access Denied on direct URLs and no
  Create / Edit ranking / row Edit/Delete / checkboxes in the list; **Add subcategory** stays
  permission-gated on the category detail page, and the native detail page's `...` action menus
  (Edit/Delete/Media/Icon/Products) are hidden when the operator lacks both `product_category:update`
  and `product_category:delete` (route guards and API policies remain the hard boundary). Operators
  who can edit see an accessible "Category actions" name on those icon triggers.
- `GET /admin/buildkart/categories/tree` and `/audit` require `product_category:read`.
  `POST /admin/buildkart/categories/reorder` requires `product_category:update`.
- Core `POST /admin/product-categories`, `POST /admin/product-categories/:id` and `DELETE
  /admin/product-categories/:id` are wrapped with the same `product_category:create|update|delete`
  policies plus the shared validation middleware.
- The older read-only `GET /admin/buildkart/categories` reference endpoint (roots + direct children +
  ranks, editorial pickers/banners) keeps its `promotion:read` policy; category screens use the new
  `/tree` endpoint with its complete root + child status fields.

### Rules that matter

- **Two levels, enforced twice.** The picker/edit/organizer never offers a nested parent, and the
  API middleware plus the batch reorder planner reject any third level, self-parent or parent with
  children being nested. The storefront's aisle queries and child navigation expect two levels.
- **The handle is the URL contract.** Job prompts, filters and saved links store it (for example
  `seeds-&-fertilizers`). Renaming the title does not change the handle; changing the handle can
  break old links (the edit form warns; no redirects are created automatically).
- **Empty aisles are hidden from shoppers.** A root whose rollup count is zero is dropped from the
  storefront payload; it stays visible in the console.
- **Delete is a soft delete.** Product links survive; the category leaves the tree; the console has
  no restore action.
- **Status and visibility.** `Inactive` hides it from public surfaces; `Internal` keeps it out of
  customer-facing lists.

### API equivalents

```
GET  /admin/buildkart/categories/tree        -> { categories: roots[category_children[]], total }
POST /admin/product-categories               -> core create, validated + server append rank + audit
POST /admin/product-categories/:id           -> core update (edit / move / rank), validated + audit
DELETE /admin/product-categories/:id         -> core delete (blocked while it has children) + audit
POST /admin/buildkart/categories/reorder     -> { moves: [{ id, parent_category_id, rank }] } atomic
GET  /admin/buildkart/categories/audit       -> ?category_id=&limit= latest change rows
GET  /admin/buildkart/categories             -> legacy editorial reference tree (promotion:read)
```

`parent_category_id` is what makes a subcategory; `rank` is the zero-based position inside its
parent. The server computes append ranks on create/edit-reparent and validates the complete tree on
reorder.

## Product types

- Set per product: **Catalog -> Products -> product -> Type**. Backed by Medusa's `product_type`
  table; typing a new value creates the type. There is **no dedicated "Product types" page**.
- **Second, parallel field:** Product Studio writes a free-text `metadata.product_type`. Nothing
  enforces agreement between the two fields, and the storefront reads neither at present.

## Related surfaces

| Surface | Controls |
|---|---|
| Catalog -> Categories | the tree: list/filter/bulk, quick create, validated edit, ranking editor, impact-aware delete |
| Category detail (sidebar) | Recent changes audit history |
| Catalog -> Category presentation | per-aisle label, supporting copy, description, icon, hero alt, banners; list actions and the editor header include **Preview on storefront** (`/search?cat=<handle>`). Lives at `/categories/presentation`; old `/merchandising/category-presentation` links redirect. |
| Merchandising -> Banners | banner records, including category banners |
| Merchandising -> Storefront layouts | product rails on the home page |
| Merchandising -> Job prompts | the "Start with the job" chips (validated against live aisles) |

## Verification and release history

- **CHG-120 (deployed 2026-12-17 20:24 UTC, verified)** — P0/P1/P2 category admin
  hardening: reverted the incompatible `lazyRoutePages` Vite plugin (restored custom admin routes,
  kept vendor chunk splitting); shared create/edit/server validation; server hierarchy and
  duplicate guards; atomic reorder endpoint + accessible organizer; validated edit modal with
  parent change; impact-aware delete; permission-aligned routes/actions; status/visibility/level
  filters and bulk actions; audit history; Category presentation storefront preview; read-only guard
  for native detail menus; English-only copy scope documented above.
  Verification before release: API typecheck, admin + vendor production builds, 138 API unit tests
  (31 category tests across 3 files), 18 admin bundle tests, a 103-check Playwright QC harness
  (99 pass, 0 fail, 4 informational; 0 page errors, 0 unhandled rejections; desktop + 390px + 320px
  + 720x500 200%-zoom-equivalent + long labels + preview flow), and a 119-assertion disposable real
  Postgres/Redis/Medusa API rehearsal (0 failed; stack removed afterwards).
  The rehearsal fixed three issues found only against real middleware/DB: normalized payloads must be
  written to `req.validatedBody`, transactional reorder replaces the rank-shifting module batch, and
  empty `mpath` values left by move-to-top are repaired.
  Production release: first live as `bazarbee-prod-medusa:067d0de3-fin` (descendant of CHG-120
  commit `fbb361ac`, converged with a parallel finance deploy; includes `ffeb808f` finance routes)
  at 20:24 UTC; current tag since 20:59 UTC is **`bazarbee-prod-medusa:dac85f0e-einv`** (includes
  follow-up `3d40e906`: Category presentation moved from Merchandising to Catalog at
  `/categories/presentation` with legacy redirects; create flow clarified with numbered steps and
  Name → URL handle → Parent field order). Follow-up QC: 108 checks (104 pass, 0 fail, 4 info),
  admin tests 18 pass, admin build pass. Post-deploy checks: both containers healthy, no
  API/worker errors, served admin chunk carries the CHG-120 screens/guard and new create
  flow/route, API category routes built, new routes return 401 unauthenticated as expected, public
  api/web 200, ops/seller 302 to Cloudflare Access, 22 live categories unchanged. No production DB
  writes were made for QC; audit table is created on first category write.
- **2026-12-08 (`bazarbee-prod-medusa:5297dd36-catflow`)** — quick-create flow: parent-first form,
  Add subcategory widget, duplicate warnings, Create & add another, read-only category reference
  extension with direct children and ranks. Original verification: disposable Postgres/Redis
  rehearsal, API 401 without auth, browser QC on the deployed bundle, 6 roots/14 subcategories
  unchanged at that date.
- **Earlier production details** (image `bazarbee-prod-medusa:5297dd36-catflow`, database backup
  `/opt/bazarbee-backups/medusa-pre-catflow-5297dd36-20261208T104336Z.dump`, env backup
  `.env.bak-catflow-5297dd36-20261208T104407Z`) are retained for rollback reference only; the
  console has since moved through later releases.
