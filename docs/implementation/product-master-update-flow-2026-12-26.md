# Product master CSV as the primary update path — resolution flow

> **Update 2026-12-27 — CHG-132 deployed / CHG-133 template simplification:** the separate
> companion pickup-routing CSV upload was replaced by the `pickup_service_pincodes` column on
> the same product CSV (including repeat rows for multiple pickup points on one SKU); the
> separate `pickup_routing_active` template column is being removed by CHG-133. Current operator
> rules:
> [`single-csv-pickup-routing-2026-12-27.md`](single-csv-pickup-routing-2026-12-27.md). This
> document records the earlier deployed CHG-131 fix and historical context; wherever it refers to
> a companion routing CSV upload, CHG-132 supersedes it.

Date: 2026-12-26 · Revision 2 review-fix QC + production release 2026-12-27 · Status: **deployed and verified in production** as `bazarbee-prod-medusa:4c8b4a39-chg131r2` (commit `4c8b4a39`); independent review BLOCK → revision 2 PASS; post-deploy Validate-only A/B/C passed; no production Apply · Lane E (local iteration lane B, UI + API, no schema)
Trigger: live import of two tyre rows failed at Apply with
`"Pickup pincode routing is configured for this seller. Update pickup routing through the bulk
import Pickup pincode routing CSV instead of assigning a single pickup point."`
(CHG-124 P0 validate/apply mismatch + operator SKU typo `3.00*18` vs live `3.00-18`).

## 1. Ownership rules (the contract)

| Data | Owned by | Notes |
|---|---|---|
| Title, subtitle, description, category, brand, manufacturer, model, type, HSN, unit, tags, specs, images, variant name/description | Product master CSV | Free to edit any time |
| Prices (B2C list/selling/GST, B2B list/selling/MOQ/tiers), stock, channel, `cod_allowed` | Product master CSV | Blank cell = keep current |
| `variant_sku`, `seller` | SKU is **not** editable; seller moves need explicit review | SKU is the row identity; seller moves use a guarded update with stock-location prerequisites |
| Fulfilment mode + pickup point/address | Product master CSV **only for sellers without pickup routing** | Blank = keep current |
| Pickup serviceability (which pincodes/SKUs resolve to which pickup point) | **Pickup pincode routing CSV** | Companion upload on the same import page, or standalone |

Consequences:

- The current master export leaves pickup cells blank for routing-governed rows; blank
  fulfilment/pickup cells keep existing configuration without assigning a point.
- Any *change* to pickup for a routing-governed seller is a routing-CSV operation, never a
  product-CSV operation.

## 2. Operator flow

```
What do you want to change?
│
├─ A. Commerce fields (price, stock, title, images, specs …)
│     1. Admin → Import products → "Download master" (always the freshest file)
│     2. Edit ONLY the intended cells; never retype variant_sku
│     3. Leave fulfilment_mode + all pickup_* columns BLANK (= keep current)
│     4. Validate → review results → Apply
│
├─ B. Pickup serviceability (pincodes, points, SKU defaults)
│     1. Download the Pickup pincode routing template (same page)
│     2. Fill seller / SKU (blank = seller-wide) / pincodes / point address / active
│     3. Upload as companion routing CSV (with or without a product CSV)
│     4. Validate → Apply; product CSV pickup cells stay blank
│
└─ C. New product
      ├─ delivery_only            → product CSV alone is enough
      └─ both / pickup_only
           ├─ seller WITHOUT routing → pickup address cells create/reuse a seller point (today)
           └─ seller WITH routing    → pickup address must match an existing ACTIVE covered
                                       seller point (rule R2); SKU-specific pincodes are added
                                       by a companion routing CSV row in the same upload
```

Hard operator rules:

1. Never edit `variant_sku` (typos like `3.00*18` silently turn an update into a duplicate create).
2. For routing-governed sellers, leave pickup cells blank unless they describe an active point
   already covered for this seller/SKU (or being covered by the companion CSV). Change
   serviceability through the routing CSV, not the product CSV.
3. After Apply, re-download the master and diff it against the uploaded file (price/stock QC).

## 3. System rules after the fix (Validate/Apply parity)

- **R1 — one routing truth:** Validate and Apply derive `routingActive` from existing coverage
  plus the companion CSV's planned merge/replace effect. Coverage lookup failures block both
  modes before any routing write. Companion routing that carries an existing product pin into a
  SKU default also fails closed when the pickup-point register cannot confirm that pin is active;
  an outage is never treated as an inactive pin.
