# CHG-131 — Bulk import pickup-routing parity (validate/apply) + master-CSV flow

Date: 2026-12-26 · Revision-2 QC updated 2026-12-27 · Lane E (production-bound; local iteration lane B) · Branch
`feat/import-routing-parity` · Status: independent review returned **BLOCK**; revision-2 fixes
committed as `4c8b4a39` and locally verified including production-configured candidate image;
**independent re-review pending; not deployed**.

## 1. Trigger

Live import (26 Dec) of two tyre rows failed at Apply:

```
Pickup pincode routing is configured for this seller. Update pickup routing through the bulk
import Pickup pincode routing CSV instead of assigning a single pickup point.
```

Rows carried `Minigold_3.00*18_Rear_MG44/MG49` (asterisk SKUs; live SKUs use `-`) plus pickup
address cells, with no companion routing CSV. Nothing was written (rows skipped). Root causes:

1. Operator file: wrong SKU spelling (create instead of update) + pickup cells on a
   routing-governed seller (`PICKUP_COVERAGE_MODE=enforced`, 3,336 seller-wide routes).
2. System: CHG-124 P0 — Validate ignored existing coverage when no routing CSV was uploaded, so
   the row validated `ready` and only Apply hit the Product Studio routing guard (422).

Flow contract and operator guidance: `docs/implementation/product-master-update-flow-2026-12-26.md`.

## 2. Rules implemented

- **R1** Validate and Apply derive `routingActive` identically from existing coverage plus
  uploaded routing CSV's proposed merge/replace result (`fetchPickupCoverage` cached per seller;
  coverage lookup failure returns 502 before import). Existing-pin carry-forward also fails
  closed (502 before any write) when the pickup-point register lookup fails; an outage is never
  treated as an inactive pin.
- **R2** Routing-governed row whose pickup address matches an active covered point or planned
  companion point → accepted, no single pin, no new coverage; legacy pins cleared. Product-row
  pickup addresses never synthesize a SKU-default routing row.
- **R3** Routing-governed row whose address does not match → row error in the shared planner, so
  Validate and Apply report it identically.
- **R4** Blank fulfilment/pickup cells → no-op (`informationalOnly`), master round-trip stays green.
- **R5** Creates under routing never carry a pin; SKU-default coverage only from an explicit
  routing CSV default row (blank `pickup_service_pincodes`). Companion routing may carry an
  existing active pin into a SKU default to preserve current serviceability when no explicit
  default is uploaded.
- **R6** Sellers without routing keep existing point reuse/creation and `delivery_only` clearing.

## 3. Code

- `packages/api/src/lib/product-import-fulfilment.ts`: `coveredPoints` input; R2 match rule; R3
  error; pin-clear only when a pin exists; blank-cell early return marks `informationalOnly`.
- `packages/api/src/lib/product-import-routing-context.ts`: shared pre-write resolver accounts for
  seller/SKU scope, merge overwrites, replace removals, inactive routes and new companion points.
- `packages/api/src/lib/product-bulk-update.ts`: `UpdatePlanContext.routingCoveredPoints`.
- `packages/api/src/api/admin/buildkart/product-import/route.ts`: async coverage-aware
  `routingActiveFor` (update + create paths), pre-write register check, predictive pickup-only
  readiness for companion CSV, `RowResult.routing_governed` / `routing_note`. Revision 2 removes
  product-row → SKU-default synthesis and fails closed on pickup-point lookup errors during
  existing-pin carry-forward.
- `packages/api/src/lib/product-import-routing.ts`: `productPickupAddresses` input is used only
  for explicit-default conflict validation; never writes coverage.
- `apps/admin/src/routes/products/import/page.tsx`: governance banner, per-row note and routing
  template download for R3 errors; revision 2 help text/banner states product pickup cells never
  add coverage.
