# CHG-124 — Bulk product update price QC (B2C + B2B)

Date: 2026-12-20 — Lane: B (UI + API, no schema) + production release of the Medusa image.
Trigger: the human requester reported that bulk product updates must keep B2C and B2B prices
correct (B2B had a ×10 unit slip last time) and asked for a QC pass and fix.

## Scope checked

1. **CSV bulk import/update** — `product-import` route → `product-bulk-update.ts`
   (`planExistingSkuUpdate` / `applyPlannedSkuUpdate`), `product-import-b2b.ts`,
   `product-master-export.ts`, `offer-pricing.ts`, `b2b-pricing.ts`.
2. **Product Studio pricing editor** — B2C selling/list/tier inputs and B2B selling/list/MOQ/tiers
   (admin and seller/vendor panels).
3. **Product Studio bulk list-price edit** — B2C list price/GST across selected seller offers.

## Issues found and fixed

| # | Issue | Impact | Fix |
|---|---|---|---|
| 1 | Product Studio pricing editor treated minor-unit offer prices as rupees on load: `rupees(basePrice.amount)` and tier `rupees(price.amount)` displayed paise as rupees (e.g. 35000 instead of 350). Saving without correcting the field sent `×100` again. | B2C price shown ×100 on reload and could save ×100 too high (or fail "selling > list"). | Convert offer price rows with `rupeesFromMinor(...)` on editor load (admin + vendor). Removed the obsolete `rupees()` helper. |
| 2 | Product Studio pricing editor multiplied non-INR price rows by 100 on every save and divided the pricing response by 100 after save. | Offer prices in state flipped between paise and rupees; repeated saves on other-currency rows inflated ×100 and subsequent bulk edits read wrong units. | Keep offer price rows in minor units end-to-end (`amount: Number(price.amount)` on save, response kept as minor). |
| 3 | Product Studio **bulk edit** sent every existing price as `Math.round(price.amount * 100)` while API rows already held paise. | Bulk list-price/GST updates failed policy or attempted a ×100 price inflation; response state divided by 100, corrupting later edits. | Send existing price amounts as-is (minor) and keep response amounts minor (admin + vendor). |
| 4 | Seller/vendor Product Studio still used pre-cutover `inr(...)` on minor values in the pricing table, bulk-blocked message and offer summary; stale "Medusa stores money in major units" comment. | Seller panel showed B2C prices ×100 in pricing table/summary and wrong blocked-offer prices. | Use `inrMinor(...)` on minor amounts and align comments with admin (vendor parity). |
| 5 | `loadStudioProduct` returned raw offer prices ignoring `MEDUSA_MONEY_UNITS`, unlike `loadOfferPricing`. | Under a `major` deployment the Product Studio offers would be 100× off; no single boundary helper. | Added `medusaPriceToMinor` / `minorToMedusaPrice` helpers in `offer-pricing.ts`; `product-studio.ts` and `offer-pricing.ts` both use the same conversion. |
| 6 | Pricing editor dirty-state snapshot stored raw B2B minor amount (`43000`) while input state held rupee string (`"430"`), so offers with B2B terms were always dirty on load. | Closing/navigating away prompted "Save or discard pricing" even without edits. | Store the same rupee string in the snapshot (admin + vendor). |
| 7 | CSV B2B tier parser rejected tier min quantity 1 (`min < 2`), though `validateB2bPricing` allows MOQ 1 with a tier starting at 1. | Master export → re-import round-trip failed for valid MOQ-1 + tier-at-1 offers. | Allow min ≥ 1; `validateB2bPricing` still enforces tier min ≥ MOQ. |

Verified correct (no change needed):

- CSV update planner converts rupee cells to paise exactly once (`moneyMinor` ×100; tier amounts ×100;
  B2B candidate in minor; `saveB2bPricing` converts minor → major price-list rows and mirrors the
  minor snapshot into `metadata.buildkart_b2b_pricing`; `updateOfferPricing` honours
  `MEDUSA_MONEY_UNITS=minor` in production).
- Master export writes major-unit cells from minor/list metadata and raw major B2B price-list rows,
  including decimal amounts and explicit `min:price:max` tier bounds.
- Production data audit (read-only): 102 active offers with B2C price + list price show 0 unit-ratio
  anomalies; 102 B2B snapshots matched their active `BuildKart B2B Studio` price lists for base,
  list, tiers and MOQ (0 mismatches); no duplicate active price-list rows. Soft-deleted tier rows
  from earlier seller/bulk tests are excluded from active lists.

