# CHG-120 - Category & subcategory admin P0/P1/P2 fixes + QC

Date: 2026-12-18 - Lane: E (production-bound) - Status: implemented locally and preview-verified,
awaiting deploy approval. **Production was not modified.**

## Scope

All P0, P1 and P2 findings from the category/subcategory creation & edit flow QC and the independent
OpenAI GPT (`gpt-6.3-astra`) review:

| Finding | Resolution | Evidence |
|---|---|---|
| **P0** HEAD `d3a95ea5` lazy-route plugin broke custom admin pages (`/categories/create`, `/product-studio`, `/merchandising/*` blank, React Router “leaf route has no element or Component”) | Reverted `lazyRoutePages` in `apps/admin/vite.config.ts` and `apps/vendor/vite.config.ts`; kept the vendor `manualChunks` split. All custom routes render again; 0 leaf warnings in QC. | QC H2/H3; admin build entry `index-*.js`; screenshot `01-list.png` |
| **P0** Third-level nesting allowed by drag organizer/API (F01) | Shared `validateCategoryCreate/Update` + `planCategoryReorder` reject non-root parents, self-parents and nesting a category that has children; reorder endpoint validates the whole resulting tree; organizer has no drag, parents list roots only and locks parents with subcategories. | API tests (hierarchy cases); QC D3/D7; screenshots `15/16-organizer-*.png` |
| **P0** Create/edit validation drift, duplicates only on create, raw Zod errors (F02/F03) | One shared module `packages/api/src/lib/category-admin.ts` used by admin create, edit, organizer and API middleware: name/handle/description limits (120/120/2000), slug pattern, legacy-handle preservation while unchanged, sibling-name + global-handle checks with link, structured 409 (`existing_category_id`, `field`), friendly messages. | API tests 17; QC B4–B8, B15, C5–C10, C16 |
| **P0** Organizer saved per-drag sequentially, non-atomic (F04) | Custom accessible organizer stages all changes; one `POST /admin/buildkart/categories/reorder` batch per save, validated by `planCategoryReorder`, applied via one `upsertProductCategories` call; failure keeps draft with retry/undo. | API planner tests; QC D13–D16 (1 batch request; failure keeps draft; retry succeeds) |
| **P0** Permissions: custom create route unguarded, list/organizer actions shown to read-only users, reference API policy mismatch (F05) | Route `handle.permissions` on list/create/edit/organizer; list hides Create/Edit ranking/row Edit-Delete/selection without permission; new `/tree` + `/audit` (product_category:read) and `/reorder` (update); core write routes wrapped with create/update/delete policies; legacy `/admin/buildkart/categories` remains promotion:read for editorial pickers. | QC G1–G5, screenshots `26/27-rbac-*.png` |
| **P1** Stale parent dead-end (F06) | Invalid `?parent_category_id=` falls back to top-level with a dismissible notice while keeping the draft; tree failure offers Retry. | QC B17–B20, screenshot `08-create-stale-parent-recovered.png` |
| **P1** Edit UX: raw errors, no parent change, handle URL warning, unhandled rejections, maxLength (F03/F07/F12) | Custom edit modal `/categories/:id/edit`: shared validation, duplicate pre-check + existing link, friendly errors, 120 maxLength, legacy-handle hint, URL-change warning, explicit Parent category (roots/top-level, append note, locked with explanation + organizer link when it has children), inline server errors, no unhandled rejection (0 page errors). | QC C1–C19, screenshots `10-edit-root.png`, `12/13-edit-server-*.png` |
| **P1** Generic misleading delete prompt (F10) | Impact-aware `CategoryDeleteDialog`: parents with subcategories blocked (client + server 409); leaf shows product count, media note, soft-delete wording; bulk delete blocked if a selected parent has children. | QC E1–E4, E7; screenshots `21/22-delete-*.png` |
| **P1** Organizer a11y (F11) | Native buttons/selects with descriptive aria-labels (`Move Cement up`, `Parent category for Cement`), list structure, visible keyboard instructions, live-region announcements with category names, no drag dependency, staged draft + Undo + discard confirmation. | QC D2, D5–D12; API/UI tests |
| **P1** Repeat-create races/advanced settings (F07) | Fields and buttons freeze while saving; `addAnother` intent captured per mutation; post-reset focus; advanced-settings persistence note when non-default; handle suggestion resumes after reset. | QC B9–B13, B16 |
| **P1** Ordering/rank determinism, server append rank, 1000-row cap (F08/F09) | Server computes append rank on create/re-parent; admin/reference trees sort by rank then name then id; new tree endpoint paginates up to 50k rows and conflict checks load all pages. | API tests; QC B10/B14/C14/D16 |
| **P2** No filters/bulk actions, weak empty state, 390px issues | Custom list: search + status/visibility/level filters, expand/collapse, bulk Activate/Deactivate/Make public/Make internal/Delete, empty state CTA, no-match Clear filters; plain CSS classes for layout (avoiding missing upstream Tailwind utilities); responsive footers/dialogs. | QC A1–A10, E5–E6, E8, D18/D19; screenshots `01-list.png`, `19/20-*-mobile.png`, `24-list-empty.png` |
| **P2** No audit/revision trail | Append-only `buildkart_category_audit` (idempotent DDL), audit hook in create/update/delete middleware + reorder endpoint, audit read API, Recent changes widget on detail sidebar; audit failures never block writes. | QC F1; middleware tests (10) |
| **P2** No storefront preview for Category presentation | Preview action on Category presentation list rows and **Preview storefront** button in the editor header linking to `https://gobazarbee.com/search?cat=<keyField>`. | Admin typecheck + build; code in `content-property-page.tsx` and `content/[kind]/[documentId]/page.tsx` |
| **P2** Tests | 27 new API unit tests (rule validation, hierarchy, conflicts, reorder planner, write middleware), 6 new organizer move-builder tests, 90-check Playwright QC harness; docs updated (`catalogue-management.md`). | Outputs below |

