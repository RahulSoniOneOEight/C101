# Checkout bill total fix — delivery charges included — 22 Dec 2026

Status: **deployed to the Flutter web app (`app.gobazarbee.com`) and rebuilt Android release APK for install; widget test passing.**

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

## Flutter web release (live)

- Built from commit `c95e7420a69567c284e6e42d7e263113ade104a2` with production defines
  (`BUILDKART_ENVIRONMENT=production`, `EXPERIENCE_API_BASE_URL`/`MEDUSA_BASE_URL=https://api.gobazarbee.com`,
  `BUILD_ID=c95e7420-chtotal`).
- Bundle: `bazarbee-web-production-c95e7420-chtotal.tar.gz` (14,642,955 bytes,
  SHA-256 `ca9b361c7b5b314ba65cb9864eacf9d2bfb5e687779b03fa007b93dfb254450d`); extracted to
  immutable directory `/opt/bazarbee-production/artifacts/flutter-c95e7420-20261222T121434Z`.
- `version.json` (`built_at 2026-12-22T12:14:19Z`): `main.dart.js` 4,054,715 bytes,
  SHA-256 `7168072d74cec0446300481740596990ccc3ee74b6a0d9bf07ec6fcff259abf7`.
- `.env` backup `.env.bak-flutter-chtotal-20261222T121434Z`; `PROD_FLUTTER_WEB_DIR` switched and
  `flutter` container recreated only (`--no-deps --force-recreate`), healthy.
- Verified live: `https://app.gobazarbee.com/` 200; `/version.json` = production /
  `c95e7420-chtotal` / commit `c95e7420…`; served `main.dart.js` SHA-256 and bytes match
  `version.json`; `/health` 200.
- Rollback: restore `.env.bak-flutter-chtotal-20261222T121434Z` (previous artifact
  `/opt/bazarbee-production/artifacts/flutter-f5aefb23-20261220T074547Z`) and recreate `flutter`.

## Android release APK (local artifact)

- Built with production defines and `BUILD_ID=c95e7420-chtotal`:
  `C:\Users\LENOVO\Desktop\bazarbee-app-production-c95e7420-chtotal.apk`
  (64,840,782 bytes, SHA-256 `877122608ed151294530b488d141de75c13a4abe41fdc5da6a6c90e3a6803a72`).
- applicationId `com.gobazarbee.app`, versionName `0.5.8`, versionCode `25` (same version as the
  previous release; install over the existing app with `adb install -r` or the phone installer).
- Not uploaded to Firebase/Play by this task; local artifact only.
