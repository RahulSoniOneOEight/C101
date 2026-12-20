# Product bulk price QC and production deployment — 20 Dec 2026

Status: **deployed and verified live.** One Medusa image from `feat/product-media-upload`
commit `454ad93ae6a61ebe735ca9e3018f5cddd866ae36` (CHG-124) fixes product price unit handling in
Product Studio and the bulk list-price edit, and adds a rerunnable live QC script for CSV bulk
product updates.

## Production pins

| Surface | Image |
|---|---|
| Medusa API + worker | `bazarbee-prod-medusa:454ad93a-bulkprice` (healthy) |
| Experience API + event workers | `bazarbee-prod-experience-api:f5aefb23-fulfil` (unchanged) |
| Web storefront | `bazarbee-prod-web:f5aefb23-fulfil` (unchanged) |
| Flutter web | `f5aefb23-fulfil` artifact (unchanged) |

Previous Medusa pins (rollback targets): `bazarbee-prod-medusa:f5aefb23-fulfil` (deployed at
07:54 UTC), intermediate `bazarbee-prod-medusa:2ae6fa45-bulkprice`.

## Backups and build

- Env backup: `/opt/bazarbee-production/.env.bak-bulkprice-20261220T091545Z`
  (and an earlier backup `.env.bak-bulkprice-20261220T090824Z` before the intermediate pin).
- DB backup before release: `backups/buildkart-before-bulkprice-20261220T091545Z.dump`
  (2,201,983 bytes).
- Release worktree: `/opt/bazarbee-production/release-454ad93a` at `454ad93a`.
- Build script/log: `build-454ad93a.sh`, `artifacts/build-454ad93a-medusa.log`
  (build 09:10–09:15 UTC, admin/vendor Vite builds + Medusa build all completed).
- Pin guard: `OK: bazarbee-prod-medusa:454ad93a-bulkprice is on feat/product-media-upload
  (454ad93ae6a61ebe735ca9e3018f5cddd866ae36)`.
- Deploy: `docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps
  medusa-api medusa-worker`; both containers recreate, `medusa-api` healthy, 0 error lines in
  the post-deploy log scan.

## Fixes shipped

1. Product Studio pricing editor (admin + vendor) now loads minor-unit offer prices into rupee
   inputs (`rupeesFromMinor`), keeps offer prices in minor units on save, never multiplies
   non-INR rows by 100, and keeps the pricing response in minor units. The old code showed
   `35000` for a ₹350 offer on reload and could save ×100.
2. Product Studio **bulk list-price/GST edit** (admin + vendor) now sends existing price rows in
   minor units and keeps the response minor; previously it multiplied them by 100 and divided the
   response by 100.
3. Vendor panel B2C price display parity (`inrMinor`) in the pricing table, blocked-offer message
   and offer summary.
4. `loadStudioProduct` and `loadOfferPricing` share `medusaPriceToMinor` / `minorToMedusaPrice`
   boundary helpers honouring `MEDUSA_MONEY_UNITS`.
5. Pricing editor dirty snapshot uses the rupee B2B string so B2B-configured offers are not dirty
   on load.
6. CSV B2B tier parser accepts min quantity 1 when MOQ is 1 (`validateB2bPricing` still enforces
   tier min ≥ MOQ).

CSV bulk import/update price logic was audited and needed no change: rupee cells convert once to
paise, B2B minor amounts save to major price-list rows and the minor product metadata snapshot,
and master export round-trips decimal B2B amounts + explicit tier max bounds.

## Verification

Local:

- API unit tests: **179 pass / 0 fail** (15 Jest suites = 148 tests; 3 Bun suites = 31 tests),
  including new price round-trip tests in `product-bulk-update.unit.spec.ts`,
  `product-import-b2b.unit.spec.ts`, `product-master-export.unit.spec.ts`,
  `offer-pricing-units.unit.spec.ts`.
- Admin tests: **25 pass / 0 fail**.
- Typechecks: API, admin, vendor exit 0. Builds: admin + vendor Vite production builds pass.

Production read-only data audit (before deploy):

- 102 active offers with B2C base price + list price: 0 unit-ratio anomalies.
- 102 B2B snapshots vs active `BuildKart B2B Studio` price lists: 0 amount/list/tier/MOQ
  mismatches; 0 duplicate active price lists.

Live QC on the deployed image (`medusa exec ./src/scripts/product-bulk-price-qc.ts
WONDER-CEMENT-PLUS apply`):

```
[bulk-price-qc] SKU=WONDER-CEMENT-PLUS apply=true
original: b2c list 40000 / selling 35000 minor; b2b list 49500 / selling 43000 / MOQ 5 /
          tiers 43000, 41500, 40000 minor
expected (x1.1 rupee cells): b2c 44000 / 38500; b2b 54450 / 47300 / tiers 47300, 45650, 44000
[bulk-price-qc] plan PASS (B2C + B2B minor amounts exact, no x10 slip)
[bulk-price-qc] applied update to prod_01M98KPG4KAKTZCC1V88HWHB6Y
[bulk-price-qc] saved state PASS (B2C, B2B price list, product metadata snapshot)
[bulk-price-qc] revert PASS (original B2C/B2B prices restored exactly)
```

Independent checks after revert:

- DB active prices for `WONDER-CEMENT-PLUS`: B2C `35000` paise (₹350); B2B price-list rows
  `430` base, `430` (5–9), `415` (10–24), `400` (25–1000) major; metadata snapshot amount `43000`,
  list `49500`, tiers `43000 / 41500 / 40000` minor, MOQ 5.
- Public storefront search card: `₹350` / `₹400`; public API product:
  `unit_amount_minor: 35000`, `list_amount_minor: 40000`, seller `Arihant Trader`.
- Studio read contract on the parent image with identical app code (`2ae6fa45-bulkprice`):
  `loadStudioProduct` offer prices `[{amount: 35000}]` equal `loadOfferPricing`, display rupees
  350, B2B snapshot `amount=43000 list=49500 moq=5`.
- Public health: `https://api.gobazarbee.com/health` 200, `https://gobazarbee.com/` 200.

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-bulkprice-20261220T091545Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  medusa-api medusa-worker
```

No schema/migration was shipped; only the Medusa pin changes. The live QC apply/revert left the
catalogue price values identical to before QC; the two `product_change_action` UPDATE audit rows
from the QC update/revert intentionally remain as history.

## Remaining / not claimed

- Signed-in browser click-through of the admin/vendor pricing editors was not automated (Cloudflare
  Access); UI changes are verified by typechecks, production Vite builds, source-contract tests and
  the live API price contract. The requester can visually confirm the pricing form on reload.
- The storefront is still showing B2B ₹430 / list ₹495 while B2C is now ₹350 / list ₹400 for
  `WONDER-CEMENT-PLUS`; that is a business pricing choice, not a unit bug. A CSV bulk update can
  now change both B2C and B2B rows together, or the product pricing form can be used directly.
