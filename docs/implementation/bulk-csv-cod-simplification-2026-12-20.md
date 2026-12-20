# Bulk CSV simplification + per-offer `cod_allowed` + ChatGPT QC — 20 Dec 2026

Status: **deployed and verified in production (CHG-128).** Independent ChatGPT QC final
re-review returned **PASS with 0 blockers, 0 majors, 0 minors** on `622c51ef..694e95e3`.

## What changed

### Bulk product CSV

- Removed legacy columns `pickup_address_action` and `pickup_point_code` from the admin template,
  sample, help text, master export and accepted import shape. Any uploaded CSV that still contains
  either column is rejected with HTTP 422 before validation or writes.
- New column order around fulfilment:
  `channel, cod_allowed, fulfilment_mode, pickup_point_name, pickup_address_1, pickup_address_2,
  pickup_city, pickup_state, pickup_pincode, pickup_phone, pickup_hours, image_file_1..3, video_file`.
- `both` / `pickup_only` require `pickup_point_name`, `pickup_address_1`, `pickup_city`,
  `pickup_state` (valid Indian state) and `pickup_pincode` (6 digits) at **Validate**;
  `pickup_address_2`, `pickup_phone` and `pickup_hours` are optional.
  - Existing active seller pickup points with the same normalized location fingerprint
    (`JSON.stringify` of address_1, address_2, city, canonical state, pincode) are reused.
  - Otherwise a new seller-scoped pickup point is created. Inactive points are never reused or
    reactivated; their old idempotency key is retired and a distinct active point is created.
  - Idempotency key is seller + normalized location (not product-scoped), so concurrent imports
    for the same seller location converge on one active point.
- `delivery_only` ignores any pickup cells and clears every seller pickup pin on the product
  (mode is product-wide), including historical pins for sellers no longer attached.
- Multi-row fulfillment conflicts are caught at Validate: informational matching rows now claim
  their effective mode and pickup pin signature.
- Pickup-register lookup is skipped for rows that do not need pickup resolution (including
  `delivery_only` rows, and existing `delivery_only` products with blank mode cell).

### `cod_allowed` per product × seller (offer)

- New CSV column `cod_allowed` accepts strictly `yes` or `no` (case-insensitive); blank keeps the
  current value on existing offers and defaults to **yes** on new rows.
- Stored in offer metadata as `cod_allowed: boolean`.
- COD-only CSV updates use a metadata-only offer update (no price resubmission), so offers
  without prices can still toggle COD and concurrent price edits are not clobbered.
- Master export emits `cod_allowed` (`yes`/`no`) for every offer row.

### COD eligibility and checkout

- Experience API composes `cod_allowed` on offers and returns whole-cart `cod_allowed` on cart
  views/quotes. Every cart line must resolve to a seller offer with `cod_allowed !== false`;
  an unresolved or disallowed line blocks COD (delivery **and** pay-at-pickup) for the whole cart
  in `assertCodEligible`, with `code: "cod-not-eligible"`.
- Seller policy resolution uses the same resolved lines/offers, so fallback-resolved offers are
  included in seller caps, pincodes and blocked-category checks.
- Seller-level `cod_seller_policy.enabled` gate removed (admin COD page no longer shows an Enabled
  toggle; saves set `enabled: true`). Policy remains for commission, caps, pincodes, fees and
  blocked categories.
- Web checkout fails closed: COD and pay-at-pickup stay unavailable until a ready quote
  explicitly returns `cod_allowed: true`; cart changes discard the stale quote immediately during
  the debounce window; the submit handler independently rejects COD/pickup when not allowed;
  loading/error states never leave COD enabled; a blocked quote resets COD selection to Razorpay.

### Master export round-trip

- Legacy unpinned `both` rows and unpinned `pickup_only` rows export a blank `fulfilment_mode`
  with blank pickup cells (re-import leaves the existing config untouched; coverage-backed
  pickup_only products remain valid).
- Rows with a pinned pickup point export their mode + address cells and match informationally on
  re-import.
- Offers with a selling price but no `list_price_minor` metadata export `b2c_list_price` equal to
  the selling price so pricing validation passes on re-import.

## Independent ChatGPT QC

Tool: `opencode run -m openai/gpt-6.3-astra --agent plan` (read-only review, repo
`D:\C101-worktrees\bk-bazarbee-brand`). Findings were remediated across commits and re-reviewed
until clean:

| Review | Scope | Result |
|---|---|---|
| 1 | `622c51ef..b1c9a2eb` | FAIL — legacy master round-trip (B1), inactive pickup conflict (M1), code lookup fail-open (M2), multi-row conflict signatures (M3), COD-only price resubmit (M4), seller-policy fallback resolution (M5), minor parser/preview/register/concurrency |
| 2 | `..e2036a14` | FAIL — master list-price round-trip, stale checkout quote window, minor delivery-only register lookup, parser comment |
| 3 | `..cc38a610` | FAIL — pickup inactive reactivation must create distinct point; delivery_only must clear other sellers' pins |
| 4 | `..60514a33` | FAIL — unpinned pickup_only export round-trip; offerless/historical pin clearing |
| 5 | `..5ae9cdf3` | FAIL — minor pickup fingerprint separator collision (`|` vs `JSON.stringify`) |
| 6 | `..694e95e3` | **PASS — 0 blockers, 0 majors, 0 minors** |

QC also ran targeted checks itself: fingerprint collision assertions passed and
`bun test cod-eligibility.test.ts pickup-location.test.ts` = 6 pass / 0 fail. Full integration and
browser flows were not executed by QC (static/code review + targeted checks).

