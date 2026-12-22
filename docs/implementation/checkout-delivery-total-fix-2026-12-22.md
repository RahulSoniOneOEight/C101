# Checkout bill total fix — delivery charges included — 22 Dec 2026

Status: **fixed in Flutter app source + widget test passing; app build/release not yet rebuilt.**

## Issue reviewed (screenshot)

Checkout (Flutter app) bill summary showed:
Subtotal ₹1,400 · Discount −₹70 · Shipping ₹99 · **Total ₹1,330** while the sticky CTA showed
**Total ₹1,429**.

Root cause: `apps/prototype_app/lib/screens/checkout_screen.dart` computed `pickupTotal`
(`cart.total − shipping_total`) and passed it to the summary unconditionally as `totalOverride`.
For delivery, the bill summary therefore excluded shipping (1400 − 70 = 1330) while the sticky
bar correctly used `cart.total` (1400 − 70 + 99 = 1429).

## Fix

- `checkout_screen.dart`: summary total now uses `summaryTotal` — for delivery that is
  `cart.total` (includes every seller's delivery charge summed in `shipping_total`); only pickup
  subtracts shipping. Summary Total now matches the sticky CTA total.
- Backend was already correct: cart view returns `total` (Medusa total incl. all applied seller
  shipping methods), `shipping_total`, per-seller `delivery.lines` and `delivery.total`; order
  completion/read amounts include shipping in the order total; web checkout already renders
  `quoted.total` (includes shipping).
- Added regression assertion in `test/checkout_canonical_flow_test.dart`: the two-seller cart
  (seller fees 500 + 700 = 1200; subtotal 10000; total 11200 minor) must render the total
  ₹112.00-equivalent in both the bill summary and sticky CTA (`findsNWidgets(2)`).

## Verification

`flutter test test/checkout_canonical_flow_test.dart test/checkout_address_test.dart
test/fulfilment_modes_test.dart test/cart_promotions_test.dart` → **27 passed, 0 failed**.

## Not yet done

Production Flutter web (`app.gobazarbee.com`) and the Android APK still run the previously built
artifact; rebuilding/publishing the app is a separate release step.
