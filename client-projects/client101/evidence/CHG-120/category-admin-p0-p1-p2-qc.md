# CHG-120 - Category & subcategory admin P0/P1/P2 fixes + QC

Date: 2026-12-18 - Lane: E (production-bound) - Status: **deployed to production and verified**
(2026-12-17 20:24 UTC; human-authorized in chat: "can push and make live"). The sections below
record the pre-deploy verification and disposable rehearsal; see **Deployment record** for the
production rollout.

## Deployment record (2026-12-17 20:24 UTC)

- **Authorization**: human requester ("can push and make live"), 2026-12-18 session; CHG-120 was
  already committed/pushed at `fbb361ac` (branch `feat/product-media-upload`).
- **Image built**: `bazarbee-prod-medusa:eef59425-catadmin` from `eef59425` with the production
  build args (`BUILDKART_ENVIRONMENT=production`, `PAYMENT_ADAPTER_MODE=cod`,
  `ALLOW_COD_ONLY_PRODUCTION=true`, `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`,
  `MERCUR_VENDOR_BACKEND_URL=https://seller.gobazarbee.com`). Image id
  `sha256:11b30fad56d0143fa33bfe91ff9168d3f98c21d0b5ab8678d16cfee28d7322b9`.
- **Concurrent deploy**: a parallel finance-session deploy (`067d0de3-fin`, finance outbox routes
  from `ffeb808f`) was building/deploying at the same time; the two compose runs collided on
  container names and both old medusa containers were stopped/renamed. The finance deploy script
  exited; the public API briefly returned 200 from cached/proxy health while the medusa containers
  were not running.
- **Convergence**: final medusa image pinned to **`bazarbee-prod-medusa:067d0de3-fin`** (built at
  20:19 UTC; commit `067d0de3` is a descendant of `fbb361ac` — it adds only ERP docs + a Tryton
  provisioning script on top of CHG-120 and `ffeb808f`). Verified inside that image before deploy:
  admin chunk `mercur-admin-CZQcPbOi.js` contains `Category actions`,
  `categories.detail.main.before`, `Edit ranking`, `Preview storefront`, `cat-org-name`; API build
  contains `categories/{tree,reorder,audit}/route.js`; vendor assets point only to
  `https://seller.gobazarbee.com`. This keeps the parallel finance release intact while shipping
  CHG-120.
- **Pin**: original pre-deploy `.env` (`PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:673da5f4-pickup5`)
  is preserved in `.env.bak-fin6-20261217T202159Z`; `.env.bak-catadmin-20261217T202159Z` captured
  the raced snapshot (`067d0de3-fin`), and `.env.bak-catadmin-final-20261217T202342Z` captured
  `eef59425-catadmin` before the final pin. `production-pin-guard.sh` passed for `067d0de3-fin`
  (warning: tag 1 commit behind head `8e4c84e2`, which only adds the finance manual-journal API in
  experience-api and its medusa route; not part of this release). Stray prefixed containers from
  the raced compose run were removed; `docker compose -f docker-compose.production.yml --env-file
  .env up -d --no-deps --force-recreate medusa-api medusa-worker` recreated both services.
- **Live state**: `bazarbee-production-medusa-api-1` = `bazarbee-prod-medusa:067d0de3-fin`
  healthy; `bazarbee-production-medusa-worker-1` same image running; `experience-api` stays
  `ffeb808f-fin`, `web` stays `673da5f4-pickup-order`. No other services touched.
- **Post-deploy verification**: internal `GET /health` → 200 `OK`; `/dashboard/` and
  `/dashboard/login` → 200 HTML with 11 assets all 200, including served
  `/dashboard/assets/mercur-admin-CZQcPbOi.js` (7,190,739 bytes with CHG-120 markers) and CSS with
  `cat-org-name`; unauth `/admin/buildkart/categories/{tree,audit}` (GET) and `/reorder` (POST)
  → 401 as before; `/admin/buildkart/finance/outbox` → 401; api/worker logs show no errors;
  `https://api.gobazarbee.com/health` → 200 (`environment: production`, nats connected);
  `https://gobazarbee.com` → 200; `https://ops.gobazarbee.com/dashboard/login` →
  302 to Cloudflare Access; read-only DB check: 22 live categories unchanged, audit table not
  created yet (created idempotently on first category write). No QC writes were made to the
  production database.
