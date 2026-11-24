# Update 1 — launcher icon, payment profile and home layout

- **Date:** 2026-11-23
- **App:** BazarBee (`com.gobazarbee.app`)
- **Version:** 0.5.6 (versionCode 23)
- **Branch:** `feat/product-media-upload`

## 1. Android launcher icon

The launcher icon showed white corners on devices that render the legacy square
icon. The icon set was replaced with the supplied `bazarbee-android-icons.zip`
(full-bleed `#1C2260` background, adaptive foreground, round variant).

### Files

Replaced / added under `apps/prototype_app/android/app/src/main/res/`:

| Path | Purpose |
|---|---|
| `mipmap-mdpi/…` → `mipmap-xxxhdpi/ic_launcher.png` | Legacy square icon (all densities) |
| `mipmap-mdpi/…` → `mipmap-xxxhdpi/ic_launcher_round.png` | Legacy round icon |
| `mipmap-mdpi/…` → `mipmap-xxxhdpi/ic_launcher_foreground.png` | Adaptive foreground |
| `mipmap-anydpi-v26/ic_launcher.xml` | Adaptive icon (API 26+) |
| `mipmap-anydpi-v26/ic_launcher_round.xml` | Adaptive round icon |
| `values/ic_launcher_background.xml` | Background colour `#1C2260` |

### Manifest

```xml
<application
    android:label="BazarBee"
    android:icon="@mipmap/ic_launcher"
    android:roundIcon="@mipmap/ic_launcher_round">
```

### Leftovers removed

- No other launcher icon files existed after the replacement (checked
  `res/drawable*`, `res/mipmap*`, and `*launcher*` across `src/main`).
- No `flutter_launcher_icons` dependency, config block, or YAML file exists in
  the app, so nothing can regenerate the old icons on the next build.

## 2. Default payment card removed from the profile

A fresh profile used to seed a fake saved card:

```
id: pm_saved_hdfc
label: HDFC •••• 4821
detail: Expires 08/29
isDefault: true
```

- New profiles now seed only the supported payment methods — no saved card.
- The profile shows **“No saved cards yet.”** until the buyer adds one.
- Existing installs are repaired on read: `pm_saved_hdfc` is filtered out and
  the cleaned list is written back, so the demo card cannot reappear.
- “Add card”, supported methods and the “no card details stored” notice are
  unchanged.

Code: `apps/prototype_app/lib/providers/account_providers.dart`

## 3. Home layout and header logo

### One gutter for “Browse Categories”

The section was inset three times: the home list's 12dp `Padding`, the
`MerchandisingUnitCard` margin (16dp) and its inner padding (16dp). The product
tiles therefore sat ~44dp from the screen edge.

- `MerchandisingUnitCard` now accepts `margin`, `padding` and `decoration`
  overrides (defaults unchanged for every other caller).
- The home catalogue section removes the outer 12dp wrapper and passes a single
  12dp margin with zero padding and no card surface.
- Result: the section header, banner, category rail and product grid share one
  12dp side margin; the 2-column tiles fill the remaining width with an even
  12dp gutter.

Code: `apps/prototype_app/lib/screens/product_list_screen.dart`,
`packages/agency_flutter_ui/lib/b2b_v5.dart`

### Header logo

The old header used the stacked 470×440 `bazarbee-logo-dark-transparent.png` at
28dp, which squeezed the wordmark into an unreadable mark. Two horizontal
lockups were added:

| Asset | Used on |
|---|---|
| `assets/branding/bazarbee-logo-horizontal-light.png` | dark/translucent bar over the hero (white “Bazar”, orange “Bee”) |
| `assets/branding/bazarbee-logo-horizontal-dark.png` | light settled bar (navy “Bazar”, periwinkle “Bee”) |

`HomePinnedBar` swaps the asset at the existing `lightThreshold = 0.5` and
renders it at 32dp height. The logo rebuilds on its own value listener, so the
rest of the title row is untouched.

### Verification on device

The physical phone was not connected to this machine (`flutter devices` showed
only Windows/Chrome/Edge), so the release APK was checked on the Android
emulator at 720×1280:

- top of Home: horizontal white/orange logo readable over the navy hero
- after scrolling: horizontal navy logo readable on the light bar
- “Browse Categories”: banner, category rail and product cards all start at the
  same 12dp gutter; the two-column cards reach the 12dp edge on both sides
- `u011` home-grid golden regenerated for the new 12dp layout

## 4. Cart per-SKU “Related deals”

Every cart line already had an expandable **Related deals** swimlane. It had
two correctness bugs:

- the current product appeared in its own rail — the filter compared product
  and variant ids against the **cart-line id** (`cali_…`), which can never
  match;
- ranking used the first word of the title as a brand, so “related” was just
  same-brand first and then catalogue order.

Fix in `relatedDealsForCartLine()`:

