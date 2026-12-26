# CHG-132 — Single product CSV with pickup routing (no companion upload)

Date: 2026-12-27 · Lane E · Branch `feat/single-csv-pickup-routing` ·
Status: **deployed and verified in production** as
`bazarbee-prod-medusa:26c968d0-chg132r3` (source commit `26c968d0`). Revisions 1 and 2
independent reviews returned BLOCK; revision-3 fixes passed independent re-review **PASS**;
post-deploy production **Validate-only** checks passed. No production Apply was performed.

Trigger: user requested one product CSV only (with pickup details) and no separate pickup
routing CSV upload. Follow-up answers: the product CSV drives SKU pincodes, and one SKU must
support multiple pickup points for different buyer-pincode groups.

Canonical operator rules: `docs/implementation/single-csv-pickup-routing-2026-12-27.md`.

## 1. Decisions

- Add `pickup_service_pincodes` and `pickup_routing_active` to the product template/master.
  - `pickup_service_pincodes` accepts comma/pipe six-digit pincodes or ranges (max 500
    expanded per row); `ALL` or `*` = SKU default fallback; blank = keep current routing.
  - `pickup_routing_active` accepts the existing active grammar; blank defaults `yes` for a
    routing row and export writes `yes`/`no`.
- A product row with pickup address + service pincodes drives SKU-specific routing through
  the existing `bulkUpsertPickupRouting` batch (merge semantics). Existing seller-wide routes
  stay intact; no silent coverage widening.
- Multiple pickup points for one SKU: first row for seller+SKU is the product row; subsequent
  rows must be pickup-routing-only (product/commerce cells blank, identity + pickup routing
  cells filled). They update routing only and are labelled action `route`.
- Admin Import page now has **one CSV upload**. Companion routing upload input, mode selector,
  routing results table, and separate routing template/master buttons were removed from the
  page UI. Legacy API `routing_rows` remains accepted for compatibility/tests only.
- Master export includes explicit SKU-specific coverage rows (SKU defaults as `ALL`, extra
  points as routing-only rows). Inherited seller-wide coverage is intentionally not duplicated
  onto every SKU row; blank stays keep-current.

## 2. Code changes

- `services/backend/packages/api/src/lib/product-import-single-csv.ts` (new): routing cell
  parsing/default token, product-vs-routing-repeat classification, duplicate detection helpers.
- `services/backend/packages/api/src/api/admin/buildkart/product-import/route.ts`: converts
  product-CSV routing rows into routing plan input with true CSV line numbers; maps routing
  errors back to product rows; rejects invalid routing before Apply writes; applies route-only
  rows without product updates; updates operator notes.
- `services/backend/packages/api/src/lib/product-import-routing.ts`: optional supplied line
  numbers for validation errors.
- `services/backend/packages/api/src/lib/product-master-export.ts`: adds the two routing
  columns, loads coverage, exports explicit SKU pickup routes/multi-point rows/default `ALL`.
- `services/backend/packages/api/src/lib/product-import-fulfilment.ts`: R3 error points to
  `pickup_service_pincodes` in product CSV instead of companion routing CSV.
- `services/backend/apps/admin/src/routes/products/import/page.tsx`: single upload UI, new
  template columns/example, updated guidance/banner, route-row labels, Apply disabled when
  route validation has errors, removed separate routing file UI.
- Tests: new `product-import-single-csv.unit.spec.ts`; route parity, routing, fulfilment and
  master export tests updated (including multi-point export, explicit default, invalid pincode,
  route-only row and new-product creation paths).

## 3. Local verification (27 Dec 2026)

- Revision 3: Jest unit (excluding 3 Bun-only suites): **21 suites / 239 tests pass**
  (revision 1: 228, revision 2: 234; 5 new revision-3 regression tests).