- Tests: `product-import-fulfilment.unit.spec.ts`, `product-import-routing-context.unit.spec.ts`,
  `product-import-route-parity.unit.spec.ts`; updated `product-import-routing.unit.spec.ts` and
  `product-fulfilment.unit.spec.ts`. Revision 2 adds exact routing-write entry assertions,
  explicit-default coverage, no-synthesis combined route, and pickup-point outage coverage.

## 4. Local verification

- Revision 2: Jest unit (excluding 3 Bun-only suites): 20 suites / 216 tests pass (4 new
  route tests). 3 `bun:test` suites fail to load under Jest; `bun test` separately passes
  31 tests. Revision 1 had 212 Jest tests; see §9 for revision-2 evidence.
- API `tsc --noEmit`: exit 0. Admin `tsc -b` + `vite build`: exit 0; local build warned that
  dashboard plugin loading failed due to simulated payment config and used `/` base.
  **This build is not a release artifact.**
- Read-only desktop backup: 51 columns, 108 rows, blank pickup/fulfilment cells for all 108;
  two corrected Minigold hyphen SKUs present. Enriched desktop master was not edited.

## 5. Live read-only proofs (production, no writes)

### BEFORE — deployed image `bazarbee-prod-medusa:1f8496c3-removevariant20`

Validate-only `POST /admin/buildkart/product-import` from inside `medusa-api` (admin session,
port 9010):

| Case | Rows | Result |
|---|---|---|
| A covered Basanwada address, hyphen SKUs | 2 | `ready 2/2`, `routing_governed` absent (old code) |
| B uncovered Mumbai address, hyphen SKUs | 2 | `ready 2/2` — **P0 reproduced** (Apply would 422) |
| C full master (108 rows, blank pickup) | 108 | `ready 108/108`, 0 failed |

### Earlier local planner — temp module inside the live container (removed afterwards)

`product-import-fulfilment-qc.ts` + harness executed via `medusa exec` against the live pickup
register (3,350 coverage rows; covered points `pp_129ada…` Danpur + `pp_b1672…` Basanwada):

```
CASE_A {"errors":[],"saveInput":{"mode":"both"},"informationalOnly":false}
CASE_B {"errors":["Pickup pincode routing is configured for this seller and the row's pickup address does not match an active covered pickup point. Update pickup routing through the bulk import Pickup pincode routing CSV instead of assigning a single pickup point."],"saveInput":null}
CASE_BLANK {"errors":[],"saveInput":null,"informationalOnly":true}
```

Container verified clean afterwards (`ls src/lib | grep qc` → 0); medusa-api healthy, 0 restarts;
no artifacts left except the retained `product-master-qc-parity-20261226.csv` export copy.
**This preceded the current route resolver changes** and is not production proof of the final
code or end-to-end Validate/Apply parity.

## 6. Residuals / notes

- A disposable local preview stack is used for §8/§9; shared staging and production databases
  were not used for writes.
- Independent diff QC was performed and returned **BLOCK** on two findings (P0/P1). Revision-2
  fixes are locally verified in §9; a fresh independent re-review is pending. Hosted-staging
  publication has not occurred. Do not claim either gate passed from local preview evidence.
- P2 residual: a misspelled new SKU still follows the explicit create path; the UI labels it
  “Will create new product”. Creates under routing never pin and add no coverage.
- No production Apply was run as part of this fix. Production still runs
  `bazarbee-prod-medusa:1f8496c3-removevariant20`. A post-release validate-only proof cannot be
  done against the old production image.
- `routingNotes`/banner are informational; the guard behaviour lives in the shared planner.
- Master export shape unchanged (51 columns); enriched desktop copies with extra columns
  (`feature_brief`, `detailed_specs`, `spec_source`) are not import input.

## 7. Deploy plan (conditional human request, remaining gates)

1. Revision-2 local verification passed (§9); obtain a fresh independent diff/QC PASS on the
   revision-2 diff, and rebuild/rehearse the production candidate from that exact commit. Do not
   mutate shared staging data. The request to QC first and then update production is conditional
   on these release gates, not permission to skip them.
