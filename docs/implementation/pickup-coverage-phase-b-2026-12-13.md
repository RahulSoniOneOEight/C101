# Pickup coverage Phase B — checkout and product pages — 13 Dec 2026

Status: **implemented on `feat/product-media-upload`, not deployed.** The switch
defaults to `PICKUP_COVERAGE_MODE=legacy`, so production behaviour is unchanged
until the flag is set.
Lane: **B** — Experience API plus web UI, no schema change (Phase A created the
tables).

Phase A (register, CSV import, ops console) is live since `4a660620`. Phase B
wires the resolver into checkout and product pages.

## The switch

`PICKUP_COVERAGE_MODE` is read from the Experience API environment
(`/etc/bazarbee-production/secrets/experience-api.env`), not from
`/opt/bazarbee-production/.env`.

| Mode | Checkout behaviour |
|---|---|
| `legacy` (default) | v1 behaviour. Coverage tables are never read; every single-seller B2C cart collects at the hardcoded Banswara location. |
| `pilot` | A resolved coverage point wins. An unconfigured seller/pincode falls back to the legacy location so pilot sellers keep working while coverage fills in. An **inactive** row or a **mixed-point** cart refuses pickup, because those are deliberate operator decisions. |
| `enforced` | Coverage is authoritative. No resolved point means no pickup. |

The decision is a pure function in `services/experience-api/src/pickup/coverage-mode.ts`
(`decidePickup`), unit-tested for every mode × reason pair.

## Checkout wiring

- `applyPickupForCart(cartId, customerPincode?)` now resolves coverage for the
  buyer's pincode against the cart's SKUs (cart line `sku`, falling back to the
  offer behind each line).
- The pincode comes from the request, then `metadata.pickup_customer_pincode`,
  then the cart address. Every existing call site passes it: guest quote, COD
  placement, `POST /v1/carts/{id}/customer-details`, and `POST /v1/carts/{id}/pickup`
  (which now accepts `{"postalCode": "..."}` or `?postalCode=`).
- The cart `pickup` object gains `point_id`, `point_code`, `point_name`,
  `customer_pincode`, `source` (`exact` / `pincode_default` / `seller_default` /
  `legacy`), `batch_id` and `coverage_mode`. The street address stays hidden
  until the seller shares it, as in v1.
- The cart view also returns `pickup_coverage_mode`.
- Two parsers used to force `327001` for pickup: the guest quote parser
  (`src/guest/guest-checkout.ts`) and `parseCheckoutFields()` for COD placement.
  Both now keep the buyer's six-digit pincode and fall back to the legacy
  location only when none is supplied — without this, every guest/COD pickup
  would resolve coverage against Banswara.
- The pickup location is the order's shipping address (existing v1 semantics,
  and what Tryton and tax read), so a resolved point now replaces the hardcoded
  Banswara row for city, state and postcode. The street line stays the
  placeholder.

## Availability endpoint

`GET /v1/pickup/availability?sku=<SKU>&pincode=<6 digits>[&seller=<seller id>]`
— public, read-only, no cart required.

```json
{
  "available": true,
  "mode": "pilot",
  "sku": "2MY47-HR",
  "customer_pincode": "327001",
  "seller_id": "sel_01M81RWGR3YWGXS6M1YPMC75N1",
  "source": "exact",
  "batch_id": "batch_...",
  "point": {
    "id": "...", "code": "banswara-main", "name": "BuildMaster Banswara pickup counter",
    "city": "Banswara", "state": "Rajasthan", "pincode": "327001",
    "hours": "10:00-19:00", "phone": "9876500001"
  }
}
```

Unavailable answers are `200` with `available: false` and a `reason`
(`no_coverage`, `inactive`, `mixed_points`, `coverage_disabled`,
`seller_ambiguous`, `seller_missing`). A non-six-digit pincode is `400`.

Unlike checkout, this endpoint does **not** report the legacy fallback: Banswara
is true for every pincode and would mislead buyers outside the pilot area.

## Web

- `lib/experience-api.ts`: the quote/cart pickup types carry the new fields, and
  `checkPickupAvailability()` wraps the endpoint.