- **Rollback**: pin `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:673da5f4-pickup5` (previous tag) in
  `/opt/bazarbee-production/.env` and recreate `medusa-api` + `medusa-worker`. (The previous
  production medusa image did not include `ffeb808f` finance routes; rolling back would also roll
  those back.)

## Follow-up UI / navigation fix (2026-12-17, commit `3d40e906`)

User feedback after go-live: Categories/Category presentation appeared under both Catalog and
Merchandising, and the Create category flow was unclear (the parent picker was the first field and
its open menu covered Name/URL handle).

- **Navigation**: Category presentation moved from Merchandising to **Catalog** alongside
  Collections and Categories. New canonical route `/categories/presentation` (config
  `nested: "/products"`); old `/merchandising/category-presentation` and
  `/editorial/category-presentation` paths remain as redirects preserving the query string
  (`locale`, `channel`, `view`). `content-model.ts` and `banner-model.ts` category-details links
  updated. Merchandising now lists only Banners, Storefront layouts, Bought together, Job prompts.
- **Create flow**: modal header **Create category** / **Add subcategory**; body heading **New
  top-level category** (switches to **New subcategory of …** when a parent is chosen); numbered
  steps line (**1. Name the category · 2. Check the URL handle · 3. Choose top level or a parent
  category**); fields reordered to **Name → URL handle → Parent category → Description → Advanced
  settings**; parent option renamed **Top-level category (no parent)** with clearer helper copy;
  URL handle hint explains it becomes the storefront URL path. Opening the parent picker now only
  overlays Description/Advanced, never Name or URL handle.
- **QC**: admin typecheck pass, admin production build pass, admin bundle tests **18 pass, 0 fail**;
  Playwright harness **108 checks: 104 pass, 0 fail, 4 info**, 0 page errors, 0 unhandled rejections.
  New checks: **B2b** (numbered steps + Name → URL → Parent field order), **N1** (Category
  presentation under Catalog between Categories and Inventory), **N2** (Merchandising no longer
  lists Category presentation/Categories), **H4/H5** (legacy merchandising/editorial URLs redirect
  preserving query). Screenshots reviewed: `03-create-root`, `03a-create-parent-open`,
  `35-nav-catalog-category-presentation`, `36-nav-merchandising-without-categories`.
- **Live deployment**: commit `3d40e906` was built as `bazarbee-prod-medusa:3d40e906-catflow` and
  also landed inside the parallel finance/e-invoice release image
  **`bazarbee-prod-medusa:dac85f0e-einv`** (descendant of `3d40e906`). Production was pinned to
  `dac85f0e-einv` for `medusa-api` + `medusa-worker` at 2026-12-17 20:59 UTC (with matching
  `experience-api:dac85f0e-einv`). Post-deploy verification on the live container: served bundle
  `mercur-admin-C3enabkF.js` contains `New top-level category`, `1. Name the category`,
  `Top-level category (no parent)`, `/categories/presentation`; old `Choose the parent here` is
  absent; `/dashboard/` index 200 with all 11 assets 200; no API/worker errors;
  `https://api.gobazarbee.com/health` 200; `https://ops.gobazarbee.com/dashboard/login` 302 to
  Cloudflare Access. Current production medusa pin: `bazarbee-prod-medusa:dac85f0e-einv`.

## Scope

All P0, P1 and P2 findings from the category/subcategory creation & edit flow QC and the independent
OpenAI GPT (`gpt-6.3-astra`) review, plus the reviewer follow-ups (English-only copy scope, zoom/long
labels, Category presentation preview QC, read-only detail action menus, disposable real API/DB
rehearsal):

