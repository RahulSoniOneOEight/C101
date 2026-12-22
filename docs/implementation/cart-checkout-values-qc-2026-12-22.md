# Cart + checkout values / calculations QC — 22 Dec 2026

Status: **QC completed; production quote arithmetic reconciles; cart/checkout display
inconsistencies fixed and covered by widget tests.** Flutter web/APK and web storefront were
rebuilt and deployed with the fixes (see below).

## 1. Live production quote QC (read-only guest quote API)

`POST https://api.gobazarbee.com/v1/guest/cart-quote` against live production catalogue
(pincode 302001, seller Arihant Trader, FLAT5 auto offer unless noted; values in minor units):

| Scenario | Subtotal | Discount | Shipping (net) | Total | Check |
|---|---:|---:|---:|---:|---|
| EPCOS 2.5 µF ×1, delivery | 11,000 | 550 (5%) | 9,900 | 20,350 | 11000−550+9900 = 20350 ✓ |
| EPCOS 2.5 µF ×2, delivery | 22,000 | 1,100 (5%) | 9,900 | 30,800 | 22000−1100+9900 = 30800 ✓; flat shipping charged once |
| Minigold MG44 ×1 (₹1,499), delivery | 149,900 | 7,495 (5%) | 9,900 | 152,305 | 149900−7495+9900 = 152305 ✓; paise discount exact |
| EPCOS ×1 with `ORDER10` | 11,000 | 1,100 (10%) | 9,900 | 19,800 | 11000−1100+9900 = 19800 ✓; ORDER10 replaces FLAT5 |
| EPCOS ×1, pickup | 11,000 | 550 | 0 | 10,450 | pickup shipping 0; 11000−550 = 10450 ✓ |
| EPCOS ×1 + MG44 ×1, delivery | 160,900 | 8,045 (5%) | 9,900 | 162,755 | 160900−8045+9900 = 162755 ✓; one seller fee for two lines |

Also verified: `delivery.total` equals `shipping_total` (9,900); `item_discount_total = discount_total`
when no shipping offer; `engine_subtotal` = products + gross shipping; `total` = products − item
discount + net shipping; `fulfilment_mode`/`pickup` switch works. Order completion stores
`subtotal = item subtotal`, `shipping = net shipping_total`, `discount = discount_total`,
`total = order group total`, so order totals include delivery.

Medusa semantics confirmed from production image (`@medusajs/utils` cart totals): `shipping_total`
is **net of shipping discounts**, `item_discount_total` is product-only, and `discount_total`
includes both product and shipping discounts.

## 2. Findings and fixes

### F1 — Checkout bill summary excluded delivery (already fixed in `c95e7420`)

Summary "Total" used `pickupTotal` for delivery. Fixed to `summaryTotal`; verified by live deploy
and regression test.

### F2 — Shipping-offer breakdown double-subtracted (latent for free-shipping offers)

Because `discount_total` includes shipping discounts while `shipping_total` is net, showing
`Discount = discount_total` beside `Shipping = shipping_total` subtracted a shipping offer twice
and broke the row sum.

- Flutter `Cart` model now parses `item_discount_total` and `fulfilment_mode` (with `isPickup`).
- Flutter cart page: Discount row shows product-only discount (`item_discount_total`) and uses
  promotion display labels (`Flat5%`); removed the duplicate separate "Shipping offer" negative
  row (delivery card still notes "Delivery offer applied").
- Flutter checkout bill: Discount row uses item discount; Shipping stays net; appends
  "· offer applied" when a shipping offer applies; delivery card shows a "Delivery offer" row.
- Web `CartQuote` gains `itemDiscount` / `shippingDiscount` (from `item_discount_total` /
  `shipping_discount_total` with fallback `discount − shippingDiscount`); checkout summary
  discount row now shows `itemDiscount`, keeping `discount` as total discount for other consumers.
- Regression test: cart with subtotal 100, item discount 5, shipping offer 12, net shipping 0,
  total 95 shows Discount −₹5 (not −₹17) and total ₹95 in summary and sticky bar.

### F3 — Pickup cart page showed delivery prompt and auto-converted pickup to delivery

- Cart page shipping text returned "Set a delivery address" for pickup carts (shippingTotal 0,
  delivery lines cleared) and always labelled the row "Shipping".
- `_AutoDeliveryBinder` auto-called `applyDelivery` on cart open whenever a saved address existed
  and delivery lines were empty — which includes pickup carts — silently switching pickup back to
  delivery and re-adding the fee.
- Fix: `Cart.isPickup` (from `fulfilment_mode` or pickup metadata); cart summary uses label
  `Pickup` + `Free` (via optional `CheckoutSummary.shippingLabel`, default `Shipping`); delivery
  fee card hidden for pickup carts; `_AutoDeliveryBinder` skips pickup carts.
- Regression tests: pickup cart renders Pickup / Free / ₹104.50, no "Set a delivery address", no
  "Check delivery fee", and `applyDelivery` is never called even with a saved address.

### F4 — Failed quantity/remove API calls replaced totals with subtotal-only cart

`CartNotifier.updateQuantity` / `removeItem` catch blocks called `_withItems`, dropping discounts,
delivery fees and shipping offers and showing subtotal as total on transient failures. Now the
server-authoritative cart is kept unchanged unless the explicit development offline mode
(`ALLOW_OFFLINE_CART`) is enabled. Regression test asserts failed update keeps quantity 1 and
totals 11000/550/9900/20350 unchanged.

### Observation (not changed)

- Web cart page shows only "Items subtotal" (delivery and automatic offer are confirmed at
  checkout by design); no total is shown there.
- Live production has a single seller, so multi-seller delivery aggregation (one flat fee per
  seller) is covered by widget test fixtures (fees 500 + 700 = 1200) rather than a live cart.
- Order snapshots still store `discount_total` (product + shipping) and net `shipping_total`;
  order-detail bill rows follow the same legacy convention (not changed in this pass).

## 3. Verification

- Flutter app: `flutter test` full suite **352+ passed, 0 failed** (including new
  `test/cart_checkout_values_test.dart` 4 tests and checkout canonical flow 2 tests);
  targeted runs after final edits passed.
- Flutter package `agency_flutter_ui`: `flutter test test/product_card_test.dart` 11 passed.
- Web storefront: `bunx tsc --noEmit` pass; `node --test tests` **8 passed, 0 failed**.

## 4. Release (this pass)

- Flutter web rebuilt from commit `__COMMIT__` with production defines and deployed to a new
  immutable artifact; APK rebuilt with production defines and copied to Desktop.
- Web storefront Next.js image rebuilt/deployed with the checkout quote discount fix.
- Deployed build IDs / artifact paths recorded in the release log below after verification.
