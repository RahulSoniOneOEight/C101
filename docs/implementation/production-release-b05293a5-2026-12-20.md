# Production release — pickup pincode routing (CHG-124) — 20 Dec 2026

Status: **deployed and verified live.** Bundle from `feat/product-media-upload` commit
`b05293a56b54c1477471283288db3c78301e5bdb` (includes `e4132d90` and hardening `b05293a5`)
covers CHG-124: companion Pickup pincode routing CSV, seller-scoped point reuse, buyer-pincode
coverage precedence, transactional Experience coverage apply + compensating rollback, companion
routing master export and Product Studio routing display.

Authorized by the human requester: "can make it live and do a qc of implementation" (chat,
2026-12-20). Implementation and QC detail:
`docs/implementation/pickup-pincode-routing-2026-12-20.md`; evidence:
`client-projects/client101/evidence/CHG-124/pickup-pincode-routing.md`.

## Production pins after release

| Surface | Image / artifact |
|---|---|
| Experience API + event workers | `bazarbee-prod-experience-api:b05293a5-pickuprouting` (healthy/running) |
| Medusa API + worker | `bazarbee-prod-medusa:b05293a5-pickuprouting` (healthy/running, admin + vendor bundles included) |
| Web storefront | `bazarbee-prod-web:694e95e3-csvcod5` (unchanged, healthy) |
| Flutter web | unchanged (healthy) |

Previous pins (rollback targets): Medusa `bazarbee-prod-medusa:694e95e3-csvcod5`,
Experience API `bazarbee-prod-experience-api:694e95e3-csvcod5`, Web
`bazarbee-prod-web:694e95e3-csvcod5`.

## Backups and build

- Env backup: `/opt/bazarbee-production/.env.bak-pickuprouting-20261220T175950Z` (1,330 bytes).
- DB backups: `artifacts/buildkart-before-pickuprouting-20261220T175950Z.dump` (2,501,008 bytes,
  custom format) and `artifacts/buildkart_experience-before-pickuprouting-20261220T175950Z.dump`
  (194,254 bytes).
- Release worktree: `/opt/bazarbee-production/release-b05293a5` at `b05293a5`.
- Build log: `artifacts/build-b05293a5-bundle.log` (17:54:19–17:59:06 UTC).
- Build args: Medusa `BUILDKART_ENVIRONMENT=production`, `PAYMENT_ADAPTER_MODE=cod`,
  `ALLOW_COD_ONLY_PRODUCTION=true`, `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`,
  `MERCUR_VENDOR_BACKEND_URL=https://seller.gobazarbee.com`; Experience API plain Dockerfile.
- Pin guard passed for both image tags (`feat/product-media-upload` head = `b05293a5`).

## Schema / runtime state

- No new migration shipped. Experience API startup's additive, idempotent `pickup_point` columns
  (`origin`, `idempotency_key`, `created_by` + partial unique index) were already applied by the
  previous release.
- `PICKUP_COVERAGE_MODE` remains `pilot`. The pickup register is unchanged and empty of coverage:
  `pickup_point` 2, `pickup_coverage` 0, `pickup_upload_batch` 0 (before and after deploy).
- Deploy order: `experience-api` + `event-workers` → `medusa-api` + `medusa-worker`, all with
  `--no-deps`; web and flutter were not recreated.

## Verification (live, read-only)

| Check | Result |
|---|---|
| Containers | `medusa-api`, `medusa-worker`, `experience-api`, `event-workers` running on `b05293a5-pickuprouting`; `experience-api` and `medusa-api` healthy; `web` and `flutter` healthy on prior pins |
| Public health | `https://api.gobazarbee.com/health` 200; `https://gobazarbee.com/` 200; `https://gobazarbee.com/products/prod_01M98KP8010V1J99HSVNH0CNZB` 200; `https://ops.gobazarbee.com/` 302 (Cloudflare Access) |
| Admin bundle in running Medusa container | `mercur-admin-O0O09H8a.js` (8,537,819 bytes): `Pickup pincode routing` ×5, `routing-file-input`, `routing-validate-status`, `Download pickup routing master`, `pickup-routing-table` present; conflicting duplicate-pincode example (`302001-302020,327001`) absent |
| Vendor bundle in running Medusa container | `mercur-vendor-ZjhMv4JX.js` (7,677,110 bytes): `Pickup pincode routing is configured`, `pickup-routing-table`, `Service pincodes` present |
| Experience container source | `/v1/internal/pickup/coverage/bulk`, `/v1/internal/pickup/coverage/rollback`, `bulkUpsertRouting`, `routedSkusForSeller`, `coverage-precedence.ts` present; `PICKUP_COVERAGE_MODE=pilot` |
| New API routes (unauthenticated) | `/admin/buildkart/pickup-routing-export` 401; `POST /admin/buildkart/product-import` 401; Experience `/v1/internal/pickup/coverage` 403, `/coverage/bulk` 403, `/coverage/rollback` 403 |
| Internal auth/read checks (service secret, inside container) | Operator `GET /v1/internal/pickup/coverage` 200 (`mode=pilot`, `rows=0`); seller header with mismatched seller id 403; seller own points 200 (`points=2`); operator rollback with unknown batch id 409 (no side effect) |
| Live companion routing master export | `buildPickupRoutingMasterCsv` via `medusa exec` returned header-only CSV (168 bytes) because coverage is empty; temp script removed |
| Public API contract / pickup availability | `/v1/products?limit=2` still returns `fulfilment: {"mode":"both","allows_delivery":true,"allows_pickup":true,"configuration_error":null}`; `/v1/pickup/availability` for `ANKUR-CEMENT-SHEET-3-0MTR`/327001 (`pickup_only`) and `ANKUR-CEMENT-SHEET-2-0MTR`/302001 (`both`) still return `available:true`, `source:"product"` with the pinned Banswara point (baseline unchanged) |
| DB / register | `pickup_point` 2, `pickup_coverage` 0, `pickup_upload_batch` 0 |
| Logs since deploy | 0 error lines across medusa-api, medusa-worker, experience-api, event-workers |

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-pickuprouting-20261220T175950Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  medusa-api medusa-worker experience-api event-workers
```

No schema migration shipped, so code rollback needs no DB restore. If pickup routing coverage is
uploaded and then needs removal before a rollback, roll the routing batch back from the ops
pickup-coverage console (or delete the coverage rows); the current register has 0 coverage rows.
Restore from `artifacts/buildkart_experience-before-pickuprouting-20261220T175950Z.dump` only if a
data issue appears.

## Remaining / not claimed

- Routing is now available in production but **not populated**: uploading the seller's real pickup
  addresses, service pincodes and target SKUs (and the seller's actual routing CSV) remains
  business-input work. Existing pickup points (2) and pinned products are unchanged.
- Independent AI QC (deepseek-v4-pro) Round 1 found 1 major (routing applied before product rows
  validated, no compensating rollback) and 5 minors; all actionable items were fixed in
  `b05293a5` and Round 2 returned PASS with 0 blockers, 0 majors. Remaining minors (orphan pickup
  points after rollback, one harmless seller-scope header omission, no automated route-level
  ordering test, dead `BulkRoutingInput.sellers` field) are documented in the implementation doc.
- Full signed-in browser click-through behind Cloudflare Access and a full Medusa HTTP import
  against a seeded disposable catalogue were not automated; verification used local unit tests,
  disposable-Postgres store QC (28/28), production bundle/source checks, container-level
  authenticated read checks and live read-only API checks.