| Finding | Resolution | Evidence |
|---|---|---|
| **P0** HEAD `d3a95ea5` lazy-route plugin broke custom admin pages (`/categories/create`, `/product-studio`, `/merchandising/*` blank) | Reverted `lazyRoutePages` in `apps/admin/vite.config.ts` and `apps/vendor/vite.config.ts`; kept the vendor `manualChunks` split. All custom routes render again; 0 leaf warnings in QC. | QC H1-H3; screenshot `01-list.png` |
| **P0** Third-level nesting allowed by drag organizer/API (F01) | Shared `validateCategoryCreate/Update` + `planCategoryReorder` reject non-root parents, self-parents and nesting a category that has children; reorder endpoint validates the whole resulting tree; organizer has no drag, parents list roots only and locks parents with subcategories. | API tests; real rehearsal (third level 400 `category_hierarchy`, mixed plan rejected whole); QC D3/D7 |
| **P0** Create/edit validation drift, duplicates only on create, raw Zod errors (F02/F03) | One shared module `packages/api/src/lib/category-admin.ts` used by admin create, edit, organizer and API middleware: name/handle/description limits (120/120/2000), slug pattern, legacy-handle preservation while unchanged, sibling-name + global-handle checks with link, structured 409 (`existing_category_id`, `field`), friendly messages. Middleware applies normalized values to **both `req.body` and `req.validatedBody`** (Medusa core body validation runs first and core handlers read `validatedBody`). | API tests 31; real rehearsal (trimmed name stored, invalid handle/name 400, duplicate handle/name 409); QC B/C |
| **P0** Organizer saved per-drag sequentially, non-atomic (F04) | Custom accessible organizer stages all changes; one `POST /admin/buildkart/categories/reorder` batch per save, validated by `planCategoryReorder`, applied as **one Postgres transaction** writing the finalized parent/rank/mpath for all moved rows. Real DB rehearsal showed Medusa's `ProductCategory` repository treats `rank` as move-to-position and shifts siblings on every row update, so a batched `upsertProductCategories` call corrupted the target order (and produced rank `-1`); replaced with the transaction. A constraint-induced DB failure rolled back the first update and wrote no audit rows. | API planner + data-helper tests; real rehearsal (exact final ranks/mpaths, rollback proven); QC D13-D16 |
| **P0** Permissions: custom create route unguarded, list/organizer actions shown to read-only users, reference API policy mismatch (F05) | Route `handle.permissions` on list/create/edit/organizer; list hides Create/Edit ranking/row Edit-Delete/selection without permission; new `/tree` + `/audit` (product_category:read) and `/reorder` (update); core write routes wrapped with create/update/delete policies; legacy `/admin/buildkart/categories` remains promotion:read for editorial pickers. Native category detail page `...` action menus are hidden for read-only roles by `category-detail-permission-guard.tsx` (route guards + API policies remain the hard boundary); allowed roles get an accessible "Category actions" name on the icon triggers. | QC G1-G6, F3, screenshots `26`-`28` |
| **P1** Stale parent dead-end (F06) | Invalid `?parent_category_id=` falls back to top-level with a dismissible notice while keeping the draft; tree failure offers Retry. | QC B17-B20 |
| **P1** Edit UX: raw errors, no parent change, handle URL warning, unhandled rejections, maxLength (F03/F07/F12) | Custom edit modal `/categories/:id/edit`: shared validation, duplicate pre-check + existing link, friendly errors, 120 maxLength, legacy-handle hint, URL-change warning, explicit Parent category (roots/top-level, append note, locked with explanation when it has children), inline server errors, no unhandled rejection (0 page errors). Move-to-top via core edit now repairs the empty `mpath` Medusa leaves behind (post-write `normalizeCategoryPath` before the response is released). | QC C1-C19; real rehearsal (DB `mpath` = own id after move to top, `<parent>.<id>` under a parent) |
| **P1** Generic misleading delete prompt (F10) | Impact-aware `CategoryDeleteDialog`: parents with subcategories blocked (client + server 409 `category_has_children`); leaf shows product count, media note, soft-delete wording; bulk delete blocked if a selected parent has children. | QC E1-E4, E7; real rehearsal (409 while children exist, 200 after removal, soft-deleted row hidden from tree, repeat delete 404) |
| **P1** Organizer a11y (F11) | Native buttons/selects with descriptive aria-labels (`Move Cement up`, `Parent category for Cement`), list structure, visible keyboard instructions, live-region announcements with category names, no drag dependency, staged draft + Undo + discard confirmation. | QC D2, D5-D12; API/UI tests |
| **P1** Repeat-create races/advanced settings (F07) | Fields and buttons freeze while saving; `addAnother` intent captured per mutation; post-reset focus; advanced-settings persistence note when non-default; handle suggestion resumes after reset. | QC B9-B13, B16 |
| **P1** Ordering/rank determinism, server append rank, 1000-row cap (F08/F09) | Server computes append rank on create/re-parent; admin/reference trees sort by rank then name then id; new tree endpoint paginates up to 50k rows and conflict checks load all pages. | API tests; real rehearsal (append ranks 0/1/2, re-append after reparent); QC B10/B14/C14/D16 |
| **P2** No filters/bulk actions, weak empty state, 390px issues | Custom list: search + status/visibility/level filters, expand/collapse, bulk Activate/Deactivate/Make public/Make internal/Delete, empty state CTA, no-match Clear filters; plain CSS classes for layout (avoiding missing upstream Tailwind utilities); responsive footers/dialogs; long names get full-value `title` tooltips and truncate cleanly; verified at 320px, 390px and 720x500 (200% zoom of 1440x1000) for list, edit modal and organizer. | QC A1-A10, E5-E6, E8, D18/D19, Z checks; screenshots `19/20`, `24`, `31`-`34` |
| **P2** No audit/revision trail | Append-only `buildkart_category_audit` (idempotent DDL), audit hook in create/update/delete middleware + reorder endpoint, audit read API, Recent changes widget on detail sidebar; audit failures never block writes. Real rehearsal confirmed the table is created on first write, rows store actor email/id, `batch_size`, before/after detail, and rejected writes/rollbacks write none. | QC F1; middleware + data-helper tests; real rehearsal audit checks |
| **P2** No storefront preview for Category presentation | Preview action on Category presentation list rows and **Preview storefront** button in the editor header linking to `https://gobazarbee.com/search?cat=<keyField>`. | QC P1-P4 (mocked `GET /admin/buildkart/content?kind=category-editorial&locale=en-IN`); screenshots `29`, `30` |
| **P2** Copy language scope | Explicit scope: custom ops-console screens (list, create, edit, organizer, delete dialog, audit history) ship **English-only copy**, consistent with other BuildKart custom admin screens (bundle registers only upstream Mercur `en`). Customer-facing bilingual content stays in Category presentation (`en-IN` / `hi-IN`). Documented in `docs/implementation/catalogue-management.md`. | Doc section "Language scope (explicit)" |
| **P2** Tests | 31 API unit tests across 3 category files (shared validation, hierarchy, conflicts, reorder planner, write middleware, data helpers including transaction wrapping/path normalization), 6 organizer move-builder tests, 103-check Playwright QC harness, 119-check disposable real API/DB rehearsal. | Outputs below |

