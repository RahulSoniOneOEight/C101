# Pickup lifecycle (Phase 3) — seller queue, OTP collection, notifications — 18 Dec 2026

Status: **deployed to production.** Pickup orders now move through
`awaiting_pickup → ready_for_pickup → collected`, with a seller queue, a 6-digit collection code
emailed to the buyer, and cash/UPI collection recorded against the COD ledger. `enforced`
pickup coverage should still wait until this lifecycle is exercised with real orders.

## State machine and storage

- `services/experience-api/src/pickup/lifecycle.ts` — pure state machine + OTP helpers:
  `generatePickupOtp` (6 digits, leading zeros kept), `hashPickupOtp(orderGroupId, otp)` (sha256
  bound to the order group), `verifyPickupOtp` (timing-safe), `pickupActionProblem`
  (`ready` allowed from `awaiting_pickup` or `ready_for_pickup` as re-send; `collect` only from
  `ready_for_pickup` with a live code, fewer than 5 wrong attempts and a payment method).
  Code TTL 72 h. `maskBuyerEmail` for the order view.
- `services/experience-api/src/store/pickup-order-store.ts` — new table `pickup_order` in
  `buildkart_experience` (keyed by Medusa order group id; seller, buyer contact, total, pickup
  snapshot, items, status, hashed OTP, attempts, ready/collected timestamps, method, version).
  Transitions are single conditional UPDATEs. Rows are lazily seeded from the correlation order
  snapshot (`fulfilment_mode = pickup`).

## API

Seller (vendor service auth via `x-buildkart-admin-service-secret` + `x-buildkart-seller-id`,
vendor skin proxies under `/vendor/buildkart/pickup/orders…` with `order.read` / `order.fulfil`):

| Route | Behaviour |
|---|---|
| `GET /v1/seller/pickup/orders` | Backfills rows from correlation snapshots, returns this seller's pickup orders (ready first) |
| `POST /v1/seller/pickup/orders/{orderGroupId}/ready` | Issues a fresh code (also acts as re-send; resets attempts), emails buyer, returns order without the code. If no buyer email is stored it still marks ready and returns `email_warning` so the seller can share the code directly |
| `POST /v1/seller/pickup/orders/{orderGroupId}/collect` `{otp, payment_method: "cash"\|"upi"}` | Wrong code → `400 invalid-otp` with attempts left; 5 wrong → `423 otp-locked` until a new code is issued. Correct code → `collected`, OTP cleared; records a COD collection (`collector_kind: seller`, `proof_ref: pickup:<orderGroupId>`, event `cod.pickup_collected`) and posts dues when the order has a correlation record and a seller COD policy. COD errors are reported (`cod_recorded`, `cod_warning`) without losing the collection |

Buyer:

- `GET /v1/orders/{orderId}` now returns `pickup_status`, `pickup_ready_at`,
  `pickup_collected_at`, `pickup_otp_expires_at` and `pickup_otp_sent_to` (masked) for pickup
  orders. The OTP itself is never returned by the API — only the email carries it.

## Seller portal

- New route `apps/vendor/src/routes/pickup/page.tsx` — **Pickup** in the seller sidebar: counts
  (awaiting / ready / collected), queue table with buyer, items, pay-at-pickup amount, status,
  **Mark ready**, **New code**, and an inline **Collect** panel (6-digit code + Cash/UPI +
  confirm). Uses the new vendor routes.

## Buyer notification + order page

- `src/email/pickup-ready.ts` — “Ready for pickup” email: pickup point, collection hours, amount
  to pay (cash/UPI), the 6-digit code, code validity, warning not to share it.
- Web order detail shows the pickup status block (awaiting → “we will email your code”;
  ready → which masked email received the code and until when; collected → time). Web types
  extended in `apps/web/lib/experience-api.ts`.

## Deployed

| Surface | Image |
|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:08910ac2-pickup3` (pin guard OK, healthy) |
| Medusa API + worker | `bazarbee-prod-medusa:673da5f4-pickup5` (pin guard OK, healthy) |
| Web | `bazarbee-prod-web:673da5f4-pickup-order` (healthy, `/` 200, PDP 200) |
| Env backups | `.env.bak-pickup3-*`, `.env.bak-pickup5-*`, `.env.bak-webpickup-*` |
| Table | `pickup_order` created (19 columns) |

Commits: `08910ac2` (lifecycle), `d4956022` (vendor TS fix), `673da5f4` (#4 stable Mercur
chunk — see below).

## Verification

- `bunx tsc --noEmit` clean; `bun test` **89 pass / 0 fail** (new `lifecycle.test.ts`: OTP
  generate/verify/order-binding, transitions, lock-out, email masking). `tsc -b` in the vendor app
  passes; vendor + admin Vite builds pass.
- Live lifecycle API test against production (seller service headers, synthetic row, cleaned up
  after): queue 200; collect before ready 409; ready 200 (`ready_for_pickup`, code expiry set,
  `email_sent:false` with warning because the synthetic row had no buyer email); wrong code 400
  “4 attempts left”; missing payment method 400; correct code (hash injected for the test) 200
  `collected`, method `cash`, DB row `status=collected, otp_hash=null, collected_at` set;
  collect again 409; ready after collected 409; 5 wrong → `423 otp-locked`; new code resets
  attempts to 0; unknown order 404; test rows removed (`pickup_order` count 0).
- Vendor routes registered: unauthenticated `/vendor/buildkart/pickup/orders` (and ready/collect)
  → `401 Unauthorized` (not 404).
- Public hosts after deploy: api health 200, web 200, seller portal 302 Access, ops 302 Access.

Not exercised live: a real end-to-end pickup order placed by a buyer (needs a real checkout +
buyer inbox for the code email); the vendor Pickup page with a signed-in seller session (invite
pending acceptance); Flutter order detail was not changed to show the new status.

## #4 follow-up — stable chunk for the prebuilt Mercur bundle (commit `673da5f4`)

The ~7.7 MB prebuilt `@mercurjs/admin` (and ~7.3 MB `@mercurjs/vendor`) code now lives in its
own content-hashed chunk (`mercur-admin-*.js` / `mercur-vendor-*.js`) instead of being merged
into the app `index-*.js`. App-only releases no longer change that chunk’s hash, so the
browser’s immutable cache keeps it across deploys; the app entry chunks shrank to **6.5 KB**
(admin) and **2.6 KB** (vendor). True route-level splitting inside the 6–7 MB chunk still needs
upstream Mercur to ship source-level code-split routes.
