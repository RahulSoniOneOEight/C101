# Android upload build QC — 0.5.6 (23)

- **Date:** 2026-11-24
- **App:** BazarBee (`com.gobazarbee.app`)
- **Artifact:** `apps/prototype_app/build/app/outputs/bundle/release/app-release.aab`
- **Size:** 57.85 MB
- **SHA-256:** `DB71C7E4350365C00F54AD58E50CA266E2E4410E35CB980F3F13402BC19126AB`
- **Branch:** `feat/product-media-upload` @ `d89ac30`

## Build

```powershell
flutter build appbundle --release --no-pub `
  --dart-define=BUILDKART_ENVIRONMENT=production `
  --dart-define=EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com `
  --dart-define=MEDUSA_BASE_URL=https://api.gobazarbee.com
```

- `flutter analyze` — no issues
- `flutter test` — 318 passing

## Signing

```
jarsigner -verify  -> jar verified
Owner:  CN=BazarBee, OU=Mobile, O=BazarBee, L=Mumbai, ST=Maharashtra, C=IN
SHA256: 4F:87:27:D0:94:FC:53:AB:04:8F:4F:6C:B8:69:D4:3E:04:79:57:00:3A:F8:10:C8:7F:1A:EA:75:4C:AF:76:08
```

Upload key only. Play App Signing will re-sign the bundle after upload; the
Play signing SHA-256 must then be added to `assetlinks.json`.

## Manifest

| Check | Result |
|---|---|
| Package | `com.gobazarbee.app` |
| versionCode / versionName | **23 / 0.5.6** |
| minSdk / targetSdk | 24 / 36 |
| Label | BazarBee |
| Launcher icon | `@mipmap/ic_launcher` |
| Round icon | `@mipmap/ic_launcher_round` |
| App Links | `https://app.gobazarbee.com/auth/email`, `autoVerify=true` |
| App fallback | `bazarbee://open/auth/email` |
| Debuggable | absent |
| Permissions | INTERNET, POST_NOTIFICATIONS, WAKE_LOCK, ACCESS_NETWORK_STATE, C2DM, dynamic receiver |

## Bundle contents

- ABIs: `arm64-v8a`, `armeabi-v7a`, `x86_64`, each with `libapp.so`
- Adaptive icons: `mipmap-anydpi-v26/ic_launcher.xml` + round variant
- Brand assets: both horizontal logos in `flutter_assets`
- Production API base present; no `staging.pinakaplay` string
- 433 entries

## Runtime smoke

The release APK from the same source (60.3 MB) was installed on the Android
emulator at 720×1280:

```
versionCode=23  versionName=0.5.6  minSdk=24  targetSdk=36
Home rendered with the horizontal header logo
bazarbee://open/auth/email?token=invalid-qc
  -> app opened -> "Link not valid" screen
```

This also proves the custom-scheme fallback added for Play-signed installs.

## Play notes

- Upload `app-release.aab`; versionCode **23**.
- After the first upload, add the Play App Signing SHA-256 to
  `app.gobazarbee.com/.well-known/assetlinks.json`.
- The `bazarbee://` fallback remains available if https App Links are not yet
  verified.

## Verdict

**Pass for upload.** Signed AAB, correct package/version/SDK, 64-bit ABIs,
adaptive + round icons, production endpoints only, no debug flag. Visual/runtime
smoke passes on Android.