## Disposable real API/DB rehearsal (2026-12-18)

Environment (remote host, disposable only - production containers/DB untouched):

- Git worktree `qc-cat-ba83dcc0` detached from `ba83dcc0` with the CHG-120 API source (including the
  middleware/transaction fixes below) copied in and mounted at `/app/packages/api/src`.
- Fresh `postgres:16-alpine` (`qc-cat-pg`, database `qc_category`), `redis:7-alpine` (`qc-cat-redis`)
  and Medusa API (`qc-cat-api`, image `bazarbee-prod-medusa:673da5f4-pickup5`, `medusa db:migrate` +
  `db:sync-links` + `medusa build` + `medusa start`) on an isolated Docker network, exposed only on
  `127.0.0.1:19010`.
- Script `/tmp/qc-cat-rehearsal.sh` (119 assertions) using real HTTP auth
  (`/auth/user/emailpass` as a throwaway admin user) and `psql` for DB assertions. `MEDUSA_FF_RBAC`
  was off in this disposable stack, so this run proves authentication, middleware ordering, guards,
  persistence and audit behaviour; policy declarations remain covered by route config + mocked RBAC
  harness.

**Findings that only the real run exposed (all fixed before the passing run):**

1. **Core middleware ordering** - Medusa's core `validateAndTransformBody` runs before project
   middlewares and the core product-category handlers read `req.validatedBody`. Mutating only
   `req.body` left the handler with the raw payload (e.g. untrimmed name). The guards now apply the
   normalized payload to `req.validatedBody` as well; the rehearsal confirmed `"  QC   Trim  "` is
   stored as `QC Trim`.
