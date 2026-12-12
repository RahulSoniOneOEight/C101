# Checkout pickup (seller location) — 12 Dec 2026

Status: **deployed to production 2026-12-12** (release `1e95150b`)
Surfaces: web checkout, Flutter checkout, Experience API, Medusa shipping options
Scope: Phase 1 (API/data contract) + Phase 2 (web and Flutter checkout UI)

Lane: **B** — client UI plus Experience API changes; one data configuration step
in Medusa (zero-price Pickup shipping options and their seller links). No schema
migration and no dependency upgrade.

## What shipped

Buyers can choose **Pickup from the seller** at checkout when every cart line
belongs to one seller.

- Pickup location: **Banswara, Rajasthan 327001**, collection **10:00–19:00**.
- The exact street address is **not shown at checkout**. Checkout says the seller
  will share it after order confirmation; the confirmed order carries the city,
  state, postcode, hours and an address note.
- Payment is **cash or UPI at pickup**. Pickup orders use the existing COD
  provider so the order is confirmed with money due, but they are marked
  `fulfilment_mode=pickup` and `payment_method=pay_at_pickup`. No online payment
  is taken.
- Mixed-seller carts are delivery-only. The API rejects pickup with
  `pickup-not-eligible`; the web UI disables the pickup option and Flutter shows
  the server error.
- Existing delivery checkout, related deals, Hindi copy and B2B checkout are
  unchanged. Pickup is B2C-only.

## Data contract

Quote request (web proxy and Flutter both use it):

```json
POST /v1/guest/cart-quote
{
  "lines": [{ "offerId": "offer_...", "quantity": 1 }],
  "fulfilment": "pickup",
  "channel": "b2c"
}
```

A pickup quote returns the normal cart view plus:

```json
{
  "fulfilment_mode": "pickup",
  "pickup_eligible": true,
  "seller_count": 1,
  "shipping_total": 0,
  "delivery": { "pincode": "327001", "lines": [], "total": 0 },
  "pickup": {
    "city": "Banswara",
    "state": "Rajasthan",
    "postal_code": "327001",
    "hours": "10:00-19:00",
    "address_note": "The seller will share the exact pickup address after order confirmation.",
    "seller_id": "sel_...",
    "seller_name": "BuildMaster Supplies",
    "address_shared_after_order": true
  }
}
```

Other contract points:

- `POST /v1/checkouts/cod/place` accepts `fulfilment: "pickup"` and creates the
  pay-at-pickup order. Address fields may be omitted for pickup; the API pins the
  pickup address to Banswara/Rajasthan/327001.
- `POST /v1/carts/{id}/customer-details` accepts `fulfilment: "pickup"` so an
  authenticated quote resolves pickup instead of delivery.
- `POST /v1/carts/{id}/pickup` applies the zero-fee pickup method to an owned
  cart (Flutter preview).
- Confirmed orders store `fulfilment_mode`, `payment_method`, `pickup` and
  `pickup_status: "awaiting_pickup"` in the order-group payload and payment
  evidence. `GET /v1/me/orders` and `GET /v1/orders/{id}` expose them.
- Seller resolution reads the line's `seller_id` when present and otherwise
  resolves the offer behind each line (`metadata.offer_id`). Medusa cart lines do
  not always expose `seller_id`, which the first live quote exposed.

## Medusa pickup options

Zero-price `Pickup` options were created with provider `manual_manual`, shipping
profile `sp_01M81RWGKGH3FG5312DKRVYKE6` and region
`reg_01M81RWGAMM172J9N6FG6XJYWQ`:

| Seller | Service zone | Pickup option |
| --- | --- | --- |
| `sel_01M81RWGR3YWGXS6M1YPMC75N1` (BuildMaster Supplies) | `serzo_01M81RWGXMB2J287XJGQQ2FWVS` | `so_01M9M78RXDN22PGBC1HYNVJ4GA` |
| `sel_01M81RWH7P9AEFKB1R74JGS2G1` | `serzo_01M81RWHAYQD6E3JM76BSHCQV9` | `so_01M9M791EP0PTQ3780EPHQ503N` |
| `sel_01M81RWHQ3THA8FH1PQZ0RTGK7` | `serzo_01M81RWHSWT4PSVF4KGGA3050S` | `so_01M9M791HPCH4GYGYA8M4VDMN0` |
| `sel_01M81RWJ6SGEFKHYFHCS0BQS7Q` | `serzo_01M81RWJ9ES7Y9H6M7DADCX7DZ` | `so_01M9M791M6R3BAMZEGCNKP6GVY` |

Mercur's storefront contract needs the option linked to its seller in
`fulfillment_shipping_option_seller_seller`. The links use ids prefixed
`link_pickup_` and were inserted idempotently with `NOT EXISTS` guards.

## Files

| Area | File |
| --- | --- |
| Experience API cart/pickup/COD | `services/experience-api/src/index.ts` |
| Guest quote/checkout parsers | `services/experience-api/src/guest/guest-checkout.ts` + test |
| Web API contract | `apps/web/lib/experience-api.ts` |
| Web quote proxy | `apps/web/app/api/cart/quote/route.ts` |
| Web COD proxy | `apps/web/app/api/checkout/cod/route.ts` |
| Web checkout UI | `apps/web/app/checkout/checkout-form.tsx` |
| Web order detail | `apps/web/app/orders/[id]/page.tsx` |
| Flutter API client | `apps/prototype_app/lib/data/experience_api.dart` |
| Flutter checkout | `apps/prototype_app/lib/screens/checkout_screen.dart` |
| Flutter confirmation/order | `apps/prototype_app/lib/screens/b2c_flow_screens.dart`, `lib/domain/order_models.dart` |
| Flutter pickup fixture | `apps/prototype_app/lib/domain/storefront_ux.dart` |
| Flutter fulfilment card | `apps/prototype_app/lib/widgets/fulfilment_promise_card.dart` |