- Revision 1-3: Bun suites **3 suites / 31 tests pass**.
- `packages/api tsc --noEmit`: exit 0. `apps/admin tsc -b`: exit 0.
- Disposable stack: local `chg132-qc-postgres` (commerce + Experience), Redis, NATS,
  Experience API (`PICKUP_COVERAGE_MODE=enforced`), Medusa watch API, admin Vite preview.
  Fixtures seeded locally; no production credentials/data.
- Integrated real Medusa/Experience API cases (all `chg132-qc-integration.mjs`, pass):
  - Blank pickup cells on two existing SKUs: Validate `ready 2/2`, Apply `updated 2/2`,
    zero routing batches, seller-wide coverage unchanged.
  - One SKU, three pickup points via primary row + two routing-only repeats:
    Validate `ready 3/3` actions `update,route,route`; Apply `updated 3/3`, coverage upserted
    **5** (one + two + two pincodes), points reused/created correctly; seller-wide route remains;
    product updated only once.
  - `ALL` default row: Validate `ready 1/1`, Apply `updated 1/1`, one default coverage row
    (`customer_pincode NULL`) written.
  - Invalid service pincode `30200`: Validate row failed with six-digit error and routing
    totals invalid; Apply returned **422** before writes; batch/coverage counts unchanged.
  - Master export (51-column → **53-column** header; 192 rows for seeded duplicate offers):
    explicit SKU multi-point routes exported as one product row + two routing-only rows, default
    exported as `ALL`; exported affected SKU subset validated `ready 4/4` (3 route rows +
    default). Note: the seeded fixture has two offers for some SKUs, which the pre-existing
    duplicate seller+SKU rule rejects on a full seeded master export; this is fixture data, not
    a CHG-132 regression. Production master was 108 unique rows before this change.
  - New product creation from one CSV with two pickup points: Validate `create,route` both ready;
    Apply `created 1`, `updated 1`, `failed 0`; both coverage rows present and product variant
    exists.
  - Revision-2 additions in the same disposable harness: explicit inactive route
    (`pickup_routing_active=no`) Validate/Apply succeeds and exports with active `no`; blank-SKU
    product row with pincodes fails and writes no seller-wide route; mixed valid/invalid product
    rows with `approved_rows:[2]` apply only the approved row's routing (failed row pincode absent
    from coverage); exported affected SKU subset including inactive route row validated
    `ready 5/5`. Re-run after fixes passed all cases.
- Admin visual QC (Playwright 1440×900, authenticated local preview):
  - `routing-file-input` count 0, `routing-upload-section` count 0, one CSV file input only.
  - Valid single-CSV row shows "Validated — not saved yet", ready row, routing note
    "Pickup routing from this CSV row will be applied for this SKU; no single pin is written.",
    Apply enabled.
  - Invalid pincode row shows Not valid, Apply disabled, error visible.
  - No post-login console errors. Local screenshots:
    `C:\Users\LENOVO\AppData\Local\Temp\opencode\chg132-qc-single-csv-valid.png` and
    `...-invalid.png`.
- Revision-1 candidate (superseded by revision-2 fixes): `bazarbee-prod-medusa:c6b4ced0-chg132qc`
  built from commit `c6b4ced0`; passed revision-1 harness only. Do NOT deploy this tag.
- Revision-2 production-configured candidate (local only, superseded):
  `bazarbee-prod-medusa:5b8a14a1-chg132r2` built from commit `5b8a14a1` (image ID
  `sha256:c15f0ea7bee7a752cdaa3c656bcf4f298f2fee221590a34a1a3844fa0eaf30cd`);
  passed revision-2 harness only. Do NOT deploy this tag.