2. Verify the exact candidate image and production pin; create production DB and env backups
   (`.env.bak-chg131-<ts>`). Recreate medusa-api/medusa-worker together only after gates pass.
3. Post-deploy **validate-only** re-run of cases A/B/C (expect A ready + `routing_governed`,
    B failed at Validate with R3 message, C 108/108 ready); do not Apply without separate
    operator authorization.
4. Rollback: previous image; no schema or experience-api change.

## 8. Disposable preview / release-candidate QC — revision 1 (before independent review)

These results were recorded before independent review and are superseded where they conflict
with §9. In particular, companion `replace` showed **2 coverage upserts** because the revision-1
route synthesized a SKU default from the product row; that was the P0 finding and is now removed.

- Source: `9b3e6033` (includes CHG-131 code commit `ac00a537`); worktree clean after
  Medusa-generated route types were restored. Production still runs
  `bazarbee-prod-medusa:1f8496c3-removevariant20` on API and worker.
- Isolated services: local `chg131-qc-postgres` (commerce + Experience databases),
  `chg131-qc-redis`, `chg131-qc-nats`, Medusa watch API, Experience API with
  `PICKUP_COVERAGE_MODE=enforced`, and an admin Vite preview. All fixture seller,
  catalogue, point and pincode data were seeded locally; no live credentials or production
  data were copied into the preview.
- Real authenticated `POST /admin/buildkart/product-import` through both the dev API and
  the production-configured candidate image against the disposable databases:
  two covered existing-SKU rows `ready 2/2` then `updated 2/2`, no product pins;
  two uncovered rows `failed 2/2` at Validate and Apply with zero updates;
  blank pickup rows `ready 2/2` then `updated 2/2`;
  a row from the real master export with blank pickup cells `ready 1/1`;
  companion `replace` row `ready 1/1` then `updated 1/1` with 2 coverage
  upserts and 1 removal; the new point then validated and the old point failed.
  These were fixture SKUs, **not** the live Minigold rows or the 108-row production master.
- Admin preview at `/dashboard/products/import`: authenticated local Playwright Validate
  of uncovered and covered fixture CSVs at 1440×900. Both result screens were visually
  inspected; failed rows show a red error and routing-template link, covered rows show
  the routing note and “Validated — not saved yet”. No post-login browser console errors.
  Local screenshots: `C:\Users\LENOVO\AppData\Local\Temp\opencode\chg131-qc-admin-{uncovered,covered}.png`.
- Fresh test separation: 20 Jest suites / 212 tests pass (the 3 `bun:test` files excluded
  from Jest); 3 Bun suites / 31 tests pass. The unfiltered Jest command cannot resolve
  `bun:test` in its three Bun-only suites; this is a runner split, not a failing assertion.
- Local commerce and Experience `pg_dump -Fc` backups were restored into new disposable
  databases with `pg_restore --exit-on-error`; count parity: commerce
  52 products / 52 variants / 4 sellers / 190 offers, Experience
  2 points / 2 coverage rows / 2 batches at the backup point.
- Unauthenticated Medusa import route returns 401; Experience coverage route returns 403.
  Production-configured Docker candidate `bazarbee-prod-medusa:9b3e6033-chg131qc`
  built once successfully (`sha256:a65722dbbea48b2b3fec86701956d93569fcaaa2e6ca2f0e4788a48b200ad7bc`);
  its bundled admin JS includes `routing_governed`, `routing-file-input`,
  `pickup-routing-template.csv` and `import-validate-status`. Candidate container
  served `/health` 200 and passed the same integrated cases with staging runtime
  settings and disposable local databases. Candidate is **local only**—not uploaded,
  pinned, or deployed on the production host.