## Local verification

- Backend API: `bunx tsc --noEmit` pass; Jest unit 16 suites / 154 tests pass; Bun category suites
  31 pass (3 Jest "failed suite" lines are the known `bun:test` resolver mismatch; run separately
  via `bun test` → 31 pass). Total 185 pass, 0 fail.
- Admin: `bunx tsc -b` pass; tests 25 pass / 0 fail; `bun run build` pass.
- Experience API: `bunx tsc --noEmit` pass; `bun test` 259 pass / 0 fail (43 files).
- Web: `bunx tsc --noEmit` pass; `node --test tests` 8 pass / 0 fail; `bun run build` pass.
- New regression tests include: legacy/unpinned-pickup_only master export round-trip (full
  `planExistingSkuUpdate`), removed-column detection, pickup fingerprint collision, active-point
  reuse vs inactive/foreign seller, delivery_only multi-seller/offerless/historical pin clearing,
  multi-row conflict signatures, strict `cod_allowed` parsing, COD-only metadata-only update with
  zero prices, whole-cart COD blocking and fallback seller resolution.

## Production deployment

- Final commit: `694e95e3f8c13e605b1bd60aa3f430c9de2f9ff8` (branch `feat/product-media-upload`,
  pushed to both `origin` and `bazarbee`). Commits in bundle: `4ed898c4`, `b1c9a2eb`, `e2036a14`,
  `cc38a610`, `60514a33`, `5ae9cdf3`, `694e95e3`.
- Images (pin guard OK against branch head):
  - `bazarbee-prod-medusa:694e95e3-csvcod5`
  - `bazarbee-prod-experience-api:694e95e3-csvcod5`
  - `bazarbee-prod-web:694e95e3-csvcod5`
- Backups: `.env.bak-csvcod-final-20261220T163303Z`,
  `artifacts/buildkart-before-csvcod-final-20261220T163303Z.dump` (pre-change `.env` backup from the
  first bundle deploy: `.env.bak-csvcod-20261220T160721Z`).
- Recreated only `medusa-api`, `medusa-worker`, `experience-api`, `event-workers`, `web`.
  All healthy/running; `https://api.gobazarbee.com/health` 200, `https://gobazarbee.com/` 200,
  `https://ops.gobazarbee.com/` 302 (Cloudflare Access).
- Deployed string verification:
  - Admin bundle `mercur-admin-Bc8l4uvu.js`: `cod_allowed` ×5, `keep current (new: yes)`,
    `Validated`; `pickup_address_action` and `pickup_point_code` ×0.
  - Experience container source: `resolveCartCodLines` in index + cod-eligibility,
    `samePickupLocation` in pickup-location + pickup-store, `cod-not-eligible`.
  - Web `.next/server/app/checkout/page.js`: stale-quote guard message and pickup COD unavailable
    message present.
  - Public product API (`prod_01M98KP8010V1J99HSVNH0CNZB`): `"cod_allowed":true` on offer.
- Live master export (`/opt/bazarbee-production/artifacts/product-master-2026-12-20.csv`, 102 rows,
  51 columns): 99 blank `fulfilment_mode` (legacy unpinned both), 1 `both` + Basanwada address
  (`ANKUR-CEMENT-SHEET-2-0MTR`), 1 `delivery_only` (`ANKUR-CEMENT-SHEET-2-5MTR`), 1 `pickup_only` +
  Basanwada address (`ANKUR-CEMENT-SHEET-3-0MTR`); 0 rows with both/pickup_only missing required
  pickup fields; 0 selling-price rows missing list price; all 102 `cod_allowed=yes`; old columns
  absent.
- Local CSV copies refreshed from live export (SHA-256
  `9AFE6C5EE462B5FFFC1053A5BF9AFF565A8EBB404DCBEDB03F9A1BCB2F6391FC`):
  `Desktop\bazarbee-product-master-2026-12-20.csv`,
  `Downloads\productsupload - product-master-2026-12-20.csv`,
  `Downloads\product-master.csv`, `Downloads\product-master-2026-12-20.csv`. The compact
  `Desktop\bazarbee-price-update-2026-12-20.csv` remains a price-only subset (no removed columns).

## Rollback

```bash
cd /opt/bazarbee-production
# full rollback to pre-CHG-128 pins (medusa d5a6e6a0-importconfirm,
# experience 15c5bd7f-coddefault, web f5aefb23-fulfil):
cp -p .env.bak-csvcod-20261220T160721Z .env
# or rollback to the previous intermediate CSV/COD bundle (4ed898c4-csvcod / b1c9a2eb-codseller):
cp -p .env.bak-csvcod-final-20261220T163303Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  medusa-api medusa-worker experience-api event-workers web
```

No schema migration was shipped. CSVs containing legacy pickup action/code columns are rejected
by design; existing published products were not modified by the deployment (live export is
read-only). Existing catalogue products with stored `both` and no pickup point must supply pickup
address cells (or set `delivery_only`) when they explicitly include a fulfilment mode in a future
CSV; the exported master already leaves those rows blank so an unchanged download validates.

## Not claimed

- Signed-in browser click-through of admin/vendor/checkout UI behind Cloudflare Access was not
  automated; UI verified by typecheck, production builds, deployed bundle strings and live public
  API/product checks.
- Live authenticated cart/checkout COD blocking was verified by unit tests and deployed source
  inspection, not by placing a production order. Server-side enforcement remains authoritative.
- Full integration HTTP suites were not run; unit tests + builds + live read-only export/API
  checks were run.
