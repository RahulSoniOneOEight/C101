# Live promotions disabled — 22 Dec 2026

Status: **both live promotions (`ORDER10`, `FLAT5`) set to `inactive` in production via the Medusa super-admin API and verified on the live quote API.**

## Pre-change state (captured before mutation)

- Admin snapshot: `/opt/bazarbee-production/artifacts/promotions-before-disable-20261222T145115Z.json`
  (SHA-256 `77382139a74d14fcd6759331d77948252601b39870eeebb20b695e4db6df998c`).

| Code | Promotion ID | Status before | Type | Value | Limit | Used |
|---|---|---|---|---:|---:|---:|
| `ORDER10` | `promo_01M84E7RAKMJQZXPFR0ZC16S6D` | active | standard, order percentage | 10% | 5,000 | 0 |
| `FLAT5` | `promo_01M84E7R8BSCF26J08B350NYRH` | active | standard, order percentage | 5% | 10,000 | 7 |

`FLAT5` is applied by the Experience API as the store-wide automatic offer (Medusa reports both
promotions as code promotions, `is_automatic: false`).

Live quote baseline before disabling (EPCOS 2.5 µF offer `offer_01M98KMV3F2GCK05WF4P314DWE`,
qty 1, pincode 302001, delivery):

- Auto offer: subtotal 11,000, discount 550 (`FLAT5`), shipping 9,900, total 20,350;
  `auto_offer = {code: FLAT5, label: Flat5%}`.
- Explicit `ORDER10`: subtotal 11,000, discount 1,100, total 19,800.

## Change applied

Authenticated as the production Medusa admin (`MEDUSA_ADMIN_EMAIL` / `MEDUSA_ADMIN_PASSWORD`
inside the `experience-api` container, against `http://medusa-api:9010`). Updated each active
promotion with `POST /admin/promotions/:id` body `{"status":"inactive"}`; the script rolled back
already-updated promotions to `active` if any request failed (no failures occurred).

| Code | Status after | `updated_at` |
|---|---|---|
| `ORDER10` | inactive | `2026-12-22T14:51:31.132Z` |
| `FLAT5` | inactive | `2026-12-22T14:51:31.200Z` |

No promotion rows were deleted; history, limits and used counts are preserved. Both can be
re-enabled with `POST /admin/promotions/<id>` body `{"status":"active"}`.

## Live verification after disabling (2026-12-22T14:52Z)

- Admin list (`GET /admin/promotions`): `ORDER10:inactive`, `FLAT5:inactive`.
- Guest quote without code (`POST https://api.gobazarbee.com/v1/guest/cart-quote`, EPCOS qty 1,
  pincode 302001, delivery): subtotal **11,000**, discount **0**, shipping **9,900**, total
  **20,900**; no `promotions` and no `auto_offer`. Checkout arithmetic: 11,000 + 9,900 = 20,900.
- Guest quote with `ORDER10`: HTTP 400 `promotion-rejected` — "That promo code is not eligible
  for this cart."
- Guest quote with `FLAT5`: HTTP 400 `promotion-rejected` — "That promo code is not eligible
  for this cart."
- Storefront/repo check: no hardcoded `Flat5%` / `FLAT5` / `ORDER10` copy in `apps/web`; Flutter
  promo panel renders only promotions returned by the cart API, so no app rebuild/deploy was
  required. Product catalogue prices are untouched.

## Rollback

1. Re-activate in Medusa admin API (from `experience-api` container, authenticated as admin):
   - `POST /admin/promotions/promo_01M84E7RAKMJQZXPFR0ZC16S6D` `{"status":"active"}` (`ORDER10`)
   - `POST /admin/promotions/promo_01M84E7R8BSCF26J08B350NYRH` `{"status":"active"}` (`FLAT5`)
2. Verify with `GET /admin/promotions` and a guest quote that `FLAT5` auto-discount and `ORDER10`
   are applied again.