## Verification

| Check | Result |
| --- | --- |
| Experience API `bun run typecheck` | pass |
| Guest parser tests `bun test src/guest/guest-checkout.test.ts` | 8 pass, 24 assertions |
| Web `bun run typecheck` | pass |
| Web `next build` | pass |
| Flutter `flutter analyze` | no issues |
| Flutter `flutter test` | 321 pass |
| Live API pickup quote | 200; `fulfilment_mode=pickup`, `shipping_total=0`, `seller_count=1`, pickup Banswara/Rajasthan/327001/10:00-19:00 |
| Live mixed-seller pickup quote | 400 `pickup-not-eligible` |
| Live pay-at-pickup order | `og_01M9M8SFX4MJG83JYATNMD40JY` / `BK-261212-QD1VCM`; total 10450; `payment_mode=cod`, `payment_method=pay_at_pickup`, `fulfilment_mode=pickup`; pickup shipping method amount 0 |
| QC order cleanup | order canceled in Medusa; Tryton move 18 released; test COD collection removed |
| Live web proxy quote | 200; `fulfilmentMode=pickup`, `shipping=0`, pickup metadata returned |
| Live web checkout bundle | `/_next/static/chunks/app/checkout/page-71c9092c1f2db063.js` contains `Place pickup order` |
| Live delivery regression | 200; shipping 9900, `fulfilment_mode=delivery`, `pickup_eligible=true` |
| Flutter production artifact | `b3a5e0e4-pickup`; `main.dart.js` SHA-256 `5bebb2382fca19b7b5f6ef61748db1334a9cc6a3382d68ffa260463f9caa9941` |
| Event workers | ready on :9030 |
| Containers | experience-api, web, flutter healthy; event workers running |

The live order was placed through the new API image before switching production
traffic, then canceled. The exact pickup address is not stored, so the test did
not depend on a seller street address.

## Production deployment (2026-12-12)

- Pre-deploy env backup:
  `/opt/bazarbee-production/.env.bak-pickup-20261212T044256Z`.
- Experience API and event workers:
  `bazarbee-prod-experience-api:1e95150b-pickup`
  (`sha256:e984f32042f9b0b605007f3d7c6d09b8e4d4bec9ca08d8088bb76b2b388e9288`).
- Web: `bazarbee-prod-web:1e95150b-pickup`
  (`sha256:6d9448ddb16846f83f5ef254b54623ea85e4eb07038abb88469e2f4ba640dd17`).
- Flutter artifact:
  `/opt/bazarbee-production/artifacts/flutter-b3a5e0e4-20261212T045435Z`,
  build `b3a5e0e4-pickup`, bundle `main.dart.js` SHA-256
  `5bebb2382fca19b7b5f6ef61748db1334a9cc6a3382d68ffa260463f9caa9941`.
  The Flutter-only follow-up commit `b3a5e0e4` reads the applied pickup
  seller name from the cart response, so checkout shows “Pickup from
  [seller]” instead of the generic fallback.
- Flutter-only env backup:
  `/opt/bazarbee-production/.env.bak-pickup-flutter-20261212T045441Z`.
- `production-pin-guard.sh` accepted both tags on
  `feat/product-media-upload`.
- Pickup options already existed in Medusa (created and verified before the API
  switch); they are inert to the old API because the old delivery resolver only
  selects `pincode_pincode` or `/delivery/` options.

Rollback (code only):

```bash
cd /opt/bazarbee-production
cp .env.bak-pickup-20261212T044256Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d \
  experience-api event-workers web flutter
```

This restores API `faf9a63f-related-deals`, web `be807986-hi` and Flutter
`artifacts/flutter-be807986-20261211T180050Z`. The pickup shipping options and
seller links can remain; the old code never selects them. For a full data
rollback, soft-delete the four option ids and the `link_pickup_*` seller links
after the code rollback.

## Limits and follow-ups

1. **Pickup lifecycle is not implemented.** Phase 3 (mark ready, OTP/collection,
   buyer notifications) is still open. Orders carry
   `pickup_status: "awaiting_pickup"` only; there is no seller pickup queue yet.
2. **Exact address is shared outside the system.** No seller street address is
   stored. Checkout and the order page state that the seller will share it after
   confirmation. Ops must have a manual/WhatsApp process before public launch.
3. **GST place of supply for pickup is pending accountant confirmation.** The
   order shipping address is the pickup location (Banswara, Rajasthan), while
   the buyer's billing state may differ.
4. **Single-seller only in v1.** Mixed-seller carts remain delivery-only; there
   is no per-seller pickup checkout yet.
5. **B2C only.** B2B checkout remains delivery-only by design.
6. **Flutter signed-in live checkout was not browser-automated.** Widget tests
   cover the pickup flow and the production bundle is live; a signed-in device
   pass remains a manual check.
7. The canceled QC order `BK-261212-QD1VCM` remains in the correlation audit
   trail with `fulfilment_mode=pickup`; its COD collection and Tryton move were
   cleaned up.