**Open gates:** a separate reviewer’s diff/QC verdict; production image handoff and
pre-switch production backup; post-release Validate-only proofs. A local release-image
rehearsal is not a hosted-staging release.

## 9. Independent review BLOCK and revision-2 fixes — 27 Dec 2026

- **Independent reviewer verdict: BLOCK.**
  - **P0 — coverage widening:** a product-row pickup address plus a companion seller-wide
    routing CSV still synthesized a SKU-default coverage entry (`route.ts` revision-1 lines
    500-524, 622-634). The synthesized default can make previously excluded buyer pincodes
    serviceable. Route tests mocked the routing write without asserting its entries.
  - **P1 — points outage swallowed:** existing-pin carry-forward caught a failed
    `pickupPointsForSeller` lookup as inactive (revision-1 lines 635-659). Preflight fetched
    points only for entries with `point_id`, so Validate could pass and Apply could write routes
    and clear pins without the intended preserved default.
  - **P2 residual:** typo SKU remains an explicit create path; UI says “Will create new product”.
    Creates under routing never pin or add coverage.
- **Revision-2 fixes (committed locally as `4c8b4a39`; not deployed):**
  - Removed product-row → SKU-default synthesis from `product-import/route.ts`. Product-row
    pickup addresses only feed explicit-default conflict validation in
    `product-import-routing.ts` (`productPickupAddresses`), never coverage writes.
  - Existing active pin carry-forward remains only when companion routing starts governing an
    offer without an explicit default, and now returns **502** before any write if the
    pickup-point lookup fails. Coverage lookup outage handling remains fail-closed.
  - Admin help text/banner state pickup cells never add coverage and an explicit routing default
    row is required. Conflict message no longer instructs keeping a product-row default.
  - Route tests: exact routing-write entries for a seller-wide companion route (no synthesized
    SKU default), explicit SKU default still written, pickup-point outage 502 in both Validate
    and Apply with zero routing/product writes, active-pin carry-forward when confirmed active,
    plus updated existing route fixtures to include full matching address (including `address_2`).
- **Revision-2 local checks:**
  - Jest unit excluding 3 Bun-only suites: 20 suites / **216 tests pass** (4 new); Bun suites:
    3 suites / **31 tests pass**; API `tsc --noEmit`: exit 0; admin `tsc -b`: exit 0.
  - Disposable dev API integrated harness passed all cases after resetting local seller coverage
    to the 303302 Basanwada seller-wide route. Companion `replace` now reports
    `coverage_upserted: 1`, `coverage_removed: 1` (no synthesized SKU default); all covered,
    uncovered, blank, master-row and post-replace assertions pass. Experience coverage after
    harness: one seller-wide `302001` row, **0 SKU defaults, 0 default routes**.
  - Admin Playwright preview at 1440×900 re-run against the fixed page: uncovered and covered
    result screens visually inspected; banner now reads “…never create single pins and never
    add coverage”; no post-login console errors. Local screenshots refreshed at the same path.
  - Production-configured Docker candidate `bazarbee-prod-medusa:4c8b4a39-chg131r2` built once
    from commit `4c8b4a39` (`image ID sha256:1f3eff0689928985d848e9998f59ef50163dface68533b64fb573367f8b6ac13`).
    Bundled `mercur-admin-DyPbdC3E.js` (8,543,261 bytes) contains `routing_governed` and the
    updated “never add coverage” help/banner text and lacks the old “becomes its SKU default”
    help string; compiled route JS contains `routingProductAddresses` and not the old
    `routingProductDefaults`. Container `/health` returned 200 and passed the same integrated
    harness with `coverage_upserted: 1`, `coverage_removed: 1`, zero synthesized SKU defaults and
    zero default routes. Candidate is **local only**—not uploaded, pinned, or deployed.
- **Remaining:** fresh independent re-review of the revision-2 diff; production image handoff,
  backups and post-release Validate-only checks. Production was read-only checked and remains
  on the old image; no production writes.