2. **Medusa rank semantics in reorder** - `upsertProductCategories()` applies each row's `rank` as
   "move to position" and shifts siblings per row, so a validated batch (e.g. B->0, A->1, C->B rank 1)
   ended with B at rank `-1` and wrong positions. Replaced with `applyCategoryReorder()`: one
   `PG_CONNECTION.transaction` writing final `parent_category_id`, `rank`, `mpath`, `updated_at`.
   Verified exact final DB ranks/paths; a `CHECK (rank < 1000)` constraint made the second of two
   updates fail, the endpoint returned 5xx, the first update was rolled back and no audit rows were
   written (0 partial state).
3. **Empty `mpath` on move to top level** - Medusa's repository sets `mpath = ""` when a subcategory
   is moved to top level, and children created under such a root inherit a broken prefix.
   `normalizeCategoryPath()` now repairs the row (root -> own id, child -> `<parent id>.<id>`) before
   the create/update response is released; verified in the DB.

**Rehearsal result: 119 passed, 0 failed.** Covered: 401 for unauthenticated tree/audit; empty tree;
create roots/children with append ranks and normalized name; duplicate handle + sibling-name 409 with
`existing_category_id`; invalid handle/name 400; third-level + missing-parent 400; self-parent and
root-with-children nesting rejected; child move to top level, back under a root, and to another root
with DB parent/rank/`mpath` checks; batch reorder exact final state; invalid/mixed/duplicate-rank/empty/
unknown-id reorder rejection with DB unchanged; DB-failure transaction rollback; delete parent 409,
leaf soft-delete + tree hiding, repeat/missing delete 404; audit API and table counts
(`created:5, updated:5, reordered:3, deleted:4`), actor email/id, `batch_size: 3`.

Cleanup: `qc-cat-api`, `qc-cat-pg`, `qc-cat-redis`, network `qc-cat-net`, the temporary worktree and
`/tmp` scripts removed after the run. Full log kept at
`C:\Users\LENOVO\AppData\Local\Temp\opencode\qc-cat-rehearsal-pass.log`.

## Verification outputs

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (packages/api) | pass (0 errors) |
| `bun test src/lib/__tests__/category-*.spec.ts` (3 files) | **31 pass, 0 fail** (149 expects) |
| `bun test src/lib/__tests__` (all API lib unit suites) | **138 pass, 0 fail** (443 expects, 13 files) |
| `bun test ./tests/category-reference-tree.test.ts` (services/backend) | 1 pass, 0 fail |
| `bunx tsc --noEmit -p tsconfig.app.json` (apps/admin) | pass (0 errors) |
| `bun run build` (apps/admin, `tsc -b && vite build`) | pass |
| `bun test tests` (apps/admin/tests) | **18 pass, 0 fail** (3 files) |
| `bun run build` (apps/vendor) | pass |
| Playwright QC harness (`category-fix-qc.mjs`, production admin build + mocked API, 1440x1000 + 390x844 + 320x640 + 720x500 zoom-equivalent) | **103 checks: 99 pass, 0 fail, 4 info**; `pageErrors: []`; no unhandled rejections; only deliberate mocked 409/500 network log lines; screenshots reviewed |
| Disposable real API/DB rehearsal (`/tmp/qc-cat-rehearsal.sh`, Postgres 16 + Redis 7 + Medusa API) | **119 passed, 0 failed**; stack removed |

Playwright QC coverage (check IDs in harness output):

- **A1-A10** list renders roots + children, Edit ranking/Create visibility, collapse toggle, search
  with parent label, status/visibility/level filters, no-match + clear filters.