- **Revision-3 production-configured candidate (local only):**
  `bazarbee-prod-medusa:26c968d0-chg132r3` built from commit `26c968d0` (image ID
  `sha256:86f22b5dccbed8ff8b0bff8983df43fdded90a929800f5fc5ffef940060201d3`).
  Admin bundle `mercur-admin-CbNkxv_E.js` (8,533,881 bytes) contains new help, warnings rendering,
  and lacks `routing-file-input`; compiled route JS includes the product-CSV routing error,
  `approved_rows` guard, pending Validate readiness checks and failed-source-row tracking.
  Container `/health` 200 and the full revision-3 disposable integration harness passed
  (`CHG132_BASE=9012`), including multi-point SKU, inactive route, explicit ALL default, invalid
  422, exported subset roundtrip, blank-SKU guard, mixed failed-row filtering and new-product
  creation. Candidate is local-only; not uploaded/pinned/deployed.

## 4. Revision-1 independent review BLOCK and revision-2 fixes (27 Dec 2026)

- Independent read-only reviewer verdict: **BLOCK**. Findings:
  1. HIGH — blank-SKU product row became a seller-wide route and was applied even though the row
     failed.
  2. HIGH — routing batch included failed/unapproved rows and ran before product-row validation;
     new-SKU creation failure could leave coverage behind.
  3. MEDIUM — `pickup_routing_active=no` product row failed Validate and inactive exported route
     could not round-trip.
  4. MEDIUM — `delivery_only` contradiction checked only the explicit cell, not the existing
     product's effective mode.
  5. LOW — routing-only classifier omitted `fulfilment_mode`; hand-maintained field list fragile.
  6. LOW — legacy `routing_mode=replace` remained reachable alongside product-sourced routing.
  7. NIT — admin `RowResult.action` type missed `"route"`.
- Revision-2 fixes (committed as `5b8a14a1`; candidate `5b8a14a1-chg132r2`):
  - `routingRowFromProductRow` returns null without `variant_sku`; product CSV can never create a
    seller-wide route. Blank-SKU row fails with existing product validation errors.
  - Apply parses `approved_rows` before routing conversion, excludes unapproved product rows from
    routing input/entries, and rejects Apply without `approved_rows` when product rows carry
    routing. Route-only repeats also require their primary row to have succeeded.
  - Product-sourced routing rejects `routing_mode:"replace"`; merge preserves seller-wide routes.
  - If an approved product row still fails during Apply, the routing batch is rolled back and
    re-applied with only successful/legacy entries (route source row tracked per entry); pin
    clearing skips offers whose source rows all failed.
  - Explicit routing rows pass `routingExplicit` through `UpdatePlanContext`/`planFulfilmentRow`
    so inactive explicit routes validate/apply; export can round-trip `pickup_routing_active=no`.
  - Effective `delivery_only` check now uses `modeCell ?? snapshot.fulfilment.mode`; route-only
    repeat rows check existing product metadata effective mode too.
  - `fulfilment_mode` added to non-pickup product fields; repeat rows carrying it fail duplicate
    rules instead of silently ignoring it. Updated plan/docs: repeat rows leave `fulfilment_mode`
    blank.
  - Admin `RowResult.action` includes `"route"`.
- Revision-2 local checks pass: **21 Jest suites / 234 tests**, **3 Bun suites / 31 tests**,
  API/admin tsc, re-run disposable integration above. `product-bulk-update.ts` added to CHG-132
  scope lock for `routingExplicit`. Production remains untouched on
  `bazarbee-prod-medusa:4c8b4a39-chg131r2`.

## 5. Revision-2 independent re-review BLOCK and revision-3 fixes (27 Dec 2026)

- Independent read-only reviewer verdict on revision 2: **BLOCK**; all seven prior findings were
  confirmed fixed. Remaining findings:
  1. MEDIUM — `delivery_only` product with stale explicit SKU coverage exported routing cells that
     failed Validate on re-import.
  2. MEDIUM — same-file primary row switching to `delivery_only` plus a route-only repeat passed
     Validate but failed Apply.
  3. MEDIUM — pickup-only Validate readiness could rely on routing from a row that failed product
     validation in the same file; Apply excludes failed rows, so the ready row later failed.
  4. LOW — seller handle spelling difference in route-only grouping.
  5. LOW — post-Apply routing rollback/re-apply warnings were not rendered in Admin UI; routing
     plan row status could show applied for a failed source row.
  6. LOW residual — Experience rollback restores coverage only (orphan pickup points remain) and
     refuses if a later batch touched the seller; limited tests for pin-clear skip/rollback failure.