- exclude the line's own product by `productId` and variant by `variantId`;
- rank **same aisle** first (from the product's category path), then same
  brand, then the rest;
- cap the rail at six products.

A unit test (`d2c_cart_browse_test.dart`) pins both rules.

## 5. Mail flows (email code + magic link)

### App

- The login button validates the address first. Empty or malformed input now
  shows **“Enter a valid email address.”** instead of throwing before the
  `try` block and doing nothing.
- API failures are mapped to customer copy: **429** → “Please wait a minute
  before requesting another code/link.”, **502/503** → “We could not send the
  email right now. Please try again.” The raw `DioException` text is never
  shown. OTP verification has the same mapping (“That code is invalid or has
  expired. Request a new one.”).
- The OTP screen now names the inbox, adds a “Check your spam folder” hint,
  a real 60-second countdown, a **Resend code** action that issues a fresh
  challenge, **Change email**, and a digits-only 6-character input.
- The magic-link confirmation is web-specific on the web build (no “It opens
  the app” promise in a browser).
- Android registers `bazarbee://open/auth/email` as a fallback, so the emailed
  link can open the app even before Play App Links verification is active.

### Emails

- Both emails share one full HTML document: horizontal logo (served from the
  web app), hidden preheader, support footer, and the `BazarBee ·
  support@gobazarbee.com` line.
- The magic-link CTA is `display:inline-block` with `mso-padding-alt:0` so
  Outlook keeps its padding.
- The link email adds **“Button not opening the app? Open it in the BazarBee
  app”** using the custom scheme.
- Plain-text alternatives carry the support address and the app fallback.

### Sol review pass (0.5.5)

- Empty-email feedback is inline under the field, with **“Enter your email
  address.”** vs **“Enter a valid email address.”**; the field gets the error
  border and the address is unfocused before the request so the full value
  shows.
- The OTP code field has a visible bordered/filled affordance and a primary
  focus ring.
- The resend row has a fixed 48dp height, so **Verify** and **Change email** no
  longer jump between the countdown and **Resend code**.
- The countdown formats as `mm:ss` (`01:00`, not `00:60`).
- The D2C segment label is **Consumer**, so it no longer wraps at 390px.
- Email support footer and app-fallback copy darken to `#5B6478`; the repeated
  “ignore/no action” sentence was removed from the footer.

### Remaining release step

The https App Link still needs the **Play App Signing** SHA-256 in
`assetlinks.json` after the first upload. Until then, Play-signed installs use
the custom-scheme fallback line in the email.

## Build

```powershell
flutter build appbundle --release --no-pub `
  --dart-define=BUILDKART_ENVIRONMENT=production `
  --dart-define=EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com `
  --dart-define=MEDUSA_BASE_URL=https://api.gobazarbee.com
```

| | |
|---|---|
| Artifact | `apps/prototype_app/build/app/outputs/bundle/release/app-release.aab` |
| Size | 57.85 MB |
| SHA-256 | `DB71C7E4350365C00F54AD58E50CA266E2E4410E35CB980F3F13402BC19126AB` |
| Signing | upload key, `jar verified` |
| Certificate | `4F:87:27:D0:94:FC:53:AB:04:8F:4F:6C:B8:69:D4:3E:04:79:57:00:3A:F8:10:C8:7F:1A:EA:75:4C:AF:76:08` |

### Web cache note

The edge held `main.dart.js` for four hours, so this deploy was cache-busted by
versioning the bootstrap (`flutter_bootstrap.js?v=221124c` in `index.html`) and
the loader entrypoint (`main.dart.js?v=221124c` in the bootstrap build config).
Apply the same version query on future web deploys, or purge the Cloudflare
cache.

### Build history

| Version | Code | Item | AAB SHA-256 |
|---|---|---|---|
| 0.5.1 | 18 | icons + payment card | `229920456A09C1ADCAA7B106F630282FCD6050591DFB27F5FB3E60684DC09D6D` |
| 0.5.2 | 19 | + home layout / header logo | `0DBDC3483822349B7A2AC75DFEEEE527337DA6AEF8F78CC2DC9EAF40A56E2719` |
| 0.5.3 | 20 | + cart per-SKU related deals fix | `1B7390DDD1E873360526DD61AB72F2EBC1329F93BE173BB56E4274F8A5198F60` |
| 0.5.4 | 21 | + mail flow UX and email templates | `2CE81E9E50A4E481C22151930CAE6F1625ACAE885D6BE0CBC8E72ED3FE2B104E` |
| 0.5.5 | 22 | + Sol review polish (inline errors, OTP affordance, email contrast) | `759331A8D58616B7264D6C42A29CACE292EA22260E9905F61CE5BD2D8DE3119A` |
| 0.5.6 | 23 | **Play upload build** (no code change; fresh versionCode) | `DB71C7E4350365C00F54AD58E50CA266E2E4410E35CB980F3F13402BC19126AB` |

## Verification

- `flutter analyze` — no issues
- `flutter test` — 318 passing (added the related-deals test; home-grid golden regenerated)
- Web auth flow re-captured: validation, OTP inbox/resend, friendly 429, web-specific link confirmation
- Email templates re-rendered with the production logo URL and new footer
- Production web re-captured after the cache-bust: inline validation, bordered
  OTP field, `01:00` countdown, stable resend row, resend confirmed
- Merged release manifest: `versionCode 23`, `versionName 0.5.6`,
  `bazarbee://open/auth/email` fallback present,
  `android:icon` + `android:roundIcon`
- Upload build smoke on Android: release APK (23) installed, Home rendered,
  custom-scheme link `bazarbee://open/auth/email?token=…` opened the app’s
  “Link not valid” screen
- AAB: `com.gobazarbee.app`, minSdk 24 / target 36, ABIs
  arm64-v8a + armeabi-v7a + x86_64, production API baked in, no staging URL,
  `debuggable` absent

See `docs/qc/android-upload-build-0.5.6-23.md` for the full QC.
- AAB contains both `mipmap-anydpi-v26` adaptive icons, no legacy
  `drawable/ic_launcher.xml`
- AAB contains both horizontal logo assets
- AAB signature valid
