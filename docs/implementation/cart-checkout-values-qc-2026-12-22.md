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

- Flutter app: `flutter test` full suite **353 passed, 0 failed** (including new
  `test/cart_checkout_values_test.dart` 4 tests and checkout canonical flow 2 tests);
  targeted runs after final edits passed.
- Flutter package `agency_flutter_ui`: `flutter test test/product_card_test.dart` 11 passed.
- Web storefront: `bunx tsc --noEmit` pass; `node --test tests` **8 passed, 0 failed**.

## 4. Release (this pass)

### 4.1 Flutter web (`app.gobazarbee.com`) — live

- Dart/UI fix commit `7451bd1390b107e6589559a2ed60361fdfb02282` built with production
  defines (`BUILDKART_ENVIRONMENT=production`, API bases `https://api.gobazarbee.com`,
  `BUILD_ID=7451bd13-cartqc`): `main.dart.js` 4,054,405 bytes, SHA-256
  `d6f9f2944b367a81bbef7950f113b3530edea29e027672321bebc7fa4d8870db`; tar
  `bazarbee-web-production-7451bd13-cartqc.tar.gz` 14,642,838 bytes, SHA-256
  `b1a423a1f74a706798a6094ec7eff21d49d02faaf07e3d5c2ce35f3cffa267d1`; extracted to
  `/opt/bazarbee-production/artifacts/flutter-7451bd13-20261222T131944Z`.
- **Cloudflare edge-cache incident caught during verification:** immediately after switching
  artifacts, `/version.json` was new (`7451bd13-cartqc`) but unversioned `/main.dart.js` was
  still the previous `c95e7420` bundle (`cf-cache-status: HIT`, `Age: 4031`, `Cache-Control:
  max-age=14400`, 4,054,715 bytes, SHA-256 `7168072d…`). Cloudflare caches `*.js` at the edge
  for 4 hours under the shared filename, so a normal deploy could serve stale code (while
  `index.html` and `version.json` are `DYNAMIC` and fresh). No Cloudflare API token exists on
  the host, so cache-busting was fixed in the app shell instead of relying on a manual purge.
- Web-shell cache-busting fix commit `062d20fac6b8d2d5cfe0caffb306cea27beba9c8`
  (`apps/prototype_app/web/index.html`, `web/flutter_bootstrap.js`): `index.html` fetches
  `version.json` with `cache: 'no-store'` and loads `flutter_bootstrap.js?v=<build_id>`;
  `flutter_bootstrap.js` rewrites `_flutter.buildConfig` `mainJsPath` to
  `main.dart.js?v=<build_id>`. Rebuilt with `BUILD_ID=062d20fa-cartqc`: `main.dart.js`
  4,054,405 bytes, SHA-256 `d6f9f2944b367a81bbef7950f113b3530edea29e027672321bebc7fa4d8870db`;
  tar `bazarbee-web-production-062d20fa-cartqc.tar.gz` 14,643,482 bytes, SHA-256
  `ab4d8a2ce69d8d742600c6f1a3a7dfd617345ab6895329d259dabf0a65437b1f`; extracted to
  `/opt/bazarbee-production/artifacts/flutter-062d20fa-20261222T132651Z`.
- `.env` backups: `.env.bak-7451bd13-cartqc-20261222T132131Z` (pre-switch) and
  `.env.bak-flutter-062d20fa-20261222T132652Z` (pre-cache-bust switch). Current pins:
  `PROD_FLUTTER_WEB_DIR=/opt/bazarbee-production/artifacts/flutter-062d20fa-20261222T132651Z`,
  `PROD_WEB_IMAGE=bazarbee-prod-web:7451bd13-cartqc`; `flutter` container recreated
  (`--no-deps --force-recreate`) and healthy.
- Live verification (2026-12-22T13:26Z): `/version.json` = `062d20fa-cartqc` /
  `062d20fac6b8d2d5cfe0caffb306cea27beba9c8` (`DYNAMIC`); served `index.html` (`DYNAMIC`)
  contains the version-fetch shell; `flutter_bootstrap.js?v=062d20fa-cartqc` contains the
  `mainJsPath` rewrite; `main.dart.js?v=062d20fa-cartqc` returns 200, 4,054,405 bytes and
  matching SHA-256 `d6f9f294…`; `/` and `/health` return 200.
- Note: the old unversioned `/main.dart.js` entry remains in Cloudflare's cache until its 4h
  TTL expires, but the new `index.html`/bootstrap no longer requests that URL. Browsers still
  holding a pre-deploy page need one reload to pick up the new `index.html`. Recommended
  follow-up hardening: add a Cloudflare cache rule/purge step for the Flutter host (or
  explicit origin cache headers) so unversioned JS never lingers at the edge.

### 4.2 Web storefront (`gobazarbee.com`) — live

- Image `bazarbee-prod-web:7451bd13-cartqc` (`sha256:34681f5b442475a9edd9084ccd3111803dffb48dd81cf2eb9b946be05f380f5b`)
  built from detached release worktree `/opt/bazarbee-production/release-7451bd13`
  (promoted `7451bd13`), build finished 2026-12-22T13:21:28Z; build log
  `/opt/bazarbee-production/artifacts/build-7451bd13-web.log`.
- `.env` backup `.env.bak-7451bd13-cartqc-20261222T132131Z`; `PROD_WEB_IMAGE` switched to
  `bazarbee-prod-web:7451bd13-cartqc`; `web` and `flutter` containers recreated and healthy.
- Live verification: `https://gobazarbee.com/`, `/cart`, `/checkout` return 200; web image
  running `bazarbee-prod-web:7451bd13-cartqc`; web checkout summary now uses
  `quoted.itemDiscount ?? quoted.discount` so shipping offers are not shown as a product
  discount.
- Rollback: to return both hosts to the pre-pass release, restore
  `.env.bak-7451bd13-cartqc-20261222T132131Z` (web `694e95e3-csvcod5`, Flutter artifact
  `flutter-c95e7420-20261222T121434Z`) and recreate `web flutter`. To roll back only the
  Flutter shell cache-busting, restore `.env.bak-flutter-062d20fa-20261222T132652Z` and
  recreate `flutter` (previous Flutter artifact `flutter-7451bd13-20261222T131944Z`; requires
  a Cloudflare purge for unversioned `main.dart.js`).

### 4.3 Android release APK (local artifact) — built, not store-uploaded

- Built from `7451bd13` with production defines and `BUILD_ID=7451bd13-cartqc`:
  `C:\Users\LENOVO\Desktop\bazarbee-app-production-7451bd13-cartqc.apk`
  (64,840,782 bytes, SHA-256
  `eaec03eac741288b0f95f4bfb09121a6c0f2e63a2af8bec9b2226a756a0b1e06`).
- `pubspec.yaml` version unchanged: `0.5.8+25` (`com.gobazarbee.app`, versionName 0.5.8,
  versionCode 25). The cache-busting shell change only affects Flutter web, so the APK stays
  on the `7451bd13` Dart build; install over the existing app (manual install / `adb install -r`).