- The pickup quote sends the buyer's postal code instead of a fixed `327001`, so
  coverage resolves for signed-in buyers.
- Checkout no longer prints "Banswara, Rajasthan": the pickup option, the pickup
  card, the order receipt and the confirmation all use the resolved point name,
  city, state, postcode and hours from the quote, with the v1 wording as the
  fallback when no point is present.
- Product pages: the fulfilment card's Pickup tab calls
  `/api/pickup/availability` with the selected variant SKU, the seller and the
  saved delivery pincode, and shows the real point. It shows "Pickup is not
  available for <pincode>" otherwise, and never blocks the page on failure.
- The order detail page shows the pickup point name above the seller name.

## Flutter

- `lib/domain/pickup_models.dart` (new): one `PickupDetails` parser for cart and
  order payloads with every Phase B field, plus the availability parser. Payloads
  without the new fields keep the previous Banswara defaults.
- `lib/data/experience_api.dart`: `applyPickup(cartId, {postalCode})` now sends
  the buyer pincode; `checkPickupAvailability()` wraps the new endpoint.
- `lib/widgets/pickup_availability_line.dart` (new) renders
  "Pickup available at <point>, <city> · <hours>" on the product detail screen,
  and nothing while loading, unavailable, failed, or missing SKU/pincode.
- Checkout pickup card, pickup confirmation and order detail use the resolved
  point name, city, state, postcode and hours; the COD request sends the buyer
  pincode and the confirmation screen receives the point through the router.
- The hardcoded "Banswara · 10:00–19:00" fixture copy is gone from
  `fulfilment_promise_card.dart`.

## Verification

| Check | Result |
|---|---|
| `bunx tsc --noEmit` (Experience API) | pass |
| `bun test` (Experience API) | 78 pass, 0 fail, 289 assertions |
| `decidePickup` unit tests | 7 pass across all mode × reason pairs |
| `bunx tsc --noEmit` (web) | pass |
| `flutter analyze` (prototype app) | pass, no issues |
| `flutter test` (prototype app) | 331 pass, 0 fail (321 before; 10 new) |
| Sample CSVs parse | 3 points + 8 coverage rows, 0 errors |
| Production behaviour | unchanged while `PICKUP_COVERAGE_MODE` is unset (`legacy`) |

Not verified: no device/emulator or staging run of the Flutter app, and no
browser run of the web changes. Both were validated by typecheck/tests only.

## Rollout

1. Deploy the new API image (web rebuild only if the web changes ship in the same
   bundle).
2. Upload the pilot CSVs (`docs/implementation/samples/pickup/`) through
   `/v1/ops/pickup-coverage` in `merge` mode.
3. Set `PICKUP_COVERAGE_MODE=pilot` in `experience-api.env` and recreate
   `experience-api` (no rebuild needed for an env change).
4. Verify: `/v1/pickup/availability?sku=2MY47-HR&pincode=327001` returns the
   Banswara point with `source: exact`; a checkout quote for the same pincode
   shows that point; a non-covered pincode still returns the legacy location.
5. Do **not** set `enforced` until the pickup lifecycle (ready, OTP/collection,
   notifications) exists — see the handoff's launch gate.

Rollback is one line: set the flag back to `legacy` and recreate `experience-api`.
Coverage tables and uploaded rows can stay; `legacy` never reads them.

## Known gaps

- **`enforced` and the checkout toggle.** The cart view's `pickup_eligible`
  stays single-seller-based, so in `enforced` mode a single-seller cart still
  shows the pickup option and the server refuses with "Pickup is not available
  for this pincode." Wiring the toggle to `/v1/pickup/availability` is part of
  the `enforced` flip checklist, not needed for `pilot`.
- **GST place of supply.** The order's shipping address now follows the resolved
  point (as v1 already followed Banswara). Confirming place of supply for a
  Rajasthan pickup with an out-of-state billing address is still an accountant
  item.
- **Seller street addresses.** Points carry a street address in the register, but
  checkout and the order still say the seller shares it after confirmation.
  Exposing it is a policy decision, not a code gap.