- **R2 — matching address is informational:** routing-governed row whose pickup address matches an
  active covered seller point or a point planned by the companion CSV → row stays `ready`, product
  saved with **no single pin** and **no new coverage**. Product-row pickup cells never synthesize a
  SKU-default routing row, even alongside a seller-wide companion route (serviceability keeps
  coming from the explicit routing table). Master-style rows and new products both work.
- **R3 — non-matching address fails fast:** routing-governed row whose pickup cells do not match a
  covered point → row **error at Validate** (same message family as Apply 4108) naming the routing
  CSV as the fix. No more ready-at-validate / failed-at-apply.
- **R4 — blank stays blank:** routing-governed row with blank fulfilment/pickup cells → no-op
  (existing behaviour, master round-trip).
- **R5 — creates never pin:** new products under routing are created with `pickup_point_by_seller`
  empty; SKU-default coverage only appears from a routing CSV default row (blank
  `pickup_service_pincodes`). When companion routing first governs an existing offer that has no
  explicit routing default, an existing **active** product pin is carried into a SKU-default
  `point_id` entry to preserve current serviceability; an inactive pin is not carried.
- **R6 — non-routing sellers unchanged:** point reuse/creation and `delivery_only` clearing keep
  today's semantics.

UI guardrails (admin import page):

- When any parsed row's seller is routing-governed, show a banner: "Pickup for <seller> is
  governed by pickup pincode routing; pickup columns are validated against covered points and
  never create single pins."
- Results table: rows hitting R2 show an info hint "pickup governed by routing — address matched
  covered point, no pin written"; rows hitting R3 show the error plus a "Download routing
  template" link.

## 4. The 26 Dec Minigold incident under this flow

- Uploaded rows: SKU `Minigold_3.00*18_Rear_MG44/MG49` (asterisk) + pickup cells, no routing CSV.
- Asterisk SKUs do not exist → create path; pickup cells on a routing-governed seller → Apply 4108
  (Validate had said ready = P0). Nothing was written; the rows were skipped.
- Correct handling: the tyres already exist live as `Minigold_3.00-18_Rear_MG44/MG49`
  (product `prod_01MACVP82FZ6GMXG52XQ3MZCEK`, mode both, no pin). No import is needed to keep them;
  commerce updates go through flow A with hyphen SKUs and blank pickup cells; pickup changes go
  through flow B.

## 5. Implementation plan (one production-bound bundle, lane E; local iteration B)

Surfaces:

1. `packages/api/src/api/admin/buildkart/product-import/route.ts`
   - derive `routingActive`/`routingSellerId` from existing coverage when no routing CSV is
     uploaded (batched register lookup per seller, cached per request);
   - apply R2/R3 in both validate and apply branches (single planner call, no divergence).
