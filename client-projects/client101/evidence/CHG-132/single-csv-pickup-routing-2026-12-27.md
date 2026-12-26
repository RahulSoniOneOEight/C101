# CHG-132 — Single product CSV with pickup routing (no companion upload)

Date: 2026-12-27 · Lane E (production-bound; local iteration B) · Branch
`feat/single-csv-pickup-routing` · Status: implemented locally and local QC passed;
**independent review and production release still pending; NOT deployed**.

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

- Jest unit (excluding 3 Bun-only suites): **21 suites / 228 tests pass**.
- Bun suites: **3 suites / 31 tests pass**.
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
- Admin visual QC (Playwright 1440×900, authenticated local preview):
  - `routing-file-input` count 0, `routing-upload-section` count 0, one CSV file input only.
  - Valid single-CSV row shows "Validated — not saved yet", ready row, routing note
    "Pickup routing from this CSV row will be applied for this SKU; no single pin is written.",
    Apply enabled.
  - Invalid pincode row shows Not valid, Apply disabled, error visible.
  - No post-login console errors. Local screenshots:
    `C:\Users\LENOVO\AppData\Local\Temp\opencode\chg132-qc-single-csv-valid.png` and
    `...-invalid.png`.
- Production-configured candidate (local only): `bazarbee-prod-medusa:c6b4ced0-chg132qc`
  built once from commit `c6b4ced0` (image ID
  `sha256:5d97c62b5e52ced3d80ea5ea8687d8d7c7d8eadb985ccbe12cc53767858e0f8d`).
  Admin bundle `mercur-admin-Da3idAwj.js` (8,533,567 bytes) contains the new single-CSV help and
  `pickup_service_pincodes`, lacks `routing-file-input` and old companion CSV help; compiled route
  contains the product-CSV routing error and `routingProductAddresses`. Container `/health`
  returned 200 and passed the same full disposable integration harness (`CHG132_BASE=9012`),
  including multi-point SKU, explicit default, invalid 422, exported subset and new product
  creation. Candidate is local-only; not uploaded/pinned/deployed.

## 4. Pending before production

- Fresh independent re-review of the CHG-132 diff and tests.
- Explicit human production authorization for this new change; deployment must follow CHG-131
  backup/rollback/pin procedure. Production remains on
  `bazarbee-prod-medusa:4c8b4a39-chg131r2`.
