# Update 1 — Android launcher icon and payment profile cleanup

- **Date:** 2026-11-23
- **App:** BazarBee (`com.gobazarbee.app`)
- **Version:** 0.5.1 (versionCode 18)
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
| Size | 57.8 MB |
| SHA-256 | `229920456A09C1ADCAA7B106F630282FCD6050591DFB27F5FB3E60684DC09D6D` |
| Signing | upload key, `jar verified` |
| Certificate | `4F:87:27:D0:94:FC:53:AB:04:8F:4F:6C:B8:69:D4:3E:04:79:57:00:3A:F8:10:C8:7F:1A:EA:75:4C:AF:76:08` |

## Verification

- `flutter analyze` — no issues
- `flutter test` — 317 passing
- Merged release manifest: `versionCode 18`, `versionName 0.5.1`,
  `android:icon` + `android:roundIcon`
- AAB contains both `mipmap-anydpi-v26` adaptive icons, no legacy
  `drawable/ic_launcher.xml`
- AAB signature valid