- Revision-3 fixes (committed as `26c968d0`; candidate `26c968d0-chg132r3`):
  - `product-master-export.ts`: skip explicit SKU route cells/repeat rows when product effective
    mode is `delivery_only`; export unit test added.
  - `route.ts` route-only repeat branch uses primary row's explicit `fulfilment_mode` first, then
    live product metadata; same-file delivery_only switch/new product rejects repeats at Validate.
  - `route.ts` Validate defers pickup-only readiness checks until row results are known, filters
    planned routing entries to rows ending ready (mirroring Apply approved subset), and re-checks;
    regression test for failed duplicate row readiness leak added.
  - `route.ts` seller handle map added to `resolveSellerIdByRaw` for grouping; `failedRoutingSourceRows`
    marks plan rows failed when Apply source failed; admin Results renders `routing.warnings`.
  - Added tests for same-file mode transition, delivery_only exported row acceptance, rollback
    failure warning; full suite now 21 suites / 239 tests.
- Residual limits recorded: Experience rollback/re-apply restores coverage history only, so a
  rollback can leave orphan pickup points; Experience refuses rollback if a later committed batch
  touched the same sellers (warning rendered, failed row routing may remain). These are existing
  platform limits; normal single-CSV Apply filters unapproved/failed rows before writing.
- Revision-3 candidate `26c968d0-chg132r3` passed the full disposable harness; revision-2
  candidate `5b8a14a1-chg132r2` is superseded/do-not-deploy.

## 6. Revision-3 independent review PASS and pending authorization (27 Dec 2026)

- Independent read-only reviewer verdict on revision 3: **PASS** — all revision-2 BLOCK findings
  fixed, regression tests pass, no new Medium/High defect. Reviewer reran full Jest **21 suites /
  239 tests**, API `tsc --noEmit`, admin `tsc -b`; all 9 changed files within CHG-132 scope lock.
- Low residuals recorded (non-blocking):
  1. Deferred pickup-only readiness can downgrade a primary row after its route-only repeat was
     evaluated; Apply remains safe via approved-row/primary dependency and batch rollback.
  2. Routing response totals still count raw plan validity for failed product-source rows while
     result status is failed; no write impact.
  3. Seller resolution precedence differs only on contrived name/handle collisions.
  4. Experience rollback restores coverage history only (orphan points remain) and refuses if a
     later batch touched sellers; warning now rendered in UI.
- Reviewer did not independently access production/Docker/candidate; those remain evidence-recorded
  gates. Production remains unchanged on `bazarbee-prod-medusa:4c8b4a39-chg131r2`; superseded
  candidates `c6b4ced0-chg132qc` and `5b8a14a1-chg132r2` must not be deployed.

## 7. Pending before production (cleared by §8)

- Explicit human production authorization for CHG-132 revision 3 — received 2026-12-27 via chat
  confirmation; deployed per §8.

## 8. Production release — 27 Dec 2026

- **Authorization:** human answered **“Yes, deploy to production (Recommended)”** to the CHG-132
  deployment question after local QC and independent PASS. No production Apply authorized.
- **Source/build:** branch `feat/single-csv-pickup-routing` pushed to `origin`; production worktree
  `/opt/bazarbee-production/release-26c968d0` at
  `26c968d0f3bddaec259d04116a3978abb483c4ef`. Server-built image
  `bazarbee-prod-medusa:26c968d0-chg132r3`, server image ID
  `sha256:5b1f168f346f8733fccbd6e7c61ebd6d780e1fb25a1abe8b58c2817ef97c1efb`
  (build log `artifacts/build-26c968d0-chg132r3.log`, 21:03:17Z–21:08:33Z). Server image statics:
  admin bundle `mercur-admin-CbNkxv_E.js` 8,533,881 bytes with new help, warnings rendering and
  no routing upload; compiled route has approved_rows guard, replace rejection, pending Validate
  readiness and failed-source-row tracking.
