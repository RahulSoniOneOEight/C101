# QC - Flutter checkout flow (production)

Date: 2026-11-23 (UTC) · `app.gobazarbee.com` / `api.gobazarbee.com`
Backend: `bazarbee-prod-medusa:b200fb6f-importfix`, `bazarbee-prod-experience-api:2ada747-checkoutfix`

---

## 1. Method

The Flutter web build renders to canvas, so the browser was not driven click-by-click.
Instead the **app's own checkout contract** was executed against production, in the order
`checkout_screen.dart` uses it:

```
POST /v1/auth/email/code        -> challenge
POST /v1/auth/email/verify      -> session token
POST /v1/carts                  -> cart
POST /v1/carts/:id/lines        -> {offer_id, quantity}
POST /v1/carts/:id/customer-details -> {email, shipping_address}
POST /v1/carts/:id/delivery     -> per-seller delivery fee
POST /v1/checkouts/cod/place    -> lines[{offerId,quantity,channel}], address, Idempotency-Key
GET  /v1/me/orders
GET  /v1/orders/:id
```

Every payload matches the app's `ExperienceApi` methods and `CheckoutAddress.toJson`.
The response fields the app asserts on (`type == order_group`, `payment.payment_mode == cod`,
`order_number`, `total_minor`) were checked explicitly.

---

## 2. Result - COD order placed

```
products        200
cart            201  cart_01M83GZ88R5JMAH7GV306ZBEXT
add-line        200
customer-details 200
delivery        200  pincode 400001, Standard Delivery 9900
cart totals     subtotal 890800 + delivery 9900 = 900700
place           200  BK-261123-4NAH9B
contract        type=order_group  payment_mode=cod  total_minor=900700
me/orders       200  order present
order detail    200  confirmed
admin orders    present, status pending
cancel          200  status canceled
```

Idempotency: the same `Idempotency-Key` posted twice returned the **same** order group and
order number - no duplicate order.

---

## 3. Defects found and fixed

### D1 - Payment providers were detached from the India region (checkout blocker)

`region_payment_provider` links for `pp_cod_cod` and `pp_razorpay_razorpay` were
**soft-deleted on 2026-11-22 15:27**, leaving only `pp_system_default`.

```
POST /v1/checkouts/cod/place -> 502
Medusa: "Payment provider pp_cod_cod is not enabled in the cart's region reg_01M81..."
```

This broke COD checkout completely (and prepaid). Restored via the admin API:

```
POST /admin/regions/:id {payment_providers: [pp_system_default, pp_cod_cod, pp_razorpay_razorpay]}
-> links restored, deleted_at = null
```

COD placement then returned 200.

### D2 - Razorpay amount was scaled twice

The provider converted Medusa amounts as if they were major units, but this deployment stores
**paise** in Medusa (see `offer-pricing.ts`: "This deployment stores offer prices in minor
units"). A INR 9,007 cart became 90,070,000 paise, over Razorpay's limit:

```
razorpay-start -> 502
"Amount exceeds maximum amount allowed."
```

Fixed `amountMinor()` in `modules/razorpay-payment/service.ts` to pass the value unchanged.

```
razorpay-start 201  amount_minor=900700  razorpay order amount=900700 paise (INR 9,007)
```

### D3 - The start response reported the amount 100x

`/v1/checkouts/razorpay/start` returned `amount_minor: 90070000` (the correct Razorpay order
was 900700). Fixed the response conversion in `experience-api/src/index.ts`.

---

## 4. Notes

- The Flutter app hides prepaid in production (`checkout_screen.dart`: prepaid block only when
  `environment != 'production'`), so the app is COD-only. D2/D3 matter for the web store, which
  uses the same Razorpay session.
- Money units were aligned on 2026-11-23 07:00 UTC (see section 6). The admin now shows
  `INR 9,007` for the same order the customer API reports as `900700` minor units.
- Two older pending orders from 2026-11-22 14:21 remain in the admin list; they were not part
  of this run.
- Account used: a dedicated QC customer (`qc.checkout.*@gobazarbee.com`), OTP read from the
  challenge store for the run.

## 5. Cleanup

All orders created during this QC (BK-261123-4NAH9B, BK-261123-FCZMW7, BK-261123-3TDVA0 and
the two internal test orders) were cancelled via the admin API. No QC order is left pending.

---

## 6. Money-units cutover (admin totals)

The admin read Medusa amounts as major units while the database held paise, so an INR 9,007
order displayed as INR 900,700. Fixed with the designed cutover (CHG-084), applied to
production:

| Step | Detail |
|---|---|
| Snapshot | `/var/backups/bazarbee-production/pre-major-20261123T065143Z.dump` (1.4 MB) |
| Dry run | transaction + rollback; 1943 prices, 26 cart lines, 6 order lines, 16 payment collections |
| Apply | marker `2026-11-major-units` |
| Follow-up | `order_item` (the admin's snapshot table) converted; marker `2026-11-order-item` |
| Flag | `MEDUSA_MONEY_UNITS=major` in `medusa.env` and `experience-api.env` |
| Images | medusa `b200fb6g-major`, experience-api `b200fb6h-major` |

Verification after the cutover:

```
admin order total        9007        (was 900700)
admin product price      8908        (was 890800)
storefront unit_minor    890800      (unchanged, INR 8,908)
COD place total_minor    900700      (INR 9,007)
Razorpay order amount    900700 paise (INR 9,007)
studio price write       1150 in Medusa / 115000 minor through the API
```

Rollback: restore the snapshot, remove `MEDUSA_MONEY_UNITS`, restart experience-api and the
workers.