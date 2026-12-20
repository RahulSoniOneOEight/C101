# Production release — fulfilment modes, variant UX and BazarBee copy — 20 Dec 2026

Status: **deployed and verified live.** One bundle from `feat/product-media-upload` commit
`f5aefb238ee54959d036b2fe6d0785d60f61ae8c` covers CHG-121 (Product Studio variant UX),
CHG-122 (product fulfilment modes phases 1–3) and CHG-123 (BazarBee display copy + docs).
Authorized by the human requester: "can update and make live" (chat, 2026-12-20).

## Production pins after release

| Surface | Image / artifact |
|---|---|
| Experience API + event workers | `bazarbee-prod-experience-api:f5aefb23-fulfil` (healthy) |
| Medusa API + worker | `bazarbee-prod-medusa:f5aefb23-fulfil` (healthy, admin + vendor bundles included) |
| Web storefront | `bazarbee-prod-web:f5aefb23-fulfil` (healthy) |
| Flutter web | `/opt/bazarbee-production/artifacts/flutter-f5aefb23-20261220T074547Z` (build `f5aefb23-fulfil`) |

Previous pins (rollback targets): Medusa `bazarbee-prod-medusa:a7b982f3-openbal`, Experience API
`bazarbee-prod-experience-api:b7821a6c-remember`, Web `bazarbee-prod-web:673da5f4-pickup-order`,
Flutter `/opt/bazarbee-production/artifacts/flutter-4a60ade1-20261215T170903Z`.

## Backups and build

- Env backup: `/opt/bazarbee-production/.env.bak-fulfil-20261220T075231Z`.
- DB backups: `backups/buildkart-before-fulfil-20261220T075231Z.dump` (2,196,015 bytes, custom
  format, 202 table-data entries) and
  `backups/buildkart_experience-before-fulfil-20261220T075231Z.dump` (191,607 bytes).
- Release worktree: `/opt/bazarbee-production/release-f5aefb23` at `f5aefb23`.
- Build log: `artifacts/build-f5aefb23-bundle.log` (07:43–07:52 UTC).
- Medusa build args: `BUILDKART_ENVIRONMENT=production`, `PAYMENT_ADAPTER_MODE=cod`,
  `ALLOW_COD_ONLY_PRODUCTION=true`, `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`,
  `MERCUR_VENDOR_BACKEND_URL=https://seller.gobazarbee.com`.
- Web build arg: `EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com`.
- Flutter web was built locally from the same commit with production defines
  (`BUILDKART_ENVIRONMENT=production`, `EXPERIENCE_API_BASE_URL`/`MEDUSA_BASE_URL=https://api.gobazarbee.com`,
  `BUILD_ID=f5aefb23-fulfil`); `version.json` records `main.dart.js` SHA-256
  `c797b43cf1bad5ca0aa3285e9a73cd24dac2168012be15f240b9774359ec9a2f` (4,054,692 bytes).
- Pin guard passed for all three image tags (`feat/product-media-upload` head = `f5aefb23`).

## Schema / runtime state

- Experience API startup applied the additive, idempotent `pickup_point` columns `origin`,
  `idempotency_key`, `created_by` and the partial unique index `pickup_point_studio_idem_uidx`.
- No Medusa migrations shipped (none added since the previous deployed Experience commit).
- `PICKUP_COVERAGE_MODE` remains unset, so the default `legacy` mode applies. `pickup_point` and
  `pickup_coverage` remain empty (0 / 0). `pickup_only` publication and pinned pickup stay disabled
  until the seller's pickup points/coverage are seeded and the coverage mode is deliberately
  raised; legacy pickup fallback is unchanged.
- Deploy order: `experience-api` + `event-workers` → `medusa-api` + `medusa-worker` → `web` +
  `flutter`, all with `--no-deps`.

## Verification (live, read-only)

| Check | Result |
|---|---|
| Containers | all six recreated services running on `f5aefb23-fulfil`; `experience-api`, `medusa-api`, `web`, `flutter` healthy |
| Public health | `https://api.gobazarbee.com/health` 200; `https://gobazarbee.com/` 200; `https://app.gobazarbee.com/` 200 |
| Public product contract | `/v1/products?limit=2` and `/v1/products/<id>` return `fulfilment: {"mode":"both","allows_delivery":true,"allows_pickup":true,"configuration_error":null}`; internal `metadata.buildkart_fulfilment` is not exposed |
| Web PDP / checkout | `/products/<id>` 200 with `data-testid="product-fulfilment"` Delivery/Pickup tabs; `/checkout` 200 |
| Flutter live | `app.gobazarbee.com/version.json` = production, commit `f5aefb23`, build `f5aefb23-fulfil`; served `main.dart.js` SHA-256 and size match `version.json` |
| Admin/vendor bundles in running Medusa container/in proxy | admin entry `index-T8fsu6vr.js` (21 `ops.gobazarbee.com`, 0 `seller` host strings), vendor entry `index-CRn2wFdJ.js` (9 `seller.gobazarbee.com`, 0 `ops` host strings); `Act as BazarBee`, `required BazarBee role`, `managed by BazarBee` present; old BuildKart copy absent; vendor Pickup UI present |
| New API routes | `/admin/buildkart/pickup-points`, `/vendor/buildkart/pickup-points`, `/admin/buildkart/product-studio`, `/admin/buildkart/product-import` return 401 unauthenticated inside the container (registered, auth enforced) |
| Live hosts | `ops.gobazarbee.com/dashboard/login` redirects to `ops.gobazarbee.com/ops/login` then Cloudflare Access (302); `seller.gobazarbee.com/seller/` proxy 200, public 302 Cloudflare Access |
| Experience API logs | only the benign `"errors":[]` access-group reconcile line; event workers ready on `:9030`; medusa/web logs 0 error lines in the 5-minute post-deploy scan |

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-fulfil-20261220T075231Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  experience-api event-workers medusa-api medusa-worker web flutter
```

The additive `pickup_point` columns are ignored by the previous Experience API image, so a code
rollback does not require restoring the DB dumps; restore from
`backups/buildkart_experience-before-fulfil-20261220T075231Z.dump` only if a data issue appears.
If any `pickup_only`/pinned products are published later, freeze them (make unavailable) before
rolling back to a server that would treat them as legacy `both`.

## Remaining / not claimed

- Pickup-point seeding for the live seller and enabling `pilot`/`enforced` coverage were **not**
  done; production runs in `legacy` coverage with an empty register. Seeding the seller's point(s)
  and choosing the coverage mode remain business-input work.
- Flutter web was updated; the Android APK was not rebuilt or redistributed in this pass.
- Browser click-through behind Cloudflare Access (ops admin, seller portal, Flutter login) was not
  automated; bundle, route registration, host routing and public storefront/API/Flutter hosts were
  verified from live builds and endpoints.