2. `packages/api/src/lib/product-import-fulfilment.ts`
   - `planFulfilmentRow`: accept `coveredPoints` for the seller; implement R2 (match → informational,
     no pin) and R3 (no match → error string identical to Apply's 422 family).
3. `apps/admin/src/routes/products/import/page.tsx`
   - banner + per-row hints + routing template link (read-only display of validate response flags).
4. Tests
   - unit: planner R2/R3/R4/R5 matrices; route-level validate==apply parity test;
   - master round-trip regression (blank pickup rows stay informational under routing).
5. Preview/staging verification before release (on a disposable database)
   - run corrected hyphen SKUs + Basanwada address through Validate and Apply;
   - a non-covered address must fail before Apply (R3);
   - full 108-row master Validate and a controlled round-trip on the preview dataset;
   - after an approved production release, run only Validate-only production checks until the
     operator separately authorizes any real product writes.

Rollout: single medusa image + admin bundle, pin-guard, env backup, rollback = previous image.
No schema change; experience API untouched (read-only coverage lookups).

## 6. Implementation record (26 Dec 2026, local; revision 2 review fixes 27 Dec 2026)

Revision 1 changes:

- `packages/api/src/lib/product-import-fulfilment.ts`
  - new planner input `coveredPoints` (active pickup points covered by the seller's routing);
  - R2: routing-governed row whose pickup address matches an active covered point proceeds with
    no pin and no coverage change;
  - R3: routing-governed row whose address does not match fails at plan time (Validate and Apply
    share the planner, so both report it);
  - pin clearing only emitted when a pin actually exists, so blank-cell rows stay informational;
  - blank-cell early return now marks the plan `informationalOnly`.
- `packages/api/src/lib/product-bulk-update.ts`
  - `UpdatePlanContext.routingCoveredPoints` threads the match set into the planner.
- `packages/api/src/api/admin/buildkart/product-import/route.ts`
  - R1: `routingActiveFor` is async and coverage-aware — reads existing coverage
    (`fetchPickupCoverage`, cached per seller per request) and combines it with planned companion
    merge/replace rows; a lookup error returns 502 before importing;
  - update + create paths await it and pass `coveredPoints`;
  - pickup-only Validate checks existing coverage, or predicts readiness from planned coverage;
  - `RowResult.routing_governed` / `routing_note` expose governance per row.
- `packages/api/src/lib/product-import-routing-context.ts`
  - shared pre-write routing resolver filters coverage by SKU/seller; merge overrides identical
    route keys, replace discards old seller coverage, and new active addresses count as covered.
- `apps/admin/src/routes/products/import/page.tsx`
  - banner when any result row is routing-governed; per-row routing note and error-template link.
- Tests
  - new `product-import-fulfilment.unit.spec.ts` (R2/R3/R4/R5/R6),
    `product-import-routing-context.unit.spec.ts` (merge/replace/scope/deactivation),
    and `product-import-route-parity.unit.spec.ts` (mocked HTTP handler Validate/Apply);
  - `product-fulfilment.unit.spec.ts`: routing-clear test now supplies the matching covered point;
    new R3 mismatch case.

Verification (local):

- `jest` unit excluding the 3 Bun-only suites: 20 suites / 212 tests pass.
- The 3 `bun:test` suites fail to load under Jest by design; `bun test` passes 31/31.
- API `tsc --noEmit`: exit 0; admin `tsc -b` + `vite build`: exit 0.
  The standalone Vite build warns that local production-config loading refused a simulated
  payment provider and built at `/` without extensions: **not a release artifact**.
- Read-only CSV inspection: unchanged desktop backup has 51 columns and 108 rows, all 108
  pickup/fulfilment cells blank; both corrected hyphen Minigold SKUs are present.
- Pre-change production Validate-only (historical deployed image): covered and uncovered
  two-row cases both returned `ready 2/2` (bug reproduced); full master was `ready 108/108`.
  An earlier temporary planner harness checked the *previous local planner* against live coverage;
  it did **not** exercise the final route, companion CSV, or Apply.

Revision 2 — independent review blockers and local fixes (27 Dec 2026):

- Independent reviewer verdict: **BLOCK**. Findings:
  1. **P0 — synthesized SKU default widened serviceability.** A product-row pickup address plus a
     companion seller-wide routing CSV still generated a SKU-default coverage entry. The local
     companion replace preview had shown `coverage_upserted: 2` for one explicit route row.
  2. **P1 — pickup-point outage was swallowed.** Existing-pin conversion caught a failed pickup
     point lookup as "inactive", allowing Apply to write routing and clear pins without the
     preserved default.
  3. **P2 — residual operator risk.** A typo SKU that does not exist follows the explicit create
     path; the UI labels it "Will create new product". Creates under routing never pin and add
     no coverage.
- Fixes:
  - `product-import/route.ts`: removed the product-row → SKU-default synthesis loop. Product-row
    pickup addresses are now passed only to routing conflict validation. Existing active pin
    carry-forward remains for companion routing that starts governing an offer without an explicit
    default, and its pickup-point lookup is fail-closed (502 before routing/product writes).
  - `product-import-routing.ts`: renamed the validation input to `productPickupAddresses` and
    corrected the conflict message; no product pickup address is written as coverage.
  - `apps/admin/src/routes/products/import/page.tsx`: help text and governance banner now state
    that product pickup cells never add coverage; an explicit routing default row is required for
    a fallback.
  - Route tests now assert exact routing-write entries (only explicit rows; no synthesized SKU
    default), verify an explicit routing default is still written, and verify a pickup-point
    outage returns 502 with no routing/product writes in both modes.
- Disposable preview and re-review results are recorded in the CHG-131 evidence file.

Release outcome (27 Dec 2026):

1. Independent re-review of revision 2 returned **PASS** with no blocking findings.
2. Human-requested conditional production release completed: image built from commit `4c8b4a39`
   in `/opt/bazarbee-production/release-4c8b4a39`, medusa-api/medusa-worker recreated together,
   previous image retained for rollback, production DB and env backups recorded in CHG-131
   evidence §10.
3. Production Validate-only checks passed: covered Minigold rows `ready 2/2`, uncovered rows
   `failed 2/2` at Validate with the routing-CSV error, live master `ready 108/108`; no Apply
   was run and zero DB rows were written since deploy. Production Apply remains an operator
   action after reviewing their file.