- **B1-B20** create: route/permissions/focus, roots-only parent picker, auto handle, friendly invalid
  handle, duplicate sibling name + link, duplicate handle, advanced settings note, add-another
  payload/reset/refocus, final create navigation, server 409 conflict mapping, pending freeze, stale
  parent recovery in place, top-level submit after recovery, tree failure + Retry.
- **C1-C19** edit: custom route, prefilled values, locked parent for parents with children,
  subcategory link list, invalid handle rejected client-side with friendly copy, no raw schema
  errors, duplicate handle warning, URL-change warning, legacy handle unchanged valid / changed slug
  validated, child edit + parent selector, re-parent payload parent-only (server appends), store +
  navigation, inline server conflict with link and no unhandled rejection, generic 500 inline alert,
  leaf-root re-parent, 120-char name cap.
- **D1-D19** organizer: baseline count, accessible names, locked parent row (no grandchild option),
  disabled Save/Undo on baseline, root swap announcement + staged count, child swap, child moved to
  another root, Save/Undo enabled, Undo reset, discard prompt + keep editing + confirm discard, atomic
  save failure inline + draft kept with one batch request, retry success with batch of 2 moves,
  navigates back with toast, final root order, detail organizer route, 390px no horizontal overflow.
- **E1-E8** delete/bulk/empty: parent delete blocked with explanation, cancel closes, leaf impact
  copy (5 products, soft-delete wording), confirm DELETE + toast + refresh, selection bulk bar, bulk
  Activate (2 updates, selection cleared), bulk delete blocked by parent, empty state CTA + Edit
  ranking hidden.
- **F1-F3** category detail: Recent changes audit widget renders seeded entries with actor and
  summary; Add subcategory widget still present; as an editor the native detail action menus stay
  visible and receive the accessible name "Category actions".
- **G1-G6** RBAC read-only (`rbac` feature flag + `product_category:read`, `product:read`): list hides
  Create/Edit ranking/row Edit/Delete/checkboxes; direct `/categories/create`, `/categories/:id/edit`,
  `/categories/organize` show Access Denied with the required permission; detail hides Add
  subcategory, shows audit history, and hides all native detail `...` action menus (5/5 hidden) while
  the sidebar user menu stays visible.
- **H1-H3** routing regression: custom create route renders; other custom routes render; 0
  "A leaf route does not have an element or Component" warnings.
- **P1-P4** Category presentation preview: mocked `category-editorial` document renders in the list;
  row menu offers **Preview on storefront**; list action opens
  `https://gobazarbee.com/search?cat=building-materials`; editor header link matches with
  `target="_blank"` and `rel="noopener noreferrer"`.
- **Z checks** long names + narrow/zoom widths: list at 390x844, 320x640 and 720x500 (200% zoom
  equivalent) has no horizontal overflow and keeps the full `title` tooltip; edit modal at 390px shows
  the full long name and no overflow, at 720x500 no overflow; organizer at 390px truncates the long
  label with ellipsis + full `title`, at 720x500 no overflow.