## Verification outputs

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` (packages/api) | pass (0 errors) |
| `bun test src/lib/__tests__/category-admin.unit.spec.ts src/lib/__tests__/category-write-middleware.unit.spec.ts` | **27 pass, 0 fail** (125 expects) |
| `bun test src/lib/__tests__` (all API lib unit suites) | **134 pass, 0 fail** (419 expects, 12 files) |
| `bun test ./tests/category-reference-tree.test.ts` (services/backend) | 1 pass, 0 fail |
| `bunx tsc --noEmit -p tsconfig.app.json` (apps/admin) | pass (0 errors) |
| `bun run build` (apps/admin, `tsc -b && vite build`) | pass (entry ~6.38 MB + vendor chunks) |
| `bun test tests` (apps/admin/tests) | **18 pass, 0 fail** (24 expects, 3 files) |
| `bun run build` (apps/vendor) | pass |
| Playwright QC harness (`category-fix-qc.mjs`, production admin build + mocked API, 1440×1000 + 390×844) | **90 checks: 86 pass, 0 fail, 4 info**; `pageErrors: []`; no unhandled rejections; only deliberate mocked 409/500 network log lines; screenshots reviewed |

Playwright QC coverage (check IDs in harness output):

- **A1–A10** list renders roots + children, Edit ranking/Create visibility, collapse toggle, search
  with parent label, status/visibility/level filters, no-match + clear filters.
- **B1–B20** create: route/permissions/focus, roots-only parent picker, auto handle, friendly invalid
  handle, duplicate sibling name + link, duplicate handle, advanced settings note, add-another
  payload/reset/refocus, final create navigation, server 409 conflict mapping, pending freeze, stale
  parent recovery in place, top-level submit after recovery, tree failure + Retry.
- **C1–C19** edit: custom route, prefilled values, locked parent for parents with children,
  subcategory link list, invalid handle rejected client-side with friendly copy, no raw schema
  errors, duplicate handle warning, URL-change warning, legacy handle unchanged valid / changed slug
  validated, child edit + parent selector, re-parent payload parent-only (server appends), store +
  navigation, inline server conflict with link and no unhandled rejection, generic 500 inline alert,
  leaf-root re-parent, 120-char name cap.
- **D1–D19** organizer: baseline count, accessible names, locked parent row (no grandchild option),
  disabled Save/Undo on baseline, root swap announcement + staged count, child swap, child moved to
  another root, Save/Undo enabled, Undo reset, discard prompt + keep editing + confirm discard, atomic
  save failure inline + draft kept with one batch request, retry success with batch of 2 moves,
  navigates back with toast, final root order, detail organizer route, 390px no horizontal overflow
  (organizer + list).
- **E1–E8** delete/bulk/empty: parent delete blocked with explanation, cancel closes, leaf impact
  copy (5 products, soft-delete wording, no “cannot be undone”), confirm DELETE + toast + refresh,
  selection bulk bar, bulk Activate (2 updates, selection cleared), bulk delete blocked by parent,
  empty state CTA + Edit ranking hidden.
- **F1–F2** category detail: Recent changes audit widget renders seeded entries with actor and
  summary; Add subcategory widget still present.
- **G1–G5** RBAC read-only (`rbac` feature flag + `product_category:read`, `product:read`): list hides
  Create/Edit ranking/row Edit/Delete/checkboxes; direct `/categories/create`, `/categories/:id/edit`,
  `/categories/organize` show Access Denied with the required permission; detail hides Add
  subcategory but shows audit history.
- **H1–H3** routing regression: custom create route renders; other custom routes render; 0
  “leaf route does not have element or Component” warnings.

Screenshots reviewed (in `C:\Users\LENOVO\AppData\Local\Temp\opencode\catfixqc\`): `01-list.png`,
`03-create-root.png`, `05-create-duplicate.png`, `06-create-after-another.png`,
`08-create-stale-parent-recovered.png`, `10-edit-root.png`, `12-edit-server-conflict.png`,
`15-organizer-initial.png`, `16-organizer-dirty.png`, `19-organizer-mobile.png`,
`20-list-mobile.png`, `21-delete-blocked.png`, `22-delete-leaf-impact.png`, `24-list-empty.png`,
`25-detail-audit-widget.png`, `26-rbac-list.png`, `27-rbac-create-denied.png`.

## Files changed

- API: `packages/api/src/lib/category-admin.ts`, `category-admin-data.ts`, `category-audit.ts`,
  `category-write-middleware.ts`, new routes under `api/admin/buildkart/categories/{tree,reorder,audit}`,
  `category-tree.ts` tie-break, `api/middlewares.ts` policy + middleware entries, two new unit specs.
- Admin: `vite.config.ts` (revert lazy-route plugin), `main.tsx` (custom CSS import),
  `lib/client.ts` (`backendBaseUrl`), `lib/categories.ts`, `styles/category-admin.css`,
  `routes/categories/{page.tsx,create/page.tsx,[id]/edit/page.tsx,organize/page.tsx,[id]/organize/page.tsx,category-create-model.ts,components/*}`,
  `widgets/category-audit-history.tsx`, `routes/content/*` preview links, `tests/category-organizer-model.test.ts`.
- Vendor: `vite.config.ts` (revert lazy-route plugin only; chunk split kept).
- Docs: `docs/implementation/catalogue-management.md`.

## Residual limitations / notes

- The native category detail page's `...` action menu still lists Edit/Delete for a read-only
  operator; Edit is blocked by the route guard and Delete by the core API policy. The custom list,
  create, edit, organizer and Add-subcategory widget are fully permission-aware.
- Custom console copy is English-only, consistent with the other custom admin screens (upstream
  i18n keys are not available for new copy).
- Sibling-name uniqueness and append rank are validated just before the core write, but there is no
  database-level unique constraint/lock for simultaneous creates; global handles are backed by the
  database unique index. The reorder planner validates the full snapshot and sends one batch call.
- The audit table is created idempotently on first write (`CREATE TABLE IF NOT EXISTS`) rather than
  via a Medusa migration; an audit failure is logged and never blocks the category write.
- Category presentation preview opens the live storefront URL derived from the document key
  (`/search?cat=<handle>`); it is not a draft preview.
- A full disposable Medusa/Postgres integration run (real core-route middleware ordering and
  `upsertProductCategories` transaction behaviour) was not executed locally; unit tests mock the
  scope and the Playwright harness mocks the API. Run the CHG-104-style disposable DB rehearsal
  before enabling the production image.
- Production deploy requires rebuilding `bazarbee-prod-medusa` (admin bundle + API) and explicit
  human approval.

## Integration

- Commit `cc3948e7` was rebased onto `673da5f4` (current `feat/product-media-upload`, which added
  the Mercur stable-chunk split) as **`f079d7bd`** with no conflicts: the lazy-route plugin revert
  and the new `mercur-admin`/`mercur-vendor` chunk isolation coexist.
- Post-rebase re-verification: admin typecheck + build pass, admin tests 18 pass, vendor build pass,
  Playwright QC harness **86 pass / 0 fail / 4 info**, 0 page errors; API typecheck + 27 category
  tests pass. Merged fast-forward into `feat/product-media-upload` and pushed to origin
  (`673da5f4..f079d7bd`). Production untouched.