## Automated verification (local)

- API unit tests: **179 pass, 0 fail** (15 Jest suites = 148 tests + 3 Bun suites = 31 tests),
  including new tests:
  - `product-bulk-update.unit.spec.ts`: edited master row with B2C list/selling + B2B list/selling/
    MOQ/tiers in rupees plans exact minor amounts (`42000`, `36550`, `46000`, `39950`, tiers
    `39950/38500/37000`) and list-only edit preserves saved selling minor (`35000`).
  - `product-import-b2b.unit.spec.ts`: tier at qty 1 allowed with MOQ 1; qty 0 rejected.
  - `product-master-export.unit.spec.ts`: decimal B2B rows/tiers formatted as rupee cells.
  - `offer-pricing-units.unit.spec.ts`: boundary helpers for minor/major modes + source contract
    for both studio forms (rupee inputs from minor rows; no rescaling on save/bulk edit; loader
    uses `medusaPriceToMinor`).
- Admin tests: **25 pass, 0 fail** (4 files).
- Typechecks: API `tsc --noEmit` exit 0; admin `tsc -b` exit 0; vendor `tsc -b` exit 0.
- Production builds: admin `vite build` pass; vendor `vite build` pass.

## Live production QC (2026-12-20)

Read-only baseline data audit (production `buildkart` DB):

- 102 active offers with a B2C base price and `list_price_minor`: 102 plausible ratios, 0 anomalies.
- 102 B2B snapshots paired with active `BuildKart B2B Studio` price lists: 0 amount mismatches,
  0 list-price mismatches; 0 duplicate active price lists.

Bulk price round-trip QC (`medusa exec ./src/scripts/product-bulk-price-qc.ts WONDER-CEMENT-PLUS apply`):

| Step | Expected | Result |
|---|---|---|
| Original snapshot | B2C list 40000 / selling 35000 minor; B2B list 49500 / selling 43000 / MOQ 5 / tiers 43000, 41500, 40000 minor | loaded from live DB |
| Edited CSV row (×1.1 rupee cells) | B2C list 44000 / selling 38500; B2B list 54450 / selling 47300; tiers 47300, 45650, 44000 | `plan PASS (B2C + B2B minor amounts exact, no x10 slip)` |
| Apply (`applyPlannedSkuUpdate`) | Saved B2C price/list, B2B price-list rows (major: 473 / 473, 456.5, 440), metadata snapshot (minor 47300 / 54450 / tiers 47300, 45650, 44000) | `saved state PASS` |
| Revert to original row | Restore original B2C and B2B values exactly | `revert PASS (original B2C/B2B prices restored exactly)` |

Independent DB check after revert: B2C `35000` (₹350), B2B price-list rows `430 / 430 / 415 / 400`
(₹430 / ₹430 / ₹415 / ₹400) with MOQ 5 and tiers 5-9 / 10-24 / 25-1000; product metadata snapshot
`amount 43000`, `list_price_minor 49500`, tiers `43000 / 41500 / 40000`. Public storefront search
card shows `₹350` / `₹400`; public API `/v1/products/prod_01M98KPG4KAKTZCC1V88HWHB6Y` returns
`unit_amount_minor: 35000`, `list_amount_minor: 40000`.

Studio read contract QC (`medusa exec` against live container): `loadStudioProduct` offer prices
equal `loadOfferPricing` prices (`[{amount: 35000, min_quantity: null}]`, display rupees 350) and
the B2B snapshot is `amount 43000` / `list 49500` / MOQ 5 — matching the fixed editor input contract.

Production deployment (final): Medusa image `bazarbee-prod-medusa:454ad93a-bulkprice` from commit
`454ad93ae6a61ebe735ca9e3018f5cddd866ae36`; pin guard OK; `.env` backup
`.env.bak-bulkprice-20261220T091545Z`; DB backup
`backups/buildkart-before-bulkprice-20261220T091545Z.dump`; medusa-api healthy (worker running),
Experience API and Web pins unchanged (`f5aefb23-fulfil`). The bulk price QC apply/revert was
re-run on the final image with the same PASS output above and the original prices restored. Release
record: `docs/implementation/product-bulk-price-qc-2026-12-20.md`.

## Commits

- `08a91403` `fix(pricing): keep product studio and bulk price edits in minor units`
- `2ae6fa45` `fix(pricing): align editor dirty snapshot with rupee B2B input`
- `454ad93a` `fix(qc): correct bulk price QC planned-B2B assertion and CLI argument`
