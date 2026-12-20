# Pickup coverage mode: pilot — 20 Dec 2026

Status: **enabled and verified in production** to unblock publishing `pickup_only` products
through Product Studio / bulk product CSV import.

## Change

- `/opt/bazarbee-production/.env`: added `PROD_PICKUP_COVERAGE_MODE=pilot`
  (backup `.env.bak-pickup-pilot-20261220T095557Z`).
- `/opt/bazarbee-production/docker-compose.production.yml`: both `experience-api` and
  `event-workers` now receive `PICKUP_COVERAGE_MODE: ${PROD_PICKUP_COVERAGE_MODE:-legacy}`
  (backup `docker-compose.production.yml.bak-pickup-pilot-20261220T095557Z`; secrets env file
  backed up as `experience-api.env.bak-pickup-pilot-20261220T095557Z` without modification).
- Repo copy `services/hosted/docker-compose.production.yml` updated with the same two lines.
- Recreated `experience-api` and `event-workers` (same pinned image
  `bazarbee-prod-experience-api:f5aefb23-fulfil`); `medusa-api`, `medusa-worker`, `web`, `flutter`
  untouched.

## Why pilot is safe

- `pilot` keeps the legacy fallback for sellers/pincodes without coverage rules, so existing
  unpinned `both` products keep working.
- A product-pinned pickup point (created by Product Studio / CSV `pickup_address_action=replace`)
  is used when the buyer pincode has no coverage rule; an explicit inactive rule or a mixed-point
  cart still refuses pickup.
- `enforced` was not selected; `pickup_coverage` and `pickup_point` registers stay empty until
  products are applied or operators upload coverage from the ops pickup-coverage console.

## Verification

- `docker compose config` valid; both containers show `PICKUP_COVERAGE_MODE=pilot`.
- `experience-api` healthy; `medusa-api`, `web` healthy; `https://api.gobazarbee.com/health` 200;
  `https://gobazarbee.com/` 200.
- Live planner + pickup readiness check for `ANKUR-CEMENT-SHEET-3-0MTR` (`pickup_only`, Basanwada
  pickup address `replace`):
  `plan errors=[] fulfilmentErrors=[] mode=pickup_only`;
  `readiness ok=true coverage_mode=pilot blockers=[] warnings=[]`.
- Product sheet row 4 restored to `fulfilment_mode=pickup_only` (rows 2/3 remain `both` /
  `delivery_only`); row 2 B2B tiers fixed to `5:550|10:540|25:530`.

## Next step

Re-upload the edited product master in Products → Import → Validate → **Import / update 102 rows**.
Applying rows 2 and 4 creates the `Arihant Trader Basanwada` seller-scoped pickup point(s) and pins
them to the products; row 4 publishes as pickup-only.

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-pickup-pilot-20261220T095557Z .env
cp -p docker-compose.production.yml.bak-pickup-pilot-20261220T095557Z docker-compose.production.yml
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  experience-api event-workers
```

If products have already been switched to `pickup_only` or pinned pickup points, set them back to
`both`/`delivery_only` before rolling back to legacy coverage.