- **Pre-switch backups (verified):**
  - `.env.bak-chg132-20261226T210842Z` (1,339 bytes, identical to `.env`); plus
    `.env.bak-chg132-preswitch-20261226T210852Z`.
  - `artifacts/buildkart-before-chg132-20261226T210842Z.dump` (2,583,547 bytes; `PGDMP`;
    `pg_restore --list` 1,433 lines).
  - `artifacts/buildkart_experience-before-chg132-20261226T210842Z.dump` (862,112 bytes;
    `PGDMP`; `pg_restore --list` 351 lines).
- **Controlled switch:** `.env` pin changed to
  `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:26c968d0-chg132r3`; compose recreated only
  `medusa-api` and `medusa-worker` together (`--no-deps`), API healthy and worker running by
  21:09:07Z. Experience API/event workers, web, Flutter, Postgres, CMS, Tryton and Workspace were
  not recreated; no schema migration.
- **Post-deploy Validate-only (live production, applied=false):**
  - A (backward compatible) — two corrected Minigold SKUs with Basanwada pickup details and blank
    `pickup_service_pincodes`: HTTP 200 `ready 2/2`, `routing_governed 2`.
  - B — same SKUs with uncovered Mumbai address: HTTP 200 `failed 2/2`, `routing_governed 2`,
    error directs adding `pickup_service_pincodes` / active covered point.
  - C — live master export **53 columns, 108 rows**: HTTP 200 `ready 108/108`, `failed 0`;
    routing plan totals 14 valid default rows (explicit cement SKU defaults), applied null.
  - D — single-CSV multi-point Validate-only for Minigold MG44: two rows (primary + routing-only
    repeat with blank `fulfilment_mode`) at two pickup points/pincodes: `ready 2/2`, actions
    `update,route`, routing totals `rows 2 / valid 2 / route_rows 2 / pincodes 2`, applied null.
  - E — single-CSV inactive explicit route (`pickup_routing_active=no`): `ready 1/1`, routing
    valid 1, applied null.
  - Initial D harness invocation accidentally spread `fulfilment_mode: "both"` onto the repeat row
    and correctly produced a duplicate error; script fixed to leave it blank and re-run passed.
    No writes occurred in any Validate-only call (`applied:false`).
- **Post-deploy health/integrity:**
  - Public: API `/health` 200; storefront 200; app 200; ops 302 (Cloudflare Access).
    Unauthenticated import 401; internal coverage 403.
  - Logs since deploy: `medusa-api` 0 error lines, `medusa-worker` 0 error lines.
  - DB counts unchanged: commerce products 674 / variants 679 / sellers 1 / offers 1,902;
    Experience pickup points 3 / coverage rows 3,350 / upload batches 8; 0 batches and 0 coverage
    rows created since deploy.
  - Containers: `medusa-api` healthy, `medusa-worker` running on new image; prior services
    unchanged and healthy.
- **Residual / not claimed:** no production Apply was run; actual pickup routing/product writes
  remain operator action after reviewing their file. Low residuals from revision-3 review remain
  documented (deferred primary downgrade vs route-only repeat, raw routing plan total counting,
  contrived seller name/handle collision precedence, Experience coverage-only rollback). Superseded
  candidate tags `c6b4ced0-chg132qc` and `5b8a14a1-chg132r2` were not deployed.
- **Rollback:** in `/opt/bazarbee-production`, restore `.env.bak-chg132-20261226T210842Z` to `.env`
  (or set `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:4c8b4a39-chg131r2`) and run
  `docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps medusa-api medusa-worker`.
  No schema change shipped; no DB restore required for code rollback.