Screenshots reviewed (in `C:\Users\LENOVO\AppData\Local\Temp\opencode\catfixqc\`): `01-list.png`,
`03-create-root.png`, `05-create-duplicate.png`, `06-create-after-another.png`,
`08-create-stale-parent-recovered.png`, `10-edit-root.png`, `12-edit-server-conflict.png`,
`15-organizer-initial.png`, `16-organizer-dirty.png`, `19-organizer-mobile.png`,
`20-list-mobile.png`, `21-delete-blocked.png`, `22-delete-leaf-impact.png`, `24-list-empty.png`,
`25-detail-audit-widget.png`, `26-rbac-list.png`, `27-rbac-create-denied.png`,
`28-rbac-detail-readonly.png`, `29-category-presentation-list-menu.png`,
`30-category-presentation-editor-preview.png`, `31-list-long-name-320.png`,
`32-list-200pct-zoom-equivalent.png`, `33-edit-long-name-390.png`,
`34-organizer-long-label-390.png`.

## Files changed

- API: `packages/api/src/lib/category-admin.ts`, `category-admin-data.ts` (load rows,
  `normalizeCategoryPath`, transactional `applyCategoryReorder`), `category-audit.ts`,
  `category-write-middleware.ts` (guards, validatedBody sync, post-write hooks), new routes under
  `api/admin/buildkart/categories/{tree,reorder,audit}`, `category-tree.ts` tie-break,
  `api/middlewares.ts` policy + middleware entries, unit specs `category-admin.unit.spec.ts`,
  `category-write-middleware.unit.spec.ts`, `category-admin-data.unit.spec.ts`.
- Admin: `vite.config.ts` (revert lazy-route plugin), `main.tsx` (custom CSS import),
  `lib/client.ts` (`backendBaseUrl`), `lib/categories.ts`, `styles/category-admin.css`,
  `routes/categories/{page.tsx,create/page.tsx,[id]/edit/page.tsx,organize/page.tsx,[id]/organize/page.tsx,category-create-model.ts,components/*}`,
  `widgets/category-audit-history.tsx`, `widgets/category-detail-permission-guard.tsx`,
  `routes/content/*` preview links, `tests/category-organizer-model.test.ts`.
- Vendor: `vite.config.ts` (revert lazy-route plugin only; chunk split kept).
- Docs: `docs/implementation/catalogue-management.md`, `CHG-120.yaml`, `workflow-state.yaml`,
  this evidence file.

## Residual limitations / notes

- Custom console copy is **English-only** by explicit scope (see `catalogue-management.md`); a Hindi
  admin bundle is a console-wide i18n project. Category presentation content remains bilingual
  (`en-IN` / `hi-IN`).
- The native detail action-menu guard is a DOM-level enhancement on the upstream page (hides menus
  for roles without `product_category:update`/`:delete`, adds an accessible name otherwise). Route
  guards and API policies remain the enforcement boundary. It matches menus inside `<main>` only, so
  sidebar/user menus are untouched.
- Sibling-name uniqueness and append rank are validated just before the core write, but there is no
  database-level unique constraint/lock for simultaneous creates; handles are backed by the database
  unique index. Reorder validates a full snapshot and writes one transaction, but concurrent creates
  during a save are not locked out.
- Reorder writes directly through the resolved Postgres connection (not the Product module service)
  because the repository's rank auto-shifting breaks batch final positions; it therefore does not
  emit `product-category.updated` events. No current subscriber consumes those events for cache
  invalidation, but a future cache hook must account for this path.
- The audit table is created idempotently on first write (`CREATE TABLE IF NOT EXISTS`) rather than
  via a Medusa migration; an audit failure is logged and never blocks the category write.
  `normalizeCategoryPath` is best-effort for the same reason (logged, never fails the response).
- Category presentation preview opens the live storefront URL derived from the document key
  (`/search?cat=<handle>`); it is not a draft preview.
- The disposable rehearsal ran with RBAC disabled (auth-only stack); RBAC UI/route behaviour is
  covered by the Playwright harness with mocked permissions, and API policy declarations were not
  exercised against a role-less user in this run.
- Deployed to production on 2026-12-17 20:24 UTC under explicit human authorization (see
  Deployment record). The deployed tag `067d0de3-fin` includes one extra non-catalogue commit
  (`067d0de3`, ERP docs + Tryton script) and the finance routes from `ffeb808f` because both were
  on the same branch and image.

## Integration

- Commits: `f079d7bd` (implementation), `ba83dcc0` (docs), `e23d7140` (read-only detail menu guard +
  English-only copy scope), `fbb361ac` (real-rehearsal fixes: validatedBody sync, transactional
  reorder, path normalization, tests, docs) on `feat/product-media-upload`.
- Production tag initially `bazarbee-prod-medusa:067d0de3-fin` (descendant of `fbb361ac`), pinned
  2026-12-17 20:24 UTC; current production tag since 20:59 UTC is
  `bazarbee-prod-medusa:dac85f0e-einv`, a descendant of `3d40e906` (follow-up UI/navigation fix)
  and `fbb361ac`; original pre-CHG-120 tag `bazarbee-prod-medusa:673da5f4-pickup5`.
