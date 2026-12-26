# CHG-131 — Bulk import pickup-routing parity (validate/apply) + master-CSV flow

Date: 2026-12-26 · Lane E (production-bound; local iteration lane B) · Branch
`feat/import-routing-parity` · Status: implemented locally; **deploy not authorized**.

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
  lookup failure returns 502 before import, rather than being treated as empty coverage).
- **R2** Routing-governed row whose pickup address matches an active covered point → accepted,
  no single pin, no new coverage; legacy pins cleared.
- **R3** Routing-governed row whose address does not match → row error in the shared planner, so
  Validate and Apply report it identically.
- **R4** Blank fulfilment/pickup cells → no-op (`informationalOnly`), master round-trip stays green.
- **R5** Creates under routing never carry a pin; SKU-default coverage only via routing CSV.
- **R6** Sellers without routing keep existing point reuse/creation and `delivery_only` clearing.

## 3. Code

- `packages/api/src/lib/product-import-fulfilment.ts`: `coveredPoints` input; R2 match rule; R3
  error; pin-clear only when a pin exists; blank-cell early return marks `informationalOnly`.
- `packages/api/src/lib/product-import-routing-context.ts`: shared pre-write resolver accounts for
  seller/SKU scope, merge overwrites, replace removals, inactive routes and new companion points.
- `packages/api/src/lib/product-bulk-update.ts`: `UpdatePlanContext.routingCoveredPoints`.
- `packages/api/src/api/admin/buildkart/product-import/route.ts`: async coverage-aware
  `routingActiveFor` (update + create paths), pre-write register check, predictive pickup-only
  readiness for companion CSV, `RowResult.routing_governed` / `routing_note`.
- `apps/admin/src/routes/products/import/page.tsx`: governance banner, per-row note and routing
  template download for R3 errors.
- Tests: `product-import-fulfilment.unit.spec.ts`, `product-import-routing-context.unit.spec.ts`,
  `product-import-route-parity.unit.spec.ts`; updated `product-fulfilment.unit.spec.ts`.

## 4. Local verification

- Jest unit (excluding 3 Bun-only suites): 20 suites / 212 tests pass.
- 3 `bun:test` suites fail to load under Jest; `bun test` separately passes 31 tests.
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

- Route-level R1 wiring is covered by a mocked POST handler test, not a real Medusa/Experience
  preview or UI screenshot. A disposable preview database, integrated Validate/Apply round-trip,
  visual QC and independent review remain required before release.
- The local `desktop-linux` Docker daemon was unavailable (named pipe missing); no isolated
  preview stack was started. Do not substitute the shared staging or production database.
- No production Apply was run as part of this fix. A post-release validate-only proof cannot be
  done against the old production image.
- `routingNotes`/banner are informational; the guard behaviour lives in the shared planner.
- Master export shape unchanged (51 columns); enriched desktop copies with extra columns
  (`feature_brief`, `detailed_specs`, `spec_source`) are not import input.

## 7. Deploy plan (awaiting approval)

1. Full local/staging rehearsal on a disposable preview DB; UI visual QC and independent diff QC.
2. Obtain explicit human release approval. Build `bazarbee-prod-medusa:<sha>-routingparity` +
   admin bundle; pin guard; env backup
   `.env.bak-chg130-<ts>`; recreate medusa-api/medusa-worker only.
3. Post-deploy **validate-only** re-run of cases A/B/C (expect A ready + `routing_governed`,
   B failed at Validate with R3 message, C 108/108 ready); do not Apply without separate
   operator authorization.
4. Rollback: previous image; no schema or experience-api change.
